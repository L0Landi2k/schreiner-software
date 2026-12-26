#!/usr/bin/env bash
# Schreiner-Plattform auf einem frischen Server installieren – ein Befehl, keine IT nötig.
#
# Weg 1 (empfohlen, ohne Tippen am Server): Beim Bestellen des Servers (z. B. Hetzner Cloud, Ubuntu 24.04) unter
# „Cloud config“ diesen Block einfügen. Der Server richtet sich dann in ca. 10 Minuten selbst ein:
#
#   #cloud-config
#   runcmd:
#     - curl -fsSL https://raw.githubusercontent.com/L0Landi2k/schreiner-software/main/installieren.sh | FIRMA="Schreinerei Muster GmbH" PASSWORT="mind. 12 Zeichen" MELDUNG_URL="" bash
#
# Weg 2 (in der Server-Konsole im Browser oder per SSH, als root):
#   curl -fsSL https://raw.githubusercontent.com/L0Landi2k/schreiner-software/main/installieren.sh | bash
#   (fragt nach Firmenname und Passwort)
#
# Was das Skript macht: Docker installieren, Plattform holen, Einstellungen mit zufälligen Schlüsseln anlegen,
# Firewall (nur 22/80/443), automatische Sicherheitsupdates, nächtliche Sicherung, Wächter alle 10 Minuten,
# wöchentliches Plattform-Update mit Rückweg, HTTPS-Zertifikat automatisch. Mehrfach ausführbar (ändert nichts
# Vorhandenes an .env außer fehlenden Werten).
#
# Werte (alle optional):
#   FIRMA        Name des Betriebs (Standard: fragt, sonst „Mein Betrieb“)
#   BENUTZER     Anmeldename des Verwalters (Standard: chef)
#   PASSWORT     Passwort des Verwalters (Standard: wird erzeugt und am Ende angezeigt, steht in /root/plattform-zugang.txt)
#   ADRESSE      Eigene Adresse, z. B. plattform.schreinerei.de (DNS-Eintrag muss auf den Server zeigen).
#                Leer = vorläufige Adresse <IP>.sslip.io, später umstellen mit: plattform adresse <neue-adresse>
#   MELDUNG_URL  Ping-Adresse von healthchecks.io: meldet per Mail, wenn der Server ausfällt oder nicht sichert
#   ORDNER       Installationsordner (Standard /opt/schreiner-plattform)
#   QUELLE       Git-Adresse (Standard: öffentliches Repo), ZWEIG (Standard main)
set -Eeuo pipefail

ORDNER="${ORDNER:-/opt/schreiner-plattform}"
QUELLE="${QUELLE:-https://github.com/L0Landi2k/schreiner-software.git}"
ZWEIG="${ZWEIG:-main}"
BENUTZER="${BENUTZER:-chef}"
LOG=/var/log/schreiner-installation.log

# Unter cloud-init gibt es kein HOME und kein Terminal; ohne HOME scheitern docker/git leise
export HOME="${HOME:-/root}" DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
schritt() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
fehler() {
    printf '\n\033[31mFEHLER: %s\033[0m\nProtokoll: %s\n' "$*" "$LOG"
    # Ohne Bildschirm (Cloud-config) merkt das sonst niemand: Ausfall-Meldung auslösen
    [ -n "${MELDUNG_URL:-}" ] && curl -fsS -m 15 --retry 3 --data-raw "Installation fehlgeschlagen: $*" "$MELDUNG_URL/fail" >/dev/null 2>&1
    exit 1
}
trap 'fehler "Abbruch in Zeile $LINENO (siehe Protokoll). Die Installation lässt sich gefahrlos noch einmal starten."' ERR
frage() { # frage <variable> <text> <standard>
    local antwort=""
    if [ -z "${!1:-}" ] && [ -r /dev/tty ] && [ -t 1 ]; then
        read -r -p "$2 [$3]: " antwort </dev/tty || true
    fi
    printf -v "$1" '%s' "${!1:-${antwort:-$3}}"
}

[ "$(id -u)" = 0 ] || fehler "Bitte als root ausführen (in der Hetzner-Konsole ist man root; sonst: sudo bash)."
command -v apt-get >/dev/null || fehler "Nur für Ubuntu oder Debian geschrieben."
frage FIRMA "Name des Betriebs" "Mein Betrieb"
for wert in "$FIRMA" "${PASSWORT:-}"; do
    case "$wert" in *"'"*|*$'\n'*) fehler "Firmenname und Passwort dürfen kein ' (Apostroph) und keinen Zeilenumbruch enthalten." ;; esac
done
touch "$LOG" && chmod 600 "$LOG"   # Protokoll nur für root lesbar
exec 3>&1                           # Bildschirm merken: Passwörter nur dorthin, nicht ins Protokoll
exec > >(tee -a "$LOG") 2>&1
echo "Installation gestartet: $(date)"

schritt "Pakete und Sicherheitsupdates"
# Beim ersten Start hält oft das automatische Update die Paketverwaltung: bis zu 10 Minuten warten statt abzubrechen
APT="apt-get -o DPkg::Lock::Timeout=600"
$APT update -qq
$APT install -y -qq git curl ca-certificates ufw unattended-upgrades openssl >/dev/null
cat > /etc/apt/apt.conf.d/52schreiner-updates <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
timedatectl set-timezone Europe/Berlin 2>/dev/null || true

schritt "Docker"
if ! command -v docker >/dev/null; then curl -fsSL https://get.docker.com | sh >/dev/null; fi
systemctl enable --now docker >/dev/null 2>&1 || true
docker compose version >/dev/null || fehler "Docker Compose fehlt."

schritt "Plattform holen"
if [ -d "$ORDNER/.git" ]; then git -C "$ORDNER" fetch -q origin "$ZWEIG" && git -C "$ORDNER" checkout -q -f --detach FETCH_HEAD
else git clone -q --branch "$ZWEIG" "$QUELLE" "$ORDNER"; fi
cd "$ORDNER"
mkdir -p daten/dateien daten/zustand sicherung && chown -R 1000:1000 daten/dateien && chmod 700 sicherung

schritt "Einstellungen"
zufall() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "${1:-40}"; }
wert() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e "s/^[\"']//" -e "s/[\"']\$//" || true; }
setze() { # setze <NAME> <wert> – nur, wenn noch leer oder Platzhalter. In einfachen Anführungszeichen: $, # und Leerzeichen bleiben wörtlich
    local alt; alt="$(wert "$1")"
    if grep -qE "^$1=" .env; then
        case "$alt" in ""|bitte-aendern*|"Mein Betrieb"|localhost,127.0.0.1,192.168.1.10,nas.tailnet-name.ts.net|https://nas.tailnet-name.ts.net|verwalter)
            NAME="$1" WERT="'$2'" awk 'BEGIN{FS=OFS="="} $1==ENVIRON["NAME"]{print ENVIRON["NAME"] "=" ENVIRON["WERT"]; next} {print}' .env > .env.neu && cat .env.neu > .env && rm -f .env.neu ;; esac
    else printf "%s='%s'\n" "$1" "$2" >> .env; fi
}
neu=0
if [ ! -f .env ]; then cp .env.example .env; chmod 600 .env; neu=1; fi
IP="$(curl -4 -fsS --max-time 10 https://api.ipify.org || hostname -I | awk '{print $1}')"
ADRESSE="${ADRESSE:-$(wert DOMAIN)}"
ADRESSE="${ADRESSE:-$(echo "$IP" | tr . -).sslip.io}"
setze DJANGO_SECRET_KEY "$(zufall 60)"
setze POSTGRES_PASSWORD "$(zufall 32)"
setze BETRIEB_NAME "$FIRMA"
setze ADMIN_BENUTZER "$BENUTZER"
# Zweiter Lauf nach einem Abbruch: das Passwort aus dem ersten Lauf steht noch in .env und gilt weiter
if [ "$neu" = 0 ] && [ -z "${PASSWORT:-}" ] && [ -n "$(wert ADMIN_PASSWORT)" ]; then PASSWORT="$(wert ADMIN_PASSWORT)"; ERZEUGT=1; fi
if [ "$neu" = 1 ]; then
    if [ -z "${PASSWORT:-}" ]; then PASSWORT="$(zufall 6)-$(zufall 6)-$(zufall 6)"; ERZEUGT=1; fi
    [ "${#PASSWORT}" -ge 12 ] || fehler "Das Passwort braucht mindestens 12 Zeichen."
    setze ADMIN_PASSWORT "$PASSWORT"
fi
setze DOMAIN "$ADRESSE"
setze DJANGO_ALLOWED_HOSTS "localhost,127.0.0.1"
setze DJANGO_CSRF_TRUSTED_ORIGINS ""
setze COMPOSE_PROFILES "https"
sed -i "s/^DJANGO_SECURE_COOKIES=.*/DJANGO_SECURE_COOKIES=1/" .env
[ -n "${MELDUNG_URL:-}" ] && setze MELDUNG_URL "$MELDUNG_URL"
grep -q '^MELDUNG_URL=' .env || echo 'MELDUNG_URL=' >> .env
grep -q '^UPDATE_ZWEIG=' .env || echo "UPDATE_ZWEIG=$ZWEIG" >> .env

schritt "Firewall (nur SSH, HTTP, HTTPS)"
ufw limit 22/tcp >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443 >/dev/null
ufw --force enable >/dev/null

schritt "Befehl „plattform“, Wächter und wöchentliches Update"
chmod +x docker/plattform docker/entrypoint.sh docker/backup.sh
ln -sf "$ORDNER/docker/plattform" /usr/local/bin/plattform
cat > /etc/systemd/system/schreiner-waechter.service <<EOF
[Unit]
Description=Schreiner-Plattform: Wächter (läuft alles, gibt es eine frische Sicherung?)
After=docker.service
[Service]
Type=oneshot
Environment=PLATTFORM_ORDNER=$ORDNER HOME=/root
ExecStart=/usr/local/bin/plattform waechter
EOF
cat > /etc/systemd/system/schreiner-waechter.timer <<'EOF'
[Unit]
Description=Schreiner-Plattform: Wächter alle 10 Minuten
[Timer]
OnBootSec=5min
OnUnitActiveSec=10min
[Install]
WantedBy=timers.target
EOF
cat > /etc/systemd/system/schreiner-update.service <<EOF
[Unit]
Description=Schreiner-Plattform: Update mit Sicherung vorher und Rückweg
After=docker.service
[Service]
Type=oneshot
Environment=PLATTFORM_ORDNER=$ORDNER HOME=/root
ExecStart=/usr/local/bin/plattform aktualisieren
EOF
cat > /etc/systemd/system/schreiner-update.timer <<'EOF'
[Unit]
Description=Schreiner-Plattform: Update sonntags 03:15
[Timer]
OnCalendar=Sun 03:15
Persistent=true
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload

schritt "Plattform bauen und starten (dauert beim ersten Mal 5 bis 10 Minuten)"
docker compose up -d --build --remove-orphans
for _ in $(seq 1 90); do curl -fs --max-time 5 http://127.0.0.1:8000/gesund/ >/dev/null && break; sleep 5; done
curl -fs --max-time 5 http://127.0.0.1:8000/gesund/ >/dev/null || fehler "Die Plattform startet nicht. 'plattform protokoll' zeigt warum."
plattform sicherung >/dev/null 2>&1 || true
# Wächter und Update erst jetzt einschalten, sonst startet der Wächter mitten im ersten Bau einen zweiten
systemctl enable --now schreiner-waechter.timer schreiner-update.timer >/dev/null
# Das Startpasswort steht nur noch in /root/plattform-zugang.txt, nicht dauerhaft in .env
sed -i 's/^ADMIN_PASSWORT=.*/ADMIN_PASSWORT=/' .env

{
    echo "Schreiner-Plattform – Zugang (Stand $(date '+%d.%m.%Y'))"
    echo "Adresse:      https://$ADRESSE"
    echo "Benutzername: $(wert ADMIN_BENUTZER)"
    if [ "${ERZEUGT:-0}" = 1 ]; then echo "Passwort:     $PASSWORT   (beim ersten Anmelden legst du ein eigenes fest)"
    else echo "Passwort:     wie bei der Bestellung angegeben (beim ersten Anmelden legst du ein eigenes fest; vergessen: plattform notfall)"; fi
} > /root/plattform-zugang.txt
chmod 600 /root/plattform-zugang.txt
trap - ERR

printf '\n\033[32m✔ Fertig.\033[0m\n\n'
cat /root/plattform-zugang.txt >&3   # nur auf den Bildschirm, nicht ins Protokoll
cat <<EOF

Das HTTPS-Zertifikat holt der Server in den nächsten Minuten selbst. Danach die Adresse oben am PC öffnen,
anmelden und den zweiten Faktor am Handy einrichten.
Nützlich:  plattform status · plattform sicherung · plattform notfall <name> · plattform adresse <neue-adresse>
EOF
