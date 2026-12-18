#!/bin/sh
# Cada hora: aviso si el disco pasa DISK_ALERT_PERCENT o si el último respaldo
# correcto tiene más de un día. Cada aviso se repite como máximo una vez por día.
. /usr/local/bin/lib.sh

LIMIT=${DISK_ALERT_PERCENT:-80}

usage=$(df -P "$STORAGE_DIR" | awk 'NR == 2 { gsub("%", "", $5); print $5 }')
free=$(df -Ph "$STORAGE_DIR" | awk 'NR == 2 { print $4 }')
log "Disco: ${usage}% usado, $free libres (aviso desde ${LIMIT}%)"
if [ "${usage:-0}" -ge "$LIMIT" ]; then
  notify_once_a_day disk "Disco casi lleno" \
    "El disco del servidor está al ${usage}% (quedan $free). Baja los días de galería de los eventos o borra eventos viejos." WARNING
fi

# Respaldo atrasado (más de 26 h sin uno correcto).
if [ -f "$STATUS_FILE" ]; then
  last_ok=$(find "$DB_DIR/daily" -name '*.tar' -mmin -1560 2>/dev/null | head -1)
  if [ -z "$last_ok" ]; then
    notify_once_a_day stale "Respaldo atrasado" \
      "No hay un respaldo correcto de la base en las últimas 26 horas." ERROR
  fi
fi
