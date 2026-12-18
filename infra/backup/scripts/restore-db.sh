#!/bin/sh
# Restaura la base desde un respaldo .tar. Lo llama infra/scripts/restore.mjs,
# que antes detiene los demás servicios y después instala la clave del Vault.
#   restore-db.sh /backups/db/daily/gocam360_AAAA-MM-DD_HHMMSS.tar
. /usr/local/bin/lib.sh

file=${1:?Uso: restore-db.sh <archivo.tar>}
[ -f "$file" ] || { log "No existe $file"; exit 1; }

work="$BACKUP_DIR/.restore"
rm -rf "$work" && mkdir -p "$work" && chmod 700 "$work"
tar -C "$work" -xf "$file" postgres.dump roles.sql pgsodium_root.key manifest.txt
pg_restore -l "$work/postgres.dump" >/dev/null

log "Roles…"
# Los que ya existen dan aviso y se siguen; los que faltan se crean.
psql -X -q -f "$work/roles.sql" >/dev/null 2>&1 || true

log "Cerrando conexiones abiertas…"
psql -X -q -At -c "select count(pg_terminate_backend(pid)) from pg_stat_activity
  where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend'" >/dev/null

# Las particiones diarias de realtime.messages (mensajes efímeros de Realtime)
# las crea el servicio por su cuenta y chocan con --clean: se dejan fuera.
pg_restore -l "$work/postgres.dump" |
  grep -v -E 'realtime .*messages_[0-9]{4}_[0-9]{2}_[0-9]{2}' > "$work/toc.list"

log "Restaurando $(basename "$file")…"
# pg_restore crea los objetos como supabase_admin, y los permisos por defecto de
# ese rol (y de otros) darían acceso a anon/authenticated a cada tabla nueva:
# el volcado solo reaplica los permisos explícitos. Se quitan esos permisos por
# defecto antes de crear nada; al final el volcado restablece los del original.
# Todo en una sola transacción: si algo falla, la base queda como estaba.
{
  echo 'BEGIN;'
  psql -X -At -c "
    select format('ALTER DEFAULT PRIVILEGES FOR ROLE %I %s REVOKE ALL ON %s FROM %I;',
      r.rolname,
      case when d.defaclnamespace = 0 then '' else format('IN SCHEMA %I', n.nspname) end,
      case d.defaclobjtype when 'r' then 'TABLES' when 'S' then 'SEQUENCES' when 'f' then 'FUNCTIONS'
        when 'T' then 'TYPES' when 'n' then 'SCHEMAS' end,
      g.rolname)
    from pg_default_acl d
    join pg_roles r on r.oid = d.defaclrole
    left join pg_namespace n on n.oid = d.defaclnamespace
    cross join lateral aclexplode(d.defaclacl) a
    join pg_roles g on g.oid = a.grantee
    where a.grantee <> d.defaclrole"
  pg_restore --clean --if-exists -L "$work/toc.list" -f - "$work/postgres.dump"
  echo 'COMMIT;'
} > "$work/restore.sql"
if ! psql -X -q -v ON_ERROR_STOP=1 -f "$work/restore.sql" > /dev/null 2> "$work/errors.txt"; then
  log "La restauración falló (no se cambió nada en la base):"
  grep -v '^NOTICE' "$work/errors.txt" | tail -20
  exit 1
fi
rm -f "$work/restore.sql"

log "Verificando (respaldo → base restaurada):"
snapshot_counts > "$work/after.txt"
grep -v -e '^created_at=' -e '^server_version=' "$work/manifest.txt" | while IFS='=' read -r name expected; do
  actual=$(grep "^$name=" "$work/after.txt" | cut -d= -f2)
  if [ "$actual" = "$expected" ]; then log "  $name: $expected OK"; else log "  $name: $expected → ${actual:-?} DISTINTO"; fi
done
grep -v -e '^created_at=' -e '^server_version=' "$work/manifest.txt" | sort > "$work/a.txt"
sort "$work/after.txt" > "$work/b.txt"
if ! cmp -s "$work/a.txt" "$work/b.txt"; then
  # Respaldos viejos no traen los conteos de esquema: solo se avisa.
  log "AVISO: hay diferencias con el manifiesto del respaldo (revisa arriba)."
fi
rm -f "$work/a.txt" "$work/b.txt" "$work/after.txt"

# La clave del Vault queda para que restore.mjs la copie al contenedor db.
rm -f "$work/postgres.dump" "$work/roles.sql" "$work/toc.list"
log "Base restaurada."
