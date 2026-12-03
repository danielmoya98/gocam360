# 🎥 gocam360 Enterprise — System Context & Architecture Guide

This document serves as the single source of truth for the **gocam360** platform. Any AI agent, developer, or assistant working in this repository must follow these rules, database schemas, and architectural guidelines.

---

## 📌 Executive Summary & Tech Stack

**gocam360** is a SaaS platform for managing interactive 360° photo booths, event galleries, real-time projection walls (Live Wall), and physical thermal print stations (DNP/Fuji 10x15 format).

### Core Stack (Post-Migration Target):
* **Frontend**: **Angular v22+** (Standalone Components, Signals reactives, Tailwind CSS v4, Lucide/Spartan UI).
* **Backend as a Service (BaaS)**: **Supabase** (PostgreSQL 17, Row Level Security, Supabase Auth, Supabase Realtime, `pgmq` queues, `pg_cron` jobs).
* **Media & CDN**: **Cloudinary** (Dynamic overlays, frame composition, `f_auto,q_auto` compression, thumbnail generation).
* **Hosting**: Render / Vercel (SPA Static Site).

---

## 🗄️ Supabase Configuration & Credentials

* **Organization**: `daniel` (`wagnriylesonhzdtmunw`)
* **Project Name**: `gocam360`
* **Project Reference ID**: `azlqivppzpgflbrjljoy`
* **Project URL**: `https://azlqivppzpgflbrjljoy.supabase.co`
* **Region**: `us-east-1`
* **Anon Key (Public Client)**:
  `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF6bHFpdnBwenBnZmxicmpsam95Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzMDg2MjYsImV4cCI6MjExMTg4NDYyNn0.4W5F_oEN-gJ9fFgBq-dXuRaKR9PFtKkankZ3F9UR0gk`

---

## 👥 Role Matrix & Permissions

| Role | Target Persona | Views & Permissions |
| :--- | :--- | :--- |
| **`SUPER_ADMIN`** | Business Owner | • Full access to all modules and global executive dashboard.<br>• **Sole creator/deleter of events** and accounts.<br>• Assigns events to operators.<br>• Uploads Canva Frames (with orientation tagging).<br>• Access to `audit_logs` and global revenue/usage KPIs. |
| **`ADMIN` (Operator)** | Event Booth Staff | • **Only sees assigned events** (`admin_id = current_user_id`).<br>• Controls the **Print Queue** (`PENDING` $\rightarrow$ `PRINTING` $\rightarrow$ `PRINTED`).<br>• Sends **WhatsApp alerts** to guests when prints are ready.<br>• Projects the **Live Wall**.<br>• Downloads the full ZIP and shares the gallery link with the Host.<br>• Cannot create events, cannot create users, cannot view audit logs. |
| **`GUEST`** | Party Attendee | • No account needed. Scans QR on tables $\rightarrow$ registers with name + WhatsApp number.<br>• Takes photos; app detects **Vertical vs Horizontal** and filters Canva frames.<br>• Uploads photo to Live Wall & digital gallery.<br>• Requests paper print (controlled by `maxPrintsPerGuest`).<br>• Can request a business quote (CRM Lead). |
| **`HOST`** | Event Client | • Receives private gallery link & full event ZIP download via WhatsApp. |

---

## 🗃️ Database Schema & Active Policies

> **Source of truth: `supabase/migrations/`.** Never change the schema from the dashboard; add a new migration and run `npx supabase db push --remote`. Security smoke test (rolls back, leaves no data): `npx supabase db query --remote -f supabase/tests/smoke_test.sql`.

### Tables in PostgreSQL (`public`):
1. **`users`**: Admins & Super Admins.
2. **`events`**: Events config, dates, tokens (`qr_token`, `gallery_token`, `access_code`), quotas (`max_photos_per_guest`, `max_prints_per_guest`), retention (`gallery_retention_days`), branding.
3. **`frames`**: Canva frame designs with **`orientation`** (`'PORTRAIT'`, `'LANDSCAPE'`, `'SQUARE'`).
4. **`event_frames`**: Event-to-frame relations and display ordering.
5. **`guests`**: Guest registry (unique phone, full name).
6. **`event_guests`**: Quotas and activity tracking per event-guest pair.
7. **`photos`**: Cloudinary URLs, dimensions, likes, guest and frame links. `media_type` = `IMAGE` | `VIDEO` (360° videos, uploaded only by staff to `gocam360/events/{id}/videos`; guests are forced to `IMAGE`; videos cannot be printed).
8. **`print_requests`**: Physical print queue (`PENDING`, `PRINTING`, `PRINTED`, `CANCELLED`). Has denormalized `event_id` (set by trigger) — always filter queries/Realtime by it.
9. **`crm_leads`**: Inbound commercial sales inquiries from party attendees.
10. **`audit_logs`**: System audit trail (Superadmin only), written automatically by triggers.
11. **`notifications`**: System notifications for users.
12. **`system_settings`**: Single row `id = 'global_config'`.
13. **`storage_purge_queue`**: Cloudinary assets of expired events pending deletion (to be processed by an Edge Function).

### Security (RLS) Status:
* **All tables have RLS ENABLED** + explicit minimal GRANTs (Supabase defaults revoked). Helpers: `is_super_admin()`, `is_admin_or_super()`, `is_event_operator(event_uuid)`, `is_event_public(event_uuid)`.
* **Business rules live in the DB, not the browser**: triggers enforce `max_photos_per_guest` / `max_prints_per_guest` (row-locked), guest-belongs-to-event, photo ownership on print, `PENDING` status for guest prints, `https://` URLs only (no base64).
* **Guests (`anon`) never read `events` directly**: use RPCs `get_public_event(code)`, `join_event(...)`, `get_public_gallery(token)`, `get_live_wall(code)`, `like_photo(id)`. Codes match exactly (no wildcards). `anon` sees only `guests(id, name)` — never phones.
* Roles are read from `public.users.role`, **never** from `user_metadata` (user-editable). Operators cannot reassign events, change codes, or change their own role/status (guard triggers).
* User management only via RPCs: `setup_first_admin` (only while no SUPER_ADMIN exists), `create_operator_user`, `admin_update_user`, `admin_delete_user`.
* **Guest identity = anonymous Supabase session.** The guest page calls `supabase.auth.signInAnonymously()`; `join_event` binds `guests.auth_uid = auth.uid()`. Triggers resolve the guest from `current_guest_id()` and **ignore any `guest_id` sent by the client**. Anonymous sessions never open the dashboard (`AuthService` requires an active `public.users` profile). Anonymous users older than 30 days are deleted nightly by `pg_cron`. Auth rate limit for anonymous sign-ins is 500/h per IP (venues share one IP).
* **Moderation**: `events.moderation_enabled`; guest photos enter as `photos.status = 'PENDING_REVIEW'` and only `APPROVED` ones reach Live Wall/gallery. Operators moderate in `/dashboard/moderation`. Client handlers must also filter `status === 'APPROVED'` (the wall may run in an operator session that receives pending rows).
* **Cloudinary uploads are signed** by the Edge Function `supabase/functions/cloudinary-sign` (secrets `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`). Guests may only upload to `gocam360/events/{eventId}/photos` of an ACTIVE event they joined. No unsigned upload preset.
* **Print output**: `CloudinaryService.buildPrintUrl()` → 1844×1240 (10x15 @ 300 dpi), `g_auto:faces` crop, optional themed background (`events.background_image`: `e_background_removal` + underlay), frame overlay, optional caption (`events.print_caption`, `caption_color`, `caption_position` → `l_text` with stroke; commas/slashes double-escaped), `f_jpg,q_95`. **The same logic is duplicated in `print-agent/agent.mjs` — keep both in sync.** Background removal is async: Cloudinary answers **423** until ready, so clients retry (`CloudinaryService.fetchWhenReady`, agent loop). Guest photos are resized to 2400 px long side before upload.
* **360° videos**: `CloudinaryService.videoUrl()` applies `events.video_effect` (`SLOWMO` → `e_accelerate:-50`, `BOOMERANG` → `e_boomerang`) and the event logo as a watermark; `videoPosterUrl()` gives the JPG poster. Operators upload in `/dashboard/videos` and show a QR to `/gallery/{gallery_token}?item={id}`. The album ZIP (`event-archive`) includes images only.
* **White label (single business)**: `system_settings.brand_*` (name, tagline, logo_url, primary_color, support_whatsapp, website, instagram, footer_text; CHECK-validated), edited by SUPER_ADMIN in Settings → "Marca blanca" (logo uploaded to `gocam360/branding`). Public read only through RPC `get_public_branding()`. `BrandingService` loads it at startup (cached in localStorage `gocam360_branding`), sets title, favicon and CSS var `--brand` (Tailwind `bg-brand`/`text-brand`); use `<app-brand-mark>` and `brand().name` instead of hardcoding "gocam360" in UI. No payments and no multi-tenant (one business per deployment).
* **UI system**: tokens, themes and motion live in `frontend/src/styles.css` (fonts Bricolage Grotesque + Instrument Sans, self-hosted via `@fontsource-variable`). Themes via `ThemeService.setTheme('light'|'dark'|'darkroom'|'system')`. Navigation has a single source: `shared/navigation.ts` (sidebar, mobile drawer, command palette, breadcrumbs). Use `<app-empty-state>` for empty lists and `<app-aperture [spinning]="true">` for loaders. Icons animate on hover by `data-icon` (CSS only). All motion must respect `prefers-reduced-motion`. Palette "noche de evento" (dark: `#07060F` bg, `#0E0C1F` surfaces, `#221E3D` borders, `#E9E7F5` text; default brand `#6C5CFF`, secondary glow `#3D8BFF`) shared by the panel and the landing. Scroll/motion helpers in `shared/motion/`: `MotionService` (Lenis smooth scroll via `enableSmoothScroll(destroyRef)`, one rAF loop `onFrame`), `appReveal` (enter **and** exit by IntersectionObserver → `data-in`, CSS `.reveal[data-reveal=…]` in `styles.css`), `appScrollProgress` (publishes CSS var `--p`), `appPointerTilt` (`--mx/--my/--px/--py`). Avoid Tailwind utility names as custom class names (e.g. `.ring`). Public sales page: `/producto` (`pages/landing`). Quality report: `docs/ANALISIS_CALIDAD_FRONTEND.md`; feature backlog: `docs/FUNCIONALIDADES_PROPUESTAS.md`.
* **Internal Edge Function calls** (`cloudinary-purge`, `whatsapp-notify`): from SQL via `public._call_edge_function(name, body)` → `pg_net` with header `x-internal-secret`. URL and secret live in **Supabase Vault** (`gocam360_functions_url`, `gocam360_internal_secret`), never in migrations; the same secret is the function secret `INTERNAL_FN_SECRET`. Both functions are deployed with `--no-verify-jwt` (see `supabase/config.jsonc`) and check the secret or the caller's role themselves.
* **Edge Functions**: `cloudinary-sign` (signed uploads), `event-archive` (album ZIP via Cloudinary `generate_archive`, parts of 100, cached by photo set; `{token}` public/APPROVED or `{eventId}` operator), `cloudinary-purge`, `whatsapp-notify`. Shared helpers in `supabase/functions/_shared/common.ts`.
* Known residual risk: whoever knows a guest's phone number can re-bind that guest to their device (quotas stay per guest, so they cannot be multiplied). Real fix: phone OTP. APPROVED photos of ACTIVE/FINISHED events are readable by `anon` (needed for Realtime `postgres_changes`).

### Realtime Subscriptions Active:
* `supabase_realtime` publication includes: `photos`, `print_requests`, `events`, `notifications`.

---

## 🚀 Key Feature Workflows

### 1. Canva Frames by Orientation
When a guest captures/selects a photo:
```typescript
const isLandscape = img.width > img.height;
const requiredOrientation = isLandscape ? 'LANDSCAPE' : 'PORTRAIT';
this.availableFrames = this.eventFrames().filter(f => f.orientation === requiredOrientation);
```

### 2. Print Queue, Print Agent & WhatsApp Notification
* **Print agent** (`print-agent/`, Node ≥ 22 on the Windows station laptop): logs in as the event operator, listens to `print_requests` by Realtime (+ polling), claims each job with a conditional UPDATE (`agent_id IS NULL`), downloads the 1844×1240 JPG and prints it full-bleed through `print-image.ps1` (System.Drawing, auto orientation), then sets `PRINTED`. `MODE=manual` prints what the operator marks `PRINTING`; `MODE=auto` also prints `PENDING` requests of APPROVED photos. On failure the job returns to `PENDING` with `print_error`. Moving a job back to `PENDING`/`PRINTING` from the UI clears `agent_id` (reprint).
* **Automatic WhatsApp**: the transition to `PRINTED` fires `whatsapp-notify` (Meta WhatsApp Cloud API template `foto_impresa` with {{1}} name, {{2}} event). `print_requests.notify_status`: `QUEUED` → `SENT` | `FAILED` | `MANUAL`. Without secrets `WHATSAPP_TOKEN` / `WHATSAPP_PHONE_NUMBER_ID` it stays `MANUAL` and the operator uses the manual button. Global switch: `system_settings.whatsapp_auto_notify`.
* Manual fallback — operator clicks `💬 WhatsApp`:
```typescript
const message = `¡Hola ${guest.name}! 🎉 Tu fotografía del evento *${event.name}* ya está impresa y lista para retirar en la mesa de fotos.`;
window.open(`https://wa.me/${guest.phone.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`, '_blank');
```

### 3. Automated Rolling Storage Purge (Cron + Cloudinary)
* Every deleted photo (manual, cascade or expiry) is queued in `storage_purge_queue` by trigger `after_photo_delete`; deleting or expiring an event also queues its folder (`cloudinary-folder:gocam360/events/{id}/`).
* `pg_cron` runs nightly at 04:00 (America/La_Paz): marks expired events (`gallery_retention_days`), deletes their photo rows and calls `cloudinary-purge`.
* `cloudinary-purge` deletes whole event folders by prefix (image, video, raw → includes ZIPs) for deleted/EXPIRED events and single assets by `public_id` (batches of 100) otherwise. Max 5 attempts per row; errors stay in `storage_purge_queue.error`.
* All media of an event must live under `gocam360/events/{eventId}/`.

---

## 🗺️ Migration Roadmap (NestJS $\rightarrow$ Pure Supabase BaaS)

See the full detailed guide in `docs/ARCHITECTURE_AND_MIGRATION_GUIDE.md`.
