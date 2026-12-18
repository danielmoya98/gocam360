#!/bin/sh
# Variables que usan los scripts que cargan este archivo.
# shellcheck disable=SC2034
# Funciones comunes. La conexión a Postgres sale de PGHOST/PGUSER/PGPASSWORD/PGDATABASE.
set -eu

BACKUP_DIR=/backups
DB_DIR="$BACKUP_DIR/db"
STATUS_FILE="$BACKUP_DIR/status.json"
ALERT_DIR="$BACKUP_DIR/.alerts"
STORAGE_DIR=/storage
# Configuración elegida en el panel (Configuración → Respaldos), escrita por
# config-sync.sh. Pisa las variables de entorno del contenedor.
CONFIG_FILE="$BACKUP_DIR/.config.env"
LOCK_DIR=/tmp/gocam360-backup.lock

load_config() {
  # shellcheck disable=SC1090 # archivo generado por config-sync.sh
  if [ -f "$CONFIG_FILE" ]; then . "$CONFIG_FILE"; fi
}

log() { echo "$(date '+%F %T') $*"; }

# Aviso a todos los SUPER_ADMIN activos (campana del panel) y, si está
# configurado, a un webhook (Slack, Discord, ntfy, Google Chat…).
#   notify "título" "mensaje" WARNING|ERROR|INFO|SUCCESS
notify() {
  title=$1 message=$2 type=${3:-WARNING} sent=1
  if psql -X -q -v ON_ERROR_STOP=1 -v t="$title" -v m="$message" -v k="$type" <<'SQL'
insert into public.notifications (user_id, title, message, type)
select id, :'t', :'m', :'k' from public.users where role = 'SUPER_ADMIN' and status;
SQL
  then sent=0
  else log "No se pudo guardar la notificación en la base"
  fi
  if [ -n "${ALERT_WEBHOOK_URL:-}" ]; then
    if jq -n --arg text "gocam360 · $title: $message" '{text: $text, content: $text}' |
      curl -fsS -m 15 -H 'content-type: application/json' -d @- "$ALERT_WEBHOOK_URL" >/dev/null; then
      sent=0
    else
      log "No se pudo avisar al webhook"
    fi
  fi
  return $sent
}

# Igual que notify, pero como máximo una vez por día para la misma clave.
notify_once_a_day() {
  key=$1; shift
  mkdir -p "$ALERT_DIR"
  marker="$ALERT_DIR/$key-$(date +%F)"
  [ -f "$marker" ] && return 0
  # Solo se marca si el aviso llegó a algún lado (si no, se reintenta en la próxima vuelta).
  if notify "$@"; then touch "$marker"; fi
  find "$ALERT_DIR" -type f -mtime +7 -delete 2>/dev/null || true
}

write_status() {
  jq -n --arg status "$1" --arg message "$2" --arg file "${3:-}" --arg size "${4:-}" \
    --arg at "$(date -Iseconds)" '{status: $status, at: $at, file: $file, size: $size, message: $message}' \
    > "$STATUS_FILE.tmp" && mv "$STATUS_FILE.tmp" "$STATUS_FILE"
}

# Deja solo los N archivos .tar más nuevos de una carpeta.
rotate() {
  dir=$1 keep=$2
  [ -d "$dir" ] || return 0
  # shellcheck disable=SC2012 # nombres propios, sin espacios
  ls -1t "$dir"/*.tar 2>/dev/null | tail -n +"$((keep + 1))" | while read -r old; do
    rm -f "$old"
    log "Rotación: borrado $(basename "$dir")/$(basename "$old")"
  done
}

# Conteos para verificar una restauración: filas clave y objetos del esquema
# (índices y restricciones; sin las particiones diarias de Realtime).
snapshot_counts() {
  psql -X -At -F= -c "
    select 'auth.users', count(*) from auth.users
    union all select 'storage.objects', count(*) from storage.objects
    union all select 'public.events', count(*) from public.events
    union all select 'public.photos', count(*) from public.photos
    union all select 'public.guests', count(*) from public.guests
    union all select 'public.print_requests', count(*) from public.print_requests
    union all select 'public.users', count(*) from public.users
    union all select 'migrations', count(*) from supabase_migrations.schema_migrations
    union all select 'schema.indexes', count(*) from pg_indexes
      where schemaname not in ('pg_catalog', 'information_schema') and indexname !~ 'messages_[0-9]{4}_'
    union all select 'acl.anon_authenticated', count(*) from information_schema.role_table_grants
      where grantee in ('anon', 'authenticated') and table_name !~ 'messages_[0-9]{4}_'
    union all select 'schema.constraints', count(*) from pg_constraint c
      where c.connamespace::regnamespace::text not in ('pg_catalog', 'information_schema')
        and coalesce(c.conrelid::regclass::text, '') !~ 'messages_[0-9]{4}_'"
}

offsite_enabled() { [ -n "${RCLONE_REMOTE:-}" ]; }

require_rclone_config() {
  [ -s "$RCLONE_CONFIG" ] || {
    log "Falta $RCLONE_CONFIG (infra/backup/rclone/rclone.conf). Créalo con: docker compose run --rm --entrypoint rclone backup config"
    return 1
  }
}

# Publica en public.server_settings.backup_status lo que el panel muestra:
# último resultado, respaldos guardados, destinos de rclone y si hay uno en curso.
report_status() {
  last='{}'
  [ -f "$STATUS_FILE" ] && last=$(cat "$STATUS_FILE")
  running=false
  [ -d "$LOCK_DIR" ] && running=true
  files=$(find "$DB_DIR" -name '*.tar' -type f -exec stat -c '%n|%s|%Y' {} \; 2>/dev/null |
    jq -R -s 'split("\n") | map(select(length > 0) | split("|")
      | {name: (.[0] | split("/") | last), kind: (.[0] | split("/") | .[-2]), bytes: (.[1] | tonumber), at: (.[2] | tonumber | todate)})
      | sort_by(.at) | reverse | .[:40]')
  remotes='[]'
  if [ -s "$RCLONE_CONFIG" ]; then
    remotes=$(rclone listremotes 2>/dev/null | jq -R -s 'split("\n") | map(select(length > 0) | rtrimstr(":"))')
  fi
  status=$(jq -n --argjson last "$last" --argjson files "${files:-[]}" --argjson remotes "$remotes" \
    --argjson running "$running" --arg at "$(date -Iseconds)" --arg tz "${TZ:-UTC}" \
    '{syncedAt: $at, timezone: $tz, running: $running, last: $last, files: $files, remotes: $remotes}')
  psql -X -q -v ON_ERROR_STOP=1 -v s="$status" <<'SQL' >/dev/null || log "No se pudo publicar el estado de los respaldos"
update public.server_settings set backup_status = :'s'::jsonb;
SQL
}
