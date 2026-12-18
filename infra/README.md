# gocam360 autoalojado (Supabase en Docker)

El mismo stack corre en la PC de desarrollo y en el VPS. Plan completo y fases: `docs/PLAN_MIGRACION_VPS.md`.

```
infra/
  supabase/                      copia del docker oficial de Supabase (no editar; ver "Actualizar")
    docker-compose.gocam360.yml  nuestra capa: Caddy, servicio media, puertos seguros, funciones, secretos
    .env                         generado, con secretos (ignorado por git)
    UPSTREAM_COMMIT              commit de supabase/supabase del que se copió
  caddy/
    Caddyfile.local              PC: http://localhost:8000 → /media/* al servicio media, resto a Supabase
    Caddyfile                    VPS: dominio con HTTPS, API, /media/* y el frontend (frontend/dist)
  media/                         servicio propio de imágenes (Node + sharp)
  scripts/
    setup-env.mjs                genera .env con secretos nuevos
    migrate.mjs                  aplica supabase/migrations + secretos de Vault
    frontend-env.mjs             escribe environment.selfhost.ts para Angular
```

## Levantar en la PC (Docker Desktop)

Requisitos: Docker Desktop con al menos 4 GB de RAM asignados y Node 22.

```powershell
node infra/scripts/setup-env.mjs
```

```powershell
cd infra/supabase; docker compose up -d
```

En el primer arranque Postgres tarda en inicializarse y `up` puede terminar con
`container supabase-db is unhealthy`. Basta con repetir `docker compose up -d`.
El primer `up` también construye la imagen de `media` (unos minutos: instala ffmpeg).
Comprobar que los 13 servicios digan `(healthy)` (Caddy no tiene healthcheck):

```powershell
cd infra/supabase; docker compose ps
```

```powershell
node infra/scripts/migrate.mjs
```

```powershell
node infra/scripts/frontend-env.mjs
```

```powershell
npm --prefix frontend start -- --port 4201
```

Abrir http://localhost:4201: al no haber SUPER_ADMIN aparece la pantalla de configuración inicial.

Con la configuración `selfhost` las fotos, marcos y logos se guardan en
Supabase Storage (bucket `media`, en `volumes/storage/`). Cloudinary no hace falta;
sus claves solo sirven para mostrar, purgar o empaquetar fotos viejas que ya estén
allá. Si se usan, completar `CLOUDINARY_API_KEY` y `CLOUDINARY_API_SECRET` en
`infra/supabase/.env` y recrear las funciones:

```powershell
cd infra/supabase; docker compose up -d functions
```

El servicio `media` (`infra/media`, detrás de Caddy en `/media/v1`) reemplaza las
transformaciones de Cloudinary:

| Ruta | Qué hace |
|---|---|
| `/media/v1/fx/{efecto}/events/{id}/photos/{f}.jpg?w=&h=` | Efecto artístico (cartoon, dibujo, óleo, tinta, aurora, noir, sepia, pixel). La base guarda esta URL en `storage_path` al elegir un efecto. |
| `/media/v1/print/{photoId}.jpg` | JPG 10x15 a 300 dpi con recorte inteligente, efecto, marco y texto del evento (lo usan el panel y el agente de impresión). |

Todo queda en caché en el volumen `media-cache` (se borra con la purga del evento
y por antigüedad, `MEDIA_CACHE_MAX_AGE_DAYS`). Pendiente: fondo temático (quitar
fondo) en la impresión. Tras editar `infra/media`: `docker compose up -d --build media`.

## Accesos locales

| Qué | Dónde |
|---|---|
| API y medios (lo que usa el frontend, vía Caddy) | http://localhost:8000 |
| Studio (panel de Supabase) | http://localhost:8000 (o directo al gateway en 127.0.0.1:8100) con usuario/clave `DASHBOARD_*` del `.env` |
| Postgres (vía Supavisor) | `127.0.0.1:54322`, usuario `postgres.gocam360`, clave `POSTGRES_PASSWORD` |
| SQL directo | `docker exec -it supabase-db psql -U postgres` |

Prueba de seguridad (hace rollback, no deja datos):

```powershell
Get-Content supabase/tests/smoke_test.sql | docker exec -i supabase-db psql -U postgres -d postgres -X -q
```

Termina con `ERROR: SMOKE RESULT: ok=N fallas=0`: el ERROR es intencional para deshacer todo.

## Qué cambia respecto a Supabase en la nube

- Edge Functions: no se despliegan. Se montan desde `supabase/functions/*` (ver
  `docker-compose.gocam360.yml`); al agregar una función nueva hay que sumar su línea ahí.
  Tras editar una función: `docker compose restart functions`.
- Secretos de funciones: en `infra/supabase/.env`, no en `supabase secrets set`.
- Vault: `migrate.mjs` guarda `gocam360_functions_url = http://functions:9000`
  (pg_net llama a las funciones dentro de la red de Docker) y `gocam360_internal_secret`.
- Caddy es la única entrada. Gateway (8100) y Postgres escuchan solo en `127.0.0.1`
  porque Docker se salta el firewall del VPS. Para probar desde el celular en la misma
  red: `CADDY_BIND=0.0.0.0` en `.env` (y usar la IP de la PC en `SUPABASE_PUBLIC_URL`).
- En el VPS (`setup-env.mjs --domain app.midominio.com --email tu@correo`) Caddy usa
  `Caddyfile`: certificado HTTPS automático, puertos 80/443 y sirve el build del
  frontend (`ng build -c production,selfhost`) desde `frontend/dist`. Studio no se
  publica: túnel SSH a `127.0.0.1:8100`.
- Hay que guardar `infra/supabase/.env` en un gestor de contraseñas: sin
  `VAULT_ENC_KEY` y `JWT_SECRET` un backup restaurado no sirve.

## Monitoreo del servidor

El servicio `monitor` (`infra/monitor`, contenedor `gocam360-monitor`) toma una medida
por minuto: CPU, RAM, disco, carga, tiempo encendido y el estado/RAM/CPU de cada
contenedor del stack. Lee `/proc` y el socket de Docker **en solo lectura** (solo GET)
y guarda en `public.system_metrics` (se conservan 7 días). El dueño lo ve en el inicio
del panel (secciones Servidor y Almacenamiento) mediante `get_server_health()`.
Avisos a la campana (y a `ALERT_WEBHOOK_URL`): RAM ≥ `MEM_ALERT_PERCENT` 5 minutos,
CPU ≥ `CPU_ALERT_PERCENT` 10 minutos, o un servicio principal caído; uno cada 6 h.

## Recuperar contraseñas

- **Por correo**: "¿Olvidaste tu contraseña?" en el login (`/recuperar`) manda un enlace
  a `/restablecer`. Necesita SMTP en `infra/supabase/.env` (`SMTP_HOST`, `SMTP_PORT`,
  `SMTP_USER`, `SMTP_PASS`, `SMTP_ADMIN_EMAIL`) y el dominio en `ADDITIONAL_REDIRECT_URLS`.
- **Sin correo**: el dueño, en Equipo → menú de la cuenta → "Enlace para nueva
  contraseña" (función `admin-recovery-link`, vale 1 hora, queda en auditoría) y lo
  manda por WhatsApp.
- **Si el dueño perdió el acceso**: en el VPS,
  `node infra/scripts/reset-password.mjs correo@dominio` imprime el enlace.

## Respaldos

El servicio `backup` (`infra/backup`, contenedor `gocam360-backup`) corre solo.
**Se configura desde el panel**: Configuración → Respaldos (activar, hora, cuántas
copias, destino externo, incluir fotos, "Respaldar ahora"). Eso se guarda en
`public.server_settings`; `config-sync.sh` lo lee cada minuto, reescribe el crontab
y publica el estado (último respaldo, copias, remotos de rclone) en
`server_settings.backup_status`. Las variables de `.env` solo son el valor inicial.

| Qué | Por defecto | Dónde se cambia |
| --- | --- | --- |
| Respaldo de la base | todos los días 03:30 (hora de `BACKUP_TZ`) | panel |
| Rotación | 7 diarios, 4 semanales (domingo), 3 mensuales (día 1) | panel |
| Copia fuera del servidor (rclone) | después de cada respaldo, si hay destino | panel (el remoto se crea una vez con `rclone config`) |
| Fotos fuera del servidor | ídem, incremental | panel |
| Aviso de disco lleno | cada hora, una vez por día como máximo | `DISK_ALERT_PERCENT` (80) |
| Aviso de respaldo atrasado (más de 26 h) | cada hora | — |

Cada respaldo es `infra/backups/db/{daily,weekly,monthly}/gocam360_AAAA-MM-DD_HHMMSS.tar`
con el volcado de la base, los roles, la **clave raíz del Vault** (`pgsodium_root.key`)
y un manifiesto con conteos (filas, índices, restricciones, permisos) que se
comparan al restaurar. Los avisos llegan a la campana del panel de cada
SUPER_ADMIN y, si se define `ALERT_WEBHOOK_URL`, a Slack/Discord/ntfy.
`infra/backups/` y `rclone.conf` están en `.gitignore`: tienen datos y claves.

Comandos (desde `infra/supabase`):

```powershell
docker compose exec backup backup.sh
```

```powershell
docker compose exec backup cat /backups/status.json
```

```powershell
docker compose logs --tail 50 backup
```

### Copia fuera del servidor

1. Crear `infra/backup/rclone/rclone.conf` con un destino (Backblaze B2, Google
   Drive, S3…) y encima un remoto `crypt` para que el proveedor no pueda leer
   las fotos. Guía en `infra/backup/rclone/LEEME.md`. Asistente interactivo:

   ```powershell
   docker compose run --rm --entrypoint rclone backup config
   ```

2. En `.env`: `RCLONE_REMOTE=b2cifrado:gocam360` (remoto `crypt` + carpeta) y,
   si se quieren las fotos, `BACKUP_STORAGE_FILES=true`. Aplicar:

   ```powershell
   docker compose up -d backup
   ```

3. Probar con un respaldo manual (`backup.sh`) y revisar que aparezca `db/` en el destino.

Guardar en el gestor de contraseñas: `infra/supabase/.env` **y** `rclone.conf`
(las contraseñas del `crypt` no se pueden recuperar).

### Restaurar

```powershell
node infra/scripts/restore.mjs
```

lista los respaldos. Para restaurar (desde la raíz del repo):

```powershell
node infra/scripts/restore.mjs ultimo --yes
```

o un archivo concreto: `node infra/scripts/restore.mjs gocam360_2026-12-06_033000.tar --yes`.
Sin `--yes` solo muestra qué va a hacer. Con `--storage` también trae las
fotos de la copia externa. El script:

1. guarda un respaldo del estado actual (por si hay que volver atrás);
2. detiene todo menos `db` y `backup`;
3. restaura en **una sola transacción** (si algo falla, la base queda igual) y
   compara los conteos con el manifiesto (`OK` / `DISTINTO`);
4. instala la clave del Vault del respaldo y reinicia `db` si cambió;
5. levanta todo y corre `migrate.mjs` (migraciones nuevas + secretos del Vault).

En un VPS nuevo (o tras perder el disco):

1. Clonar el repo y copiar `infra/supabase/.env` y `infra/backup/rclone/rclone.conf`
   guardados (no correr `setup-env.mjs` sin `--force`: generaría claves nuevas).
2. `docker compose up -d` una vez y esperar que todo esté `healthy` (cada
   servicio crea sus roles en el primer arranque).
3. Traer los respaldos de la copia externa:

   ```powershell
   docker compose exec backup sh -c 'rclone copy "$RCLONE_REMOTE/db" /backups/db'
   ```

4. `node infra/scripts/restore.mjs ultimo --storage --yes`.

## Actualizar Supabase

Los archivos oficiales no se editan, así que se pueden reemplazar con una versión
nueva de `docker/` de https://github.com/supabase/supabase (anotar el commit en
`UPSTREAM_COMMIT`) o usar su `update.sh`. Siempre con un backup previo.

## Detener o borrar

```powershell
cd infra/supabase; docker compose down
```

Borrar todo (base de datos y archivos incluidos, sin vuelta atrás):

```powershell
cd infra/supabase; docker compose down -v; Remove-Item -Recurse -Force volumes/db/data, volumes/storage
```
