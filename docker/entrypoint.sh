#!/bin/sh
# Wartet auf die Datenbank, führt (nur im Web-Container) Migrationen und Einrichtung aus,
# startet dann den eigentlichen Befehl.
set -e

# Platzhalter aus .env.example nicht in Betrieb nehmen
for pruefung in "DJANGO_SECRET_KEY:${DJANGO_SECRET_KEY:-}" "POSTGRES_PASSWORD:${POSTGRES_PASSWORD:-}"; do
    name="${pruefung%%:*}"; wert="${pruefung#*:}"
    case "$wert" in
        ""|bitte-aendern*) echo "FEHLER: $name in der Datei .env ist noch nicht gesetzt (steht auf Platzhalter). Bitte eintragen und neu starten."; exit 1 ;;
    esac
done
if [ "${MIGRATIONEN:-0}" = "1" ] && [ "${ADMIN_PASSWORT:-}" = "bitte-aendern-mind-10-zeichen" ]; then
    echo "FEHLER: ADMIN_PASSWORT in der Datei .env ist noch der Platzhalter. Bitte ein eigenes Passwort eintragen und neu starten."
    exit 1
fi

echo "Warte auf Datenbank ${POSTGRES_HOST:-db} …"
python - <<'PY'
import os, time, psycopg
for versuch in range(60):
    try:
        psycopg.connect(host=os.environ.get("POSTGRES_HOST", "db"), port=os.environ.get("POSTGRES_PORT", "5432"),
                        dbname=os.environ.get("POSTGRES_DB", "schreiner"), user=os.environ.get("POSTGRES_USER", "schreiner"),
                        password=os.environ.get("POSTGRES_PASSWORD", ""), connect_timeout=3).close()
        break
    except Exception as fehler:
        time.sleep(2)
else:
    raise SystemExit("Datenbank nicht erreichbar.")
PY

if [ "${MIGRATIONEN:-0}" = "1" ]; then
    python manage.py migrate --noinput
    python manage.py plattform_einrichten
    python manage.py betrieb_anlegen --aus-umgebung
fi

exec "$@"
