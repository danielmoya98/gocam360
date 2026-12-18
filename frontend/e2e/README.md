# Pruebas de punta a punta (e2e)

Playwright contra el stack autoalojado de `infra/` (la PC o un VPS de pruebas).
Es un paquete aparte del frontend: no comparte `node_modules` con Angular.

**Nunca contra producción**: usa la clave `service_role` para preparar datos y
borra todo lo que crea (prefijo `E2E`, correos `e2e-*@gocam360.test`).

## Qué cubre

| Archivo | Flujo |
| :--- | :--- |
| `01-acceso-y-configuracion` | Login, `setup_first_admin` cerrado, permisos del operador, alta/baja de operadores, marca blanca |
| `02-eventos` | Crear evento (operador, estado, marco, efectos, texto, límites, moderación), QR, el operador solo ve lo suyo |
| `03-invitado` | Unirse con el QR, foto vertical con efecto y marco, foto horizontal (sin marcos verticales), cupo de impresiones en la base |
| `04-moderacion-muro-galeria` | Aprobar/rechazar, muro en vivo por Realtime (también sin sesión), galería pública y "me gusta" |
| `05-impresion-y-whatsapp` | JPG 10x15, agente de impresión en modo manual y automático (imprime a PDF), WhatsApp manual y automático (servidor falso de Meta) |
| `06-dashboard-y-auditoria` | Métricas y reporte PDF del dueño, bitácora, panel del operador |
| `07-zip-purga-respaldo` | ZIP del álbum, respaldo → purga de un evento vencido → restauración |

Las pruebas corren en orden (`workers: 1`) y comparten datos en `.state/run.json`.

## Cómo correrlas

1. Levantar el stack (ver `infra/README.md`).
2. Frontend contra el stack, en otra terminal:

```powershell
npm --prefix frontend start -- --port 4201
```

3. Instalar y correr:

```powershell
cd frontend/e2e
```

```powershell
npm install
```

```powershell
npx playwright test
```

Tarda unos 10 minutos. Para ver el informe con capturas y trazas de las fallas:

```powershell
npx playwright show-report
```

Usa el Chrome instalado. Para usar el Chromium de Playwright: `npx playwright install chromium` y `$env:E2E_BROWSER_CHANNEL='bundled'`.

## Variables

| Variable | Por defecto |
| :--- | :--- |
| `E2E_BASE_URL` | `http://localhost:4201` |
| `E2E_SUPABASE_URL` | `SUPABASE_PUBLIC_URL` de `infra/supabase/.env` |
| `E2E_ANON_KEY`, `E2E_SERVICE_ROLE_KEY` | `ANON_KEY`, `SERVICE_ROLE_KEY` de `infra/supabase/.env` |
| `E2E_DOCKER=0` | Salta lo que reinicia servicios (WhatsApp automático, respaldo/restauración) |
| `E2E_KEEP=1` | No borra los datos al terminar (para mirarlos en el panel) |
| `E2E_PRINTER` | Impresora del agente; por defecto `Microsoft Print to PDF` |

## Efectos secundarios

- Cada corrida completa hace **un respaldo** y **una restauración** de la base
  local (la rotación guarda 7 diarios). La restauración vuelve la base al
  momento del respaldo, a mitad de la corrida.
- La prueba de WhatsApp automático recrea el servicio `functions` con un
  servidor falso de Meta y lo devuelve a su configuración al terminar.

## Prueba de carga

50 fotos seguidas por el servicio media (subida, efecto, miniatura e impresión
10x15), con tiempos p50/p95 y la RAM del contenedor. Crea y borra su propio evento:

```powershell
npm run carga
```

Otra cantidad: `node scripts/carga-fotos.mjs 100`.
