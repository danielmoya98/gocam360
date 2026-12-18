#!/bin/sh
# Cada minuto (crond): aplica la configuración de respaldos elegida en el panel
# (public.server_settings), lanza "Respaldar ahora" si se pidió y publica el estado.
. /usr/local/bin/lib.sh

row=$(psql -X -At -F '|' -c "
  select backup_enabled, to_char(backup_time, 'HH24:MI'), backup_keep_daily, backup_keep_weekly,
         backup_keep_monthly, backup_offsite_enabled, coalesce(backup_offsite_remote, ''),
         backup_include_files, coalesce(extract(epoch from backup_requested_at)::bigint, 0)
  from public.server_settings where id = 'server'") || { log "config-sync: no se pudo leer server_settings"; exit 0; }
[ -n "$row" ] || exit 0

IFS='|' read -r enabled at keep_d keep_w keep_m offsite remote files requested <<EOF
$row
EOF

# Primera vez: si el .env ya traía un destino (RCLONE_REMOTE), se pasa al panel.
if [ -z "$remote" ] && [ -n "${RCLONE_REMOTE:-}" ] && [ ! -f "$BACKUP_DIR/.seeded" ]; then
  psql -X -q -v r="$RCLONE_REMOTE" -v f="${BACKUP_STORAGE_FILES:-false}" <<'SQL' >/dev/null && touch "$BACKUP_DIR/.seeded"
update public.server_settings
   set backup_offsite_remote = :'r', backup_offsite_enabled = true, backup_include_files = :'f'::boolean;
SQL
  remote=$RCLONE_REMOTE offsite=t
fi
touch "$BACKUP_DIR/.seeded"

b() { [ "$1" = t ] && echo true || echo false; }
target=''
[ "$offsite" = t ] && target=$remote

new_config=$(cat <<EOF
BACKUP_ENABLED=$(b "$enabled")
BACKUP_KEEP_DAILY=$keep_d
BACKUP_KEEP_WEEKLY=$keep_w
BACKUP_KEEP_MONTHLY=$keep_m
RCLONE_REMOTE='$target'
BACKUP_STORAGE_FILES=$(b "$files")
EOF
)
if [ "$new_config" != "$(cat "$CONFIG_FILE" 2>/dev/null)" ]; then
  printf '%s\n' "$new_config" > "$CONFIG_FILE.tmp" && mv "$CONFIG_FILE.tmp" "$CONFIG_FILE"
  log "config-sync: configuración actualizada (activo=$(b "$enabled"), hora=$at, destino=${target:-solo servidor})"
fi

# Crontab: hora elegida en el panel (zona horaria TZ del contenedor).
hh=${at%:*} mm=${at#*:}
cron=$(cat <<EOF
* * * * * /usr/local/bin/config-sync.sh >> /proc/1/fd/1 2>&1
${DISK_CHECK_CRON:-17 * * * *} /usr/local/bin/check-disk.sh >> /proc/1/fd/1 2>&1
EOF
)
if [ "$enabled" = t ]; then
  cron="$cron
${mm#0} ${hh#0} * * * /usr/local/bin/backup.sh >> /proc/1/fd/1 2>&1"
fi
if [ "$cron" != "$(cat /etc/crontabs/root 2>/dev/null)" ]; then
  printf '%s\n' "$cron" > /etc/crontabs/root
  echo root >> /etc/crontabs/cron.update # busybox crond relee el crontab
  log "config-sync: respaldo diario $( [ "$enabled" = t ] && echo "a las $at" || echo "apagado")"
fi

# "Respaldar ahora" (botón del panel).
last=$(cat "$BACKUP_DIR/.last-request" 2>/dev/null || echo 0)
if [ "$requested" -gt "$last" ]; then
  echo "$requested" > "$BACKUP_DIR/.last-request"
  log "config-sync: respaldo pedido desde el panel"
  /usr/local/bin/backup.sh >> /proc/1/fd/1 2>&1 &
  sleep 1
fi

# Respaldo atrasado: el equipo estaba apagado o dormido a la hora programada
# (o el último falló). Si el último correcto tiene más de 26 h, se respalda
# ahora; como mucho un intento cada 6 h para no insistir si algo está roto.
overdue=false
if [ -f "$STATUS_FILE" ]; then
  if [ -z "$(find "$STATUS_FILE" -mmin -1560)" ] || ! jq -e '.status == "ok"' "$STATUS_FILE" >/dev/null 2>&1; then
    overdue=true
  fi
fi
if [ "$enabled" = t ] && [ "$overdue" = true ] && [ ! -d "$LOCK_DIR" ] \
  && [ -z "$(find "$BACKUP_DIR/.catch-up" -mmin -360 2>/dev/null)" ]; then
  touch "$BACKUP_DIR/.catch-up"
  log "config-sync: respaldo atrasado o fallido, respaldando ahora"
  /usr/local/bin/backup.sh >> /proc/1/fd/1 2>&1 &
  sleep 1
fi

report_status
