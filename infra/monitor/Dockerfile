# Monitor del servidor (infra/monitor): CPU, RAM, disco y contenedores → public.system_metrics.
FROM node:22-bookworm-slim
WORKDIR /app
COPY src ./src
ENV NODE_ENV=production
# Corre como root solo para leer el socket de Docker (montado de solo lectura, únicamente GET).
HEALTHCHECK --interval=2m --timeout=5s --start-period=30s \
  CMD node -e "process.exit(require('fs').existsSync('/proc/1') ? 0 : 1)"
CMD ["node", "src/monitor.mjs"]
