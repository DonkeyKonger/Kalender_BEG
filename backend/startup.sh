#!/usr/bin/env bash
set -euo pipefail

alembic upgrade head

RUN_SEED_VALUE="${RUN_SEED_DATA:-${RUN_SEED:-false}}"
case "${RUN_SEED_VALUE,,}" in
  true|1|yes)
    python -m app.seed_data
    ;;
  *)
    echo "Seed-Daten übersprungen: RUN_SEED_DATA/RUN_SEED ist nicht aktiviert."
    ;;
esac

run_tool_import() {
  if python -m app.scripts.import_bundled_tools; then
    echo "Werkzeugimport beim Start abgeschlossen."
  else
    import_status=$?
    echo "WARNUNG: Werkzeugimport beim Start fehlgeschlagen (Exit ${import_status})." >&2
    echo "Die API läuft weiter; Details sind über /api/health/tool-import prüfbar." >&2
  fi
}

run_tool_import &
echo "Werkzeugimport im Hintergrund gestartet; API-Start wird nicht blockiert."

# Keep network activity out of Alembic and the API's startup path.
(
  python -m app.scripts.sync_subcontractor_folders || echo "Warnung: Projektordner-Abgleich unvollständig." >&2
) &

exec gunicorn -w 2 -k uvicorn.workers.UvicornWorker -b 0.0.0.0:8000 app.main:app
