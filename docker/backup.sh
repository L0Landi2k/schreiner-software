#!/bin/sh
# Nächtliche Sicherung: Datenbank-Dump und alle Dateien (Projektakten, Belege, Fotos).
# Läuft im Container "backup"; Ziel ist der Ordner ./sicherung auf dem NAS (siehe docker-compose.yml).
# Aufbewahrung: SICHERUNG_TAGE (Standard 30). Bitte zusätzlich extern sichern (Hyper Backup o. ä.).
set -e
umask 077   # Sicherungen enthalten alle Daten: nur für den Besitzer lesbar
ZIEL=/sicherung
TAGE="${SICHERUNG_TAGE:-30}"
UHRZEIT="${SICHERUNG_UHRZEIT:-02:30}"

sichern() {
    STEMPEL=$(date +%Y-%m-%d_%H%M%S)
    mkdir -p "$ZIEL"
    echo "[$STEMPEL] Sicherung startet"
    # Erst in .tmp schreiben und prüfen; nur eine vollständige, lesbare Sicherung bekommt ihren Namen.
    # (Eine halbe Datei mit frischem Datum würde der Wächter sonst für gut halten.)
    if PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -h "${POSTGRES_HOST:-db}" -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f "$ZIEL/.datenbank_$STEMPEL.tmp" \
        && pg_restore -l "$ZIEL/.datenbank_$STEMPEL.tmp" > /dev/null \
        && tar -czf "$ZIEL/.dateien_$STEMPEL.tmp" -C /daten dateien \
        && mv "$ZIEL/.dateien_$STEMPEL.tmp" "$ZIEL/dateien_$STEMPEL.tar.gz" \
        && mv "$ZIEL/.datenbank_$STEMPEL.tmp" "$ZIEL/datenbank_$STEMPEL.dump"; then :
    else
        rm -f "$ZIEL/.datenbank_$STEMPEL.tmp" "$ZIEL/.dateien_$STEMPEL.tmp" "$ZIEL/dateien_$STEMPEL.tar.gz"
        echo "[$STEMPEL] Sicherung FEHLGESCHLAGEN"
        return 1
    fi
    find "$ZIEL" -name 'datenbank_*.dump' -mtime +"$TAGE" -delete
    find "$ZIEL" -name 'dateien_*.tar.gz' -mtime +"$TAGE" -delete
    find "$ZIEL" -name '.*.tmp' -mmin +600 -delete
    date '+%Y-%m-%d %H:%M' > "$ZIEL/.letzte_sicherung"
    echo "[$STEMPEL] Sicherung fertig: $(du -sh "$ZIEL" | cut -f1) belegt"
}

if [ "$1" = "jetzt" ]; then
    sichern || exit 1
    exit 0
fi

while true; do
    JETZT=$(date +%H:%M)
    if [ "$JETZT" = "$UHRZEIT" ]; then
        sichern || echo "Sicherung fehlgeschlagen"
        sleep 61
    fi
    sleep 30
done
