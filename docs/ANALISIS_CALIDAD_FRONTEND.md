# Análisis de calidad del frontend — gocam360

Fecha: 2026-12-03 · Alcance: `frontend/src/app` (Angular 22.2, Tailwind 4, Spartan, Supabase JS)
Criterios: skill oficial `angular-developer` del equipo de Angular (`.claude/skills/angular-developer`).

## Resumen

| Área | Nota | Comentario corto |
| :--- | :---: | :--- |
| Arquitectura y rutas | **A-** | Todo standalone, rutas 100 % lazy (`loadComponent`), guards, interceptor, `ErrorHandler` global, View Transitions activadas. |
| Reactividad | **B+** | Signals y `computed` en todas partes; zoneless + `OnPush` por defecto (Angular 22). Falta `resource()`/`linkedSignal` donde hoy hay `subscribe` + `set`. |
| Plantillas | **A-** | Control flow moderno (`@if/@for`, 244 usos, 0 `*ngIf`). Sin `ngClass/ngStyle`. Faltan `@defer` en vistas pesadas. |
| API de componentes | **C+** | 80 `@Input/@Output` con decoradores frente a 4 `input()/output()/model()`. 44 `standalone: true` redundantes. |
| Tipado | **C** | 104 `any` (`guest-experience.service.ts` 12, `live-wall` 6, `gallery` 6). Filas de Supabase sin tipos generados. |
| Tamaño de componentes | **C** | `events.page` 751 TS + 910 HTML; `guest-event-join` 443 + 686; `users.page` 425 + 439. Mezclan listado, formularios, modales y lógica. |
| Pruebas | **D** | 5 archivos de prueba; 19 de 23 fallan porque prueban la API NestJS anterior (`GET /users`, `/audit-logs`). Cero pruebas de servicios Supabase o de la página del invitado. |
| Accesibilidad | **B-** | 37 atributos `aria-*`, roles en diálogos y paleta. Faltan navegación por teclado en la paleta, `prefers-reduced-motion`, foco atrapado en modales y `loading="lazy"` en 45 `<img>`. |
| Seguridad (cliente) | **A** | Reglas en la base (RLS + triggers), subidas firmadas, roles leídos de `public.users`, sin `innerHTML`, CSP en `index.html`. |
| Rendimiento | **B** | Lazy por ruta; imágenes Cloudinary con `f_auto,q_auto`. `jspdf` (~350 kB) entra en el chunk del dashboard y debería cargarse con `import()` al exportar. |

**Nota global: B.** La base es moderna y segura; la deuda está en componentes gigantes, tipado, decoradores antiguos y pruebas desactualizadas.

## Hallazgos y acciones recomendadas (por prioridad)

### 1. Pruebas rotas (alta)
- `users.service.spec.ts`, `users.page.spec.ts`, `audit-logs.*.spec.ts` usan `HttpTestingController` contra endpoints REST que ya no existen.
- **Acción:** reescribirlas con un `SupabaseService` falso (proveedor `useValue`) y agregar pruebas de `BrandingService`, `CloudinaryService.buildPrintUrl` (debe coincidir con `print-agent/agent.mjs`) y `guest-experience.service`.

### 2. Componentes demasiado grandes (alta)
- `events.page` debería dividirse en `event-list`, `event-form-drawer` (pestañas como componentes hijos) y `event-frames-tab`.
- `guest-event-join.page` en un componente por paso (`step-code`, `step-register`, `step-capture`, `step-done`) con un servicio de estado del flujo.
- Regla práctica: < 300 líneas por plantilla y < 250 por clase.

### 3. Migrar a API de señales (media)
- `@Input()` → `input()` / `input.required()`, `@Output()` + `EventEmitter` → `output()`, pares `isOpen`/`isOpenChange` → `model()`.
- Quitar `standalone: true` (es el valor por defecto desde v19).
- Hay migraciones automáticas: `ng generate @angular/core:signal-input-migration`, `output-migration`, `signal-queries-migration`.

### 4. Tipado de datos (media)
- Generar tipos con `npx supabase gen types typescript --project-id azlqivppzpgflbrjljoy > src/app/core/models/database.types.ts` y tipar `createClient<Database>()`.
- Elimina la mayoría de los `any` de mapeos (`mapRow(row: any)`).

### 5. Carga de datos con `resource()` (media)
- Patrones `ngOnInit → service.load().subscribe(next: set)` se pueden reemplazar con `resource({ params, loader })`, que da `isLoading()`, `error()` y `reload()` sin código extra y cancela peticiones viejas.

### 6. `@defer` y peso inicial (baja)
- Gráficos del dashboard superadmin, `jspdf` y el tour (`driver.js`) cargar con `@defer (on viewport)` o `import()` bajo demanda.

### 7. Accesibilidad (baja)
- Paleta de comandos: flechas ↑/↓, Enter y `aria-activedescendant` (resuelto en el rediseño).
- Respetar `prefers-reduced-motion` en las animaciones (resuelto en el rediseño).
- `confirm()` nativo en `videos.page.ts` → usar `ConfirmDialogComponent`.

## Lo que está bien y conviene mantener
- Reglas de negocio en la base y no en el navegador.
- Rutas lazy y guards por rol.
- Señales para estado local, `computed` para derivados.
- Limpieza de canales Realtime en `ngOnDestroy` (gallery, live-wall, prints, moderation, notifications).
- Servicios por feature (`pages/*/services`) y UI compartida en `shared/ui`.
