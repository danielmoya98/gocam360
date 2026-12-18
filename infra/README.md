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
  `VAULT_ENC_KEY` y `JWT_SECRET` una copia restaurada del servidor no sirve.

## Monitoreo del servidor

El servicio `monitor` (`infra/monitor`, contenedor `gocam360-monitor`) toma una medida
por minuto: CPU, RAM, disco, carga, tiempo encendido y el estado/RAM/CPU de cada
contenedor del stack. Lee `/proc` y el socket de Docker **en solo lectura** (solo GET)
y guarda en `public.system_metrics` (se conservan 7 días). El dueño lo ve en el inicio
del panel (secciones Servidor y Almacenamiento) mediante `get_server_health()`.
Avisos a la campana (y a `ALERT_WEBHOOK_URL`): RAM ≥ `MEM_ALERT_PERCENT` 5 minutos,
CPU ≥ `CPU_ALERT_PERCENT` 10 minutos, o un servicio principal caído (uno cada 6 h), y
disco ≥ `DISK_ALERT_PERCENT` (80; uno por día).

## Recuperar contraseñas

- **Por correo**: "¿Olvidaste tu contraseña?" en el login (`/recuperar`) manda un enlace
  a `/restablecer`. Necesita SMTP en `infra/supabase/.env` (`SMTP_HOST`, `SMTP_PORT`,
  `SMTP_USER`, `SMTP_PASS`, `SMTP_ADMIN_EMAIL`) y el dominio en `ADDITIONAL_REDIRECT_URLS`.
- **Sin correo**: el dueño, en Equipo → menú de la cuenta → "Enlace para nueva
  contraseña" (función `admin-recovery-link`, vale 1 hora, queda en auditoría) y lo
  manda por WhatsApp.
- **Si el dueño perdió el acceso**: en el VPS,
  `node infra/scripts/reset-password.mjs correo@dominio` imprime el enlace.

## Copias de seguridad

El sistema no hace respaldos propios: los hace Hostinger (hPanel → VPS → Copias de
seguridad). Ahí se elige la frecuencia y desde ahí se restaura el servidor entero. Antes
de una actualización, crear una instantánea (snapshot) a mano.

## Actualizar Supabase

Los archivos oficiales no se editan, así que se pueden reemplazar con una versión
nueva de `docker/` de https://github.com/supabase/supabase (anotar el commit en
`UPSTREAM_COMMIT`) o usar su `update.sh`. Siempre con una instantánea previa.

## Detener o borrar

```powershell
cd infra/supabase; docker compose down
```

Borrar todo (base de datos y archivos incluidos, sin vuelta atrás):

```powershell
cd infra/supabase; docker compose down -v; Remove-Item -Recurse -Force volumes/db/data, volumes/storage
```
