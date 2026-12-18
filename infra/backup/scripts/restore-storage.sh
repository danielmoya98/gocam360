#!/bin/sh
# Trae las fotos desde la copia fuera del servidor (rclone) y rehace sus
# metadatos. Storage guarda el tipo de archivo en atributos extendidos del
# disco, que las copias no conservan: se reponen desde storage.objects.
#   restore-storage.sh            (descarga + metadatos)
#   restore-storage.sh --metadata (solo metadatos)
. /usr/local/bin/lib.sh

if [ "${1:-}" != --metadata ]; then
  offsite_enabled || { log "RCLONE_REMOTE no está configurado: no hay copia de fotos que traer"; exit 1; }
  require_rclone_config
  log "Descargando $RCLONE_REMOTE/storage → Storage…"
  rclone copy "$RCLONE_REMOTE/storage" "$STORAGE_DIR"
fi

log "Reponiendo metadatos (content-type, cache-control)…"
total=0 fixed=0 missing=0
psql -X -At -F "$(printf '\t')" -c "
  select bucket_id || '/' || name || '/' || coalesce(version, ''),
         coalesce(metadata->>'mimetype', 'application/octet-stream'),
         coalesce(metadata->>'cacheControl', 'no-cache')
  from storage.objects" > /tmp/objects.tsv
while IFS="$(printf '\t')" read -r path mime cache; do
  total=$((total + 1))
  f="$STORAGE_DIR/stub/stub/$path"
  if [ -f "$f" ]; then
    setfattr -n user.supabase.content-type -v "$mime" "$f"
    setfattr -n user.supabase.cache-control -v "$cache" "$f"
    fixed=$((fixed + 1))
  else
    missing=$((missing + 1))
  fi
done < /tmp/objects.tsv
rm -f /tmp/objects.tsv
log "Objetos: $total · con metadatos repuestos: $fixed · sin archivo en disco: $missing"
