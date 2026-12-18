# Respaldos de gocam360: pg_dump diario con rotación, copia fuera del servidor
# (rclone), alerta de disco y restauración. Ver infra/README.md → "Respaldos".
FROM alpine:3.22

# postgresql17-client: misma versión mayor que la base (Supabase 17.x).
# attr: setfattr, para rehacer los metadatos de los archivos de Storage al restaurar.
RUN apk add --no-cache postgresql17-client tar attr jq curl tzdata ca-certificates
# Aparte: es el paquete grande (copia fuera del servidor).
RUN apk add --no-cache rclone

COPY scripts/ /usr/local/bin/
RUN chmod 755 /usr/local/bin/*.sh && mkdir -p /backups /config/rclone

ENV RCLONE_CONFIG=/config/rclone/rclone.conf
HEALTHCHECK --interval=5m --timeout=10s --start-period=1m CMD ["/usr/local/bin/healthcheck.sh"]
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
