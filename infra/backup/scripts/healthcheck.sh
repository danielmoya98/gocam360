#!/bin/sh
# Sano si todavía no hubo respaldo (recién instalado) o si el último salió bien
# y tiene menos de 26 h. `docker compose ps` muestra "unhealthy" si no.
STATUS_FILE=/backups/status.json
# Respaldos apagados desde el panel: no hay nada que vigilar.
grep -q '^BACKUP_ENABLED=false' /backups/.config.env 2>/dev/null && exit 0
[ -f "$STATUS_FILE" ] || exit 0
jq -e '.status == "ok"' "$STATUS_FILE" >/dev/null || exit 1
[ -n "$(find "$STATUS_FILE" -mmin -1560)" ]
