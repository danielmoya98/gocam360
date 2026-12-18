#!/bin/sh
# Programa el respaldo con crond (hora local de TZ). La hora, la rotación y el
# destino se eligen en el panel (Configuración → Respaldos): config-sync.sh los
# aplica cada minuto. BACKUP_* y RCLONE_REMOTE del .env quedan como valores iniciales.
set -eu

cat > /etc/crontabs/root <<CRON
* * * * * /usr/local/bin/config-sync.sh >> /proc/1/fd/1 2>&1
${DISK_CHECK_CRON:-17 * * * *} /usr/local/bin/check-disk.sh >> /proc/1/fd/1 2>&1
CRON

echo "gocam360 backup · TZ=${TZ:-UTC} · configuración desde el panel (config-sync cada minuto)"
/usr/local/bin/config-sync.sh || echo "config-sync falló al arrancar; se reintenta en un minuto"
exec crond -f -l 8
