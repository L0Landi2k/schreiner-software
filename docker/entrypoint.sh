#!/bin/sh
# Wartet auf die Datenbank, führt (nur im Web-Container) Migrationen und Einrichtung aus,
# startet dann den eigentlichen Befehl.
set -e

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
fi

exec "$@"
