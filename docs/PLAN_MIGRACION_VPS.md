# Plan: gocam360 autoalojado en un VPS (Supabase propio + fotos en el VPS)

Objetivo: que todo el sistema (frontend, base de datos, backend y fotos) corra en un solo VPS
(Hostinger, 8 GB RAM, 100 GB disco, ~13 USD/mes), sin plan pago de Supabase y sin Cloudinary.
Mientras no exista el VPS, el mismo `docker compose` corre en la PC de desarrollo (Docker Desktop),
de modo que en el VPS solo haya que copiar la carpeta, completar el `.env` y levantarlo.

## Veredicto de viabilidad

**Es viable.** Docker Desktop ya está instalado (29.7, Compose v5, 6 GB y 4 CPU asignados) y alcanza
para simular el VPS. Supabase autoalojado incluye todo lo que el sistema usa hoy: Postgres 17 con
`pg_cron`, `pg_net` y Vault, Auth con invitados anónimos, Realtime, Storage (guarda en disco) y
Edge Functions. Las migraciones, triggers y RLS se aplican sin cambios.

El único trabajo grande es **sacar Cloudinary**, que hoy hace mucho más que guardar fotos:

| Hoy en Cloudinary | Reemplazo en el VPS | Dificultad |
|---|---|---|
| Subida firmada (`cloudinary-sign`) | Supabase Storage + políticas RLS en `storage.objects` | Baja |
| Miniaturas, `f_auto,q_auto` | imgproxy (viene con Supabase Storage) | Baja |
| Impresión 1844×1240, marco, texto | Servicio `media` propio (Node + sharp) | Media |
| Recorte por caras `g_auto:faces` | sharp `attention` (saliencia) | Baja (resultado algo distinto) |
| Efectos NOIR, SEPIA, PIXEL | sharp | Baja |
| Efectos CARTOON, SKETCH, OIL, INK, AURORA | Filtros propios con sharp (aproximados) | Media/alta, el look cambia |
| Quitar fondo `e_background_removal` | Contenedor rembg (CPU, 2–5 s por foto, ~1,5 GB RAM) | Media, opcional |
| Videos: slowmo, boomerang, marca de agua, póster | ffmpeg en el servicio `media` | Media |
| ZIP del álbum `generate_archive` | ZIP generado por el servicio `media` desde el disco | Baja |
| Purga de carpetas | Borrado en Storage por prefijo | Baja |

Riesgos a tener en cuenta:
- Los efectos artísticos no van a quedar idénticos a los de Cloudinary. Se ajustan a ojo o se quitan del catálogo.
- Un solo VPS es un único punto de falla: si se cae durante un evento, se cae todo. Hace falta monitoreo y snapshots de Hostinger.
- El VPS pasa a ser responsabilidad nuestra: actualizaciones, firewall, SSL, correo (SMTP) para Auth.
- Las fotos que ya están en Cloudinary siguen funcionando mientras la cuenta exista; no se migran (se empieza limpio o se dejan expirar).

## Arquitectura objetivo

```
                    Internet (443)
                         │
                      Caddy  ── SSL automático, un dominio
          ┌──────────────┼──────────────────┐
     /  (Angular)    /api/* (Kong)      /media/*
     archivos         │                    │
     estáticos   ┌────┴─────────────┐   servicio media (Node + sharp + ffmpeg)
                 │ Auth  REST  Realtime │   impresión, efectos, videos, ZIP
                 │ Storage  Functions   │      │
                 └────┬─────────────────┘      │
                   Postgres 17 ◄──────────────┘
                  (pg_cron, pg_net, Vault)
                      │
     volumen fotos (disco)    (respaldos: los hace Hostinger)
```

Todo vive en `infra/` del repo:
- `infra/docker-compose.yml`: el stack oficial de Supabase (sin Studio público ni Logflare para ahorrar RAM) más `media`, `monitor` y `caddy`.
- `infra/.env.example`: todas las claves con valores de ejemplo. El `.env` real nunca se commitea.
- `infra/Caddyfile`, `infra/scripts/` (migraciones, claves, limpieza local).

## Fases

### Fase 0 — Estructura y decisiones (½ día) ✅ hecha (2026-12-05)
- Crear `infra/` con el compose oficial de Supabase autoalojado, recortado.
- Definir dominios: en local `localhost`; en el VPS, por ejemplo `app.dominio.com`.
- Generar claves JWT/anon/service con un script (no a mano).
- **Prueba:** `docker compose up` levanta todo y responde `/auth/v1/health`.

### Fase 1 — Supabase local con el sistema actual (1–2 días) ✅ hecha (2026-12-05; falta probar subidas con las claves de Cloudinary)
- Aplicar las 11 migraciones con `supabase db push --db-url` contra el Postgres local.
- Cargar en Vault la URL de funciones y el secreto interno; desplegar las 4 Edge Functions en el contenedor `functions`.
- Activar invitados anónimos, rate limits y SMTP de prueba (Mailpit en local).
- Frontend: `environment` con URL y anon key del stack local. **Cloudinary todavía activo**, para aislar problemas.
- **Prueba:** `smoke_test.sql` pasa; login de operador, invitado anónimo, muro en vivo (Realtime) y cola de impresión funcionan igual que en la nube; `pg_cron` ejecuta los jobs.

### Fase 2 — Fotos y videos en Supabase Storage (3–4 días) ✅ hecha (2026-12-05)
- Buckets `events` (fotos y videos, ruta `events/{eventId}/photos|videos/...`), `frames` y `branding`.
- Políticas RLS en `storage.objects` con las mismas reglas que hoy aplica `cloudinary-sign`: el invitado solo sube a la carpeta de un evento ACTIVO al que se unió; videos solo el staff.
- Reemplazar `CloudinaryService` por un `MediaService` con la misma interfaz (subida con progreso, URLs de miniatura, impresión, video). Los 17 archivos que lo usan cambian poco.
- `photos.storage_path` guarda la ruta del objeto en Storage (no una URL completa); el trigger de efectos y la validación `https://` se adaptan.
- Límite de tamaño de archivo de Storage subido para videos 360°.
- **Prueba:** subida de invitado, de marco, de logo y de video; un invitado no puede subir a otro evento ni leer fotos pendientes.

### Fase 3 — Servicio `media` (1,5–2,5 semanas, la fase grande) ✅ hecha (2026-12-05), salvo quitar fondo
**Resultado:** `infra/media` (Node 22 + sharp + ffmpeg) detrás de Caddy en el mismo dominio (`/media/v1`). Efectos al vuelo con caché en disco (~0,5 s la primera vez, ~0,2 s después); impresión `print/{photoId}.jpg` leída de la base (2–4 s la primera vez); videos procesados una vez (boomerang/cámara lenta + logo, lado corto 720). La migración `20261205000013` hace que elegir un efecto guarde la URL `/media/v1/fx/…` (igual que con Cloudinary). Probado: los 8 efectos, flujo del invitado con efecto + pedido de impresión, cola del operador, agente de impresión (DRY_RUN, sin Cloudinary), ZIP con efectos, purga de Storage + caché, rechazos de URLs de otro evento, smoke test 46/46, builds `production` y `production,selfhost`. Consumo: ~130 MB de RAM en reposo. **Pendiente:** fondo temático (quitar fondo, rembg) y la prueba de carga con 50 fotos seguidas (pasa a la fase 5).

Plan original:
Un solo servicio Node (sharp + ffmpeg) que reemplaza las transformaciones de Cloudinary y **elimina la lógica duplicada** entre `CloudinaryService.buildPrintUrl` y `print-agent/agent.mjs`:
- `GET /media/print/{photoId}`: JPG 1844×1240 con recorte por saliencia, fondo temático, efecto, marco y texto. El frontend y el agente de impresión piden esta misma URL.
- Efectos: al insertar la foto se genera la versión con efecto y la miniatura en disco (cola `pgmq` o webhook de base de datos), y `storage_path` apunta a esa versión. Vista previa de efectos con una URL de baja resolución.
- Videos: cámara lenta, boomerang, marca de agua y póster con ffmpeg, procesados una vez al subir.
- ZIP del álbum por partes de 100, guardado en Storage y cacheado igual que hoy.
- Quitar fondo: contenedor rembg opcional, activable por variable de entorno.
- **Prueba:** comparar lado a lado la impresión y cada efecto con la versión de Cloudinary; medir tiempo y RAM con 50 fotos seguidas.

### Fase 4 — Purga y backups (2 días) ✅ hecha (2026-12-06)
> **Actualización 2026-12-18:** los respaldos propios se quitaron (migración 21) porque los hace Hostinger. El aviso de disco pasó al servicio `monitor`. Lo que sigue queda como historial.

**Resultado:** servicio `backup` (`infra/backup`, alpine + `pg_dump` 17 + rclone + crond). Respaldo diario 03:30 (America/La_Paz) en un `.tar` con volcado, roles, clave raíz del Vault (`pgsodium_root.key`, vive en el volumen `db-config`, no en `.env`) y manifiesto de conteos; rotación 7/4/3; copia fuera del servidor con rclone (`crypt` recomendado) y, opcional, fotos/videos incrementales (`rclone sync`). Avisos a la campana de los SUPER_ADMIN (y webhook opcional): disco ≥ 80 %, respaldo atrasado > 26 h y respaldo fallido; healthcheck del contenedor. `infra/scripts/restore.mjs` (en vez de `restore.sh`, para que funcione igual en Windows y Linux): respaldo de seguridad → restauración en una sola transacción → clave del Vault → `migrate.mjs`. Probado: ciclo completo de respaldo y restauración con todos los conteos OK (filas, 201 índices, 231 restricciones, 110 permisos) y la foto completa de seguridad (4370 líneas de permisos, políticas, triggers) idéntica antes y después; smoke test 46/46; copia cifrada fuera del servidor y restauración de una foto borrada (con su `content-type`); evento vencido purgado de la base, de Storage y de la caché de `media`; aviso de disco visible en la campana del panel. **Decisión:** `cloudinary-purge` no se renombra (el nombre lo usan el despliegue en la nube, Vault y migraciones; ya maneja Storage y Cloudinary).

Plan original:
- ✅ Adelantado en la fase 2: `cloudinary-purge` ya borra en Storage (carpetas de eventos y archivos sueltos, con el póster de los videos).
- `cloudinary-purge` pasa a `storage-purge`: borra por prefijo `events/{id}/` en Storage (no se borra directo en `storage.objects`, para no dejar archivos huérfanos en disco). El cron nocturno de las 04:00 y `gallery_retention_days` siguen igual.
- Contenedor `backup`: `pg_dump` diario comprimido, rotación (7 diarios, 4 semanales, 3 mensuales) y copia fuera del VPS con rclone (Backblaze B2 o Google Drive).
- `infra/scripts/restore.sh`, con prueba real de restauración en una base vacía.
- Aviso de disco: alerta cuando el volumen de fotos supere el 80 %.
- **Prueba:** un evento vencido desaparece de la base y del disco; se restaura un backup y el sistema arranca con esos datos.

### Fase 5 — Pruebas por módulo (3–4 días) ✅ hecha (2026-12-06)
**Resultado:** suite Playwright en `frontend/e2e/` (paquete aparte, ver su README): 23 pruebas en 7 archivos que cubren toda la checklist contra el stack autoalojado, en ~4 min, con agente de impresión real (imprime a PDF con "Microsoft Print to PDF"), WhatsApp automático contra un servidor falso de Meta (`WHATSAPP_API_BASE`) y el ciclo respaldo → purga → restauración. Crea y borra sus propios datos (prefijo `E2E`). Tests unitarios reescritos sobre un doble de Supabase (`src/testing/fake-supabase.ts`): 31/31; los e2e viejos (API NestJS) se borraron.

Prueba de carga (`npm --prefix frontend/e2e run carga`): 50 invitados distintos seguidos (sesión anónima + `join_event` + subida + efecto + miniatura + JPG 10x15) → 50/50 sin fallas en ~95–105 s; por foto p50 1,6–1,9 s, p95 ~3 s; efecto p95 ~1 s, impresión p95 ~1,4 s. RAM del servicio `media`: pico ~350 MB (CPU pico ~165 %, de un núcleo y medio), ~260 MB en reposo con la caché caliente. Entra holgado en el presupuesto de 0,5–1 GB.

Errores que encontraron las pruebas y quedaron corregidos:
- Al crear un operador sin contraseña se usaba una contraseña fija conocida → ahora es obligatoria (mín. 8).
- No había forma de activar un evento desde el panel (nacía en `DRAFT` y el invitado no podía unirse) → selector de estado en el formulario.
- Se podía guardar el evento mientras se subía el marco (quedaba sin marco) → botón bloqueado durante la subida.
- A una foto horizontal se le ofrecían marcos verticales y quedaba seleccionado el marco de la foto anterior → solo marcos de la misma orientación (o cuadrados).
- Los QR se generaban en un servicio externo (el enlace con el token de la galería salía del sistema y sin internet no había QR) → se generan en el navegador (`shared/utils/qr.ts`).
- El panel del operador ofrecía "Crear Evento" (no tiene permiso) → "Ver mis eventos".
- Botones de solo ícono sin nombre accesible (acciones de usuario, "me gusta", efecto de video) → `aria-label`/`aria-pressed`.

Plan original:
Checklist automatizada donde sea posible (Playwright) y manual en lo demás:
- Configuración: alta del primer admin, operadores, marca blanca.
- Eventos: crear, asignar, marcos y efectos.
- Invitado: QR → registro → foto → efecto → marco → subida → pedido de impresión.
- Moderación, muro en vivo y galería pública.
- Impresión con el agente real (modo manual y automático) y WhatsApp manual y automático.
- Videos 360° y su QR, ZIP del álbum, purga, backup y restauración.
- Dashboard y auditoría.
- Además: arreglar los tests unitarios rotos (19 de 23) y los e2e viejos.

### Fase 5b — Panel para operar el VPS ✅ hecha (2026-12-06)
- Servicio `monitor` + RPC `get_server_health()`: CPU, RAM, disco, servicios, base de datos y espacio de fotos en el inicio del dueño, con secciones que se muestran u ocultan ("Personalizar").
- (Quitado el 2026-12-18) Respaldos configurables desde Configuración (hora, copias, destino externo, "Respaldar ahora"); el servicio `backup` aplica los cambios en menos de un minuto.
- Recuperación de contraseña por correo (necesita SMTP), por enlace del dueño o por CLI.
- `npm start` y `npm run build` apuntan al stack propio: el panel ya no usa Cloudinary.

### Fase 6 — Instalación en el VPS (1 día, cuando esté contratado)
- Ubuntu 24.04, Docker, firewall (solo 22, 80 y 443), usuario sin root, actualizaciones automáticas.
- SMTP en `infra/supabase/.env` (Brevo, Resend, Zoho…) para "¿Olvidaste tu contraseña?" y `ENABLE_EMAIL_SIGNUP=false` (las cuentas las crea el dueño).
- DNS del dominio → IP del VPS; Caddy saca los certificados solo.
- Copiar `infra/`, completar `.env`, `docker compose up -d`, aplicar migraciones.
- Migrar datos desde Supabase en la nube (`pg_dump` de `public` y `auth`) o empezar limpio.
- Monitoreo externo gratuito (UptimeRobot o similar) y snapshots semanales de Hostinger.
- Runbook en `infra/README.md` con todos los comandos.

## Pendientes (por hacer)

Anotados el 2026-12-18, al quitar los respaldos propios.

**Antes de salir a producción**
- [ ] Confirmar en Hostinger (hPanel → VPS → Copias de seguridad) que las copias estén activas y cada cuánto se hacen. Son el único respaldo: lo posterior a la última copia se pierde si falla el servidor.
- [ ] Probar una vez la restauración desde Hostinger en el VPS, antes de tener eventos reales.
- [ ] Crear una instantánea a mano antes de cada actualización.

**Demo en la nube** (temporal; se apaga al terminar)
- [x] Crear la cuenta del dueño en `/setup` (hecho el 2026-12-18).
- [ ] Revisar con esa cuenta que Configuración y el inicio no muestren nada de respaldos.
- [ ] Poner la dirección de la demo en Supabase → Auth → URL Configuration (Site URL y Redirect URLs).
- [ ] Probar la subida completa en la demo: portada y marco desde el panel, foto de un invitado desde el celular, impresión y ZIP del álbum (Cloudinary puede bloquear la entrega de ZIP en cuentas gratuitas: Settings → Security → "PDF and ZIP files delivery").
- [ ] Correr `supabase/tests/smoke_test.sql` en la nube tras la migración 21 (deshace sus datos al terminar).

**Pruebas**
- [ ] Correr las pruebas de punta a punta: `07-zip-purga` cambió y no se ha ejecutado desde entonces (`frontend/e2e/README.md`).

**Limpieza opcional en la PC**
- [ ] Borrar las copias viejas de `infra/backups` (tienen datos reales) y las variables `BACKUP_*` y `RCLONE_REMOTE` de `infra/supabase/.env`, que ya no se usan.

## Qué se oculta en la demo en la nube

No se borró nada: con `media.provider = 'storage'` (VPS) todo vuelve a verse solo, sin cambiar código.
El interruptor es `OWN_SERVER` (`core/services/storage-media.service.ts`).

| Parte | Demo en la nube | VPS |
|---|---|---|
| Inicio → sección "Servidor" (CPU, RAM, disco, servicios) | Oculta, también en "Personalizar" | Visible |
| Inicio → "Almacenamiento" y "Espacio usado" | Espacio real en Cloudinary (función `media-usage`) | Disco y Storage del servidor |
| Evento → "Ofrecer tiras de fotos" | Visible: la tira la arma el celular (recorte al centro) | Visible: la arma el servicio `media` (recorte que busca la zona importante) |

**Por hacer al pasar al VPS**
- [ ] Comprobar que reaparece "Servidor" y que una tira nueva la arma el servicio `media` (URL `/media/v1/strip/…`).
- [ ] "Espacio usado" de la tarjeta Fotos y del PDF sale de `get_dashboard_metrics`, con un límite fijo de 25 GB pensado para Cloudinary: cambiarlo por el espacio real del disco.

## Esfuerzo total estimado

| Fase | Tiempo |
|---|---|
| 0–1 Supabase local funcionando | 2 días |
| 2 Storage | 3–4 días |
| 3 Servicio media | 1,5–2,5 semanas |
| 4 Purga y backups | 2 días |
| 5 Pruebas | 3–4 días |
| 6 VPS | 1 día |
| **Total** | **≈ 4–5 semanas** |

## Uso de recursos esperado en el VPS

- RAM: Supabase sin Studio ni Logflare ~2–2,5 GB, servicio media ~0,5–1 GB (picos al imprimir), rembg ~1,5 GB si se activa, sistema ~0,5 GB. Queda margen.
- Disco: ~20 GB para sistema e imágenes Docker; ~75 GB para fotos (≈ 50.000 fotos de 1,5 MB o ≈ 1.500 videos). Con la purga activa no debería llenarse.
