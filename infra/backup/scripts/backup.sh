#!/bin/sh
# Respaldo completo de la base, con rotación y copia fuera del servidor.
#   docker compose exec backup backup.sh
#
# Cada respaldo es un .tar con:
#   postgres.dump        pg_dump -Fc de la base `postgres` (public, auth, storage, vault, cron…)
#   roles.sql            roles de Postgres (algunos los crean los servicios al arrancar)
#   pgsodium_root.key    clave raíz del Vault: sin ella los secretos no se descifran
#   manifest.txt         fecha, versión y conteos para verificar la restauración
# Los archivos de fotos no van aquí: con BACKUP_STORAGE_FILES=true se
# copian (incrementales) al destino de rclone.
. /usr/local/bin/lib.sh
load_config

KEEP_DAILY=${BACKUP_KEEP_DAILY:-7}
KEEP_WEEKLY=${BACKUP_KEEP_WEEKLY:-4}
KEEP_MONTHLY=${BACKUP_KEEP_MONTHLY:-3}

ts=$(date +%Y-%m-%d_%H%M%S)
mkdir -p "$DB_DIR/daily" "$DB_DIR/weekly" "$DB_DIR/monthly"
# Uno a la vez (programado, "Respaldar ahora" o a mano).
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  log "Ya hay un respaldo en curso; no se inicia otro."
  exit 0
fi
work=$(mktemp -d "$BACKUP_DIR/.tmp-XXXXXX")
trap 'rm -rf "$work"; rmdir "$LOCK_DIR" 2>/dev/null; report_status' EXIT
report_status

fail() {
  log "ERROR: $1"
  write_status error "$1"
  notify "Respaldo fallido" "$1. Revisa: docker compose logs backup" ERROR || true
  exit 1
}

log "Respaldo $ts…"
# Sin datos de tablas de registro que se regeneran solas.
pg_dump -Fc -Z 6 \
  --exclude-table-data=net._http_response \
  --exclude-table-data=cron.job_run_details \
  -f "$work/postgres.dump" || fail "pg_dump falló"
pg_restore -l "$work/postgres.dump" >/dev/null || fail "El volcado no se puede leer"
pg_dumpall --roles-only --no-role-passwords -f "$work/roles.sql" || fail "No se pudieron exportar los roles"
cp /pgconfig/pgsodium_root.key "$work/pgsodium_root.key" || fail "No se pudo leer la clave del Vault (volumen db-config)"

{
  echo "created_at=$(date -Iseconds)"
  echo "server_version=$(psql -X -At -c 'show server_version')"
  snapshot_counts
} > "$work/manifest.txt" || fail "No se pudo escribir el manifiesto"

file="$DB_DIR/daily/gocam360_$ts.tar"
[ -e "$file" ] && fail "Ya existe $(basename "$file"); no se sobrescribe un respaldo"
tar -C "$work" -cf "$file.part" postgres.dump roles.sql pgsodium_root.key manifest.txt || fail "No se pudo armar el .tar"
chmod 600 "$file.part"
mv "$file.part" "$file"
size=$(du -h "$file" | cut -f1)
log "Guardado $(basename "$file") ($size)"

# Domingo → semanal; día 1 → mensual. Enlace duro (no ocupa espacio extra) o,
# si el disco no lo admite, una copia.
keep_copy() {
  ln -f "$file" "$1/" 2>/dev/null || cp -f "$file" "$1/" || fail "No se pudo guardar la copia en $1"
}
if [ "$(date +%u)" = 7 ]; then keep_copy "$DB_DIR/weekly"; fi
if [ "$(date +%d)" = 01 ]; then keep_copy "$DB_DIR/monthly"; fi
rotate "$DB_DIR/daily" "$KEEP_DAILY"
rotate "$DB_DIR/weekly" "$KEEP_WEEKLY"
rotate "$DB_DIR/monthly" "$KEEP_MONTHLY"

if offsite_enabled; then
  require_rclone_config || fail "Falta la configuración de rclone"
  log "Copia fuera del servidor → $RCLONE_REMOTE"
  # copy nunca borra en el destino; las copias viejas se borran por antigüedad.
  rclone copy "$DB_DIR" "$RCLONE_REMOTE/db" --no-update-modtime || fail "No se pudo copiar el respaldo a $RCLONE_REMOTE"
  for rule in "daily $((KEEP_DAILY + 1))" "weekly $((KEEP_WEEKLY * 7 + 1))" "monthly $((KEEP_MONTHLY * 31 + 1))"; do
    kind=${rule% *} days=${rule#* }
    # Solo si la carpeta ya existe afuera (monthly aparece recién el día 1).
    if rclone lsf "$RCLONE_REMOTE/db/$kind" >/dev/null 2>&1; then
      rclone delete "$RCLONE_REMOTE/db/$kind" --min-age "${days}d" || log "No se pudieron borrar copias viejas en $kind"
    fi
  done

  if [ "${BACKUP_STORAGE_FILES:-false}" = true ]; then
    # Si el volumen no está montado, sync borraría todo en el destino.
    [ -d "$STORAGE_DIR/stub" ] || fail "No se ve la carpeta de Storage (/storage/stub); no se sincroniza"
    log "Fotos → $RCLONE_REMOTE/storage (incremental)"
    # sync: lo purgado en el servidor también se borra afuera (privacidad).
    # Los ZIP del álbum se regeneran solos.
    rclone sync "$STORAGE_DIR" "$RCLONE_REMOTE/storage" \
      --exclude '.*.tmp' --exclude '**/archives/**' --exclude '.gitkeep' \
      || fail "No se pudieron copiar las fotos a $RCLONE_REMOTE"
  fi
fi

write_status ok "Respaldo correcto" "$(basename "$file")" "$size"
log "Listo."
