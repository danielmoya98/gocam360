-- =============================================================================
-- gocam360 · 001 · Esquema base
-- Tablas, tipos, índices y triggers de timestamps.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------------
create type public.user_role         as enum ('SUPER_ADMIN', 'ADMIN');
create type public.event_status      as enum ('DRAFT', 'ACTIVE', 'FINISHED', 'EXPIRED');
create type public.frame_orientation as enum ('PORTRAIT', 'LANDSCAPE', 'SQUARE');
create type public.print_status      as enum ('PENDING', 'PRINTING', 'PRINTED', 'CANCELLED');
create type public.lead_status       as enum ('NEW', 'CONTACTED', 'CONVERTED', 'DISCARDED');

-- ---------------------------------------------------------------------------
-- updated_at automático
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- users: perfil de SUPER_ADMIN y ADMIN (1:1 con auth.users).
-- La contraseña vive SOLO en auth.users; aquí no hay password_hash.
-- ---------------------------------------------------------------------------
create table public.users (
  id            uuid primary key references auth.users (id) on delete cascade,
  full_name     text not null,
  email         text not null unique,
  role          public.user_role not null default 'ADMIN',
  status        boolean not null default true,
  avatar_url    text,
  last_login_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger trg_users_updated_at before update on public.users
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- events
-- ---------------------------------------------------------------------------
create table public.events (
  id                     uuid primary key default gen_random_uuid(),
  admin_id               uuid references public.users (id) on delete set null,
  name                   text not null check (char_length(name) between 1 and 200),
  description            text not null default '',
  host_name              text not null default '',
  host_phone             text,
  host_email             text,
  location               text,
  cover_image            text,
  event_date             date not null,
  start_time             time not null default '18:00',
  end_time               time not null default '23:00',
  access_code            text not null unique check (access_code ~ '^[A-Z0-9]{4,12}$'),
  qr_token               uuid not null unique default gen_random_uuid(),
  gallery_token          uuid not null unique default gen_random_uuid(),
  max_photos_per_guest   int  not null default 10 check (max_photos_per_guest between 0 and 1000),
  max_prints_per_guest   int  not null default 1  check (max_prints_per_guest between 0 and 100),
  gallery_retention_days int  not null default 7  check (gallery_retention_days between 1 and 365),
  primary_color          text not null default '#6366f1',
  logo_url               text,
  status                 public.event_status not null default 'DRAFT',
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index idx_events_admin_id   on public.events (admin_id);
create index idx_events_status     on public.events (status);
create index idx_events_event_date on public.events (event_date desc);
create trigger trg_events_updated_at before update on public.events
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- frames (marcos de Canva) y event_frames
-- ---------------------------------------------------------------------------
create table public.frames (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  preview_image text not null,
  overlay_image text not null,
  orientation   public.frame_orientation not null default 'PORTRAIT',
  created_by    uuid references public.users (id) on delete set null,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
create index idx_frames_active on public.frames (active, orientation);

create table public.event_frames (
  event_id      uuid not null references public.events (id) on delete cascade,
  frame_id      uuid not null references public.frames (id) on delete cascade,
  display_order int  not null default 0,
  primary key (event_id, frame_id)
);
create index idx_event_frames_frame on public.event_frames (frame_id);

-- ---------------------------------------------------------------------------
-- guests y event_guests
-- ---------------------------------------------------------------------------
create table public.guests (
  id         uuid primary key default gen_random_uuid(),
  phone      text not null unique,
  name       text not null,
  created_at timestamptz not null default now()
);

create table public.event_guests (
  id               uuid primary key default gen_random_uuid(),
  event_id         uuid not null references public.events (id) on delete cascade,
  guest_id         uuid not null references public.guests (id) on delete cascade,
  photos_uploaded  int  not null default 0,
  prints_requested int  not null default 0,
  joined_at        timestamptz not null default now(),
  last_activity    timestamptz not null default now(),
  unique (event_id, guest_id)
);
create index idx_event_guests_guest on public.event_guests (guest_id);

-- ---------------------------------------------------------------------------
-- photos
-- ---------------------------------------------------------------------------
create table public.photos (
  id             uuid primary key default gen_random_uuid(),
  event_id       uuid not null references public.events (id) on delete cascade,
  guest_id       uuid references public.guests (id) on delete set null,
  frame_id       uuid references public.frames (id) on delete set null,
  -- Solo URLs https: impide guardar data URLs base64 en la base.
  storage_path   text not null check (storage_path ~ '^https://'),
  thumbnail_path text check (thumbnail_path is null or thumbnail_path ~ '^https://'),
  original_path  text check (original_path  is null or original_path  ~ '^https://'),
  file_size      bigint not null default 0,
  mime_type      text,
  width          int,
  height         int,
  likes_count    int not null default 0,
  uploaded_at    timestamptz not null default now()
);
create index idx_photos_event_uploaded on public.photos (event_id, uploaded_at desc);
create index idx_photos_guest          on public.photos (guest_id);

-- ---------------------------------------------------------------------------
-- print_requests (event_id desnormalizado para filtrar consultas y Realtime)
-- ---------------------------------------------------------------------------
create table public.print_requests (
  id           uuid primary key default gen_random_uuid(),
  photo_id     uuid not null references public.photos (id) on delete cascade,
  event_id     uuid not null references public.events (id) on delete cascade,
  guest_id     uuid references public.guests (id) on delete set null,
  quantity     int  not null default 1 check (quantity between 1 and 10),
  status       public.print_status not null default 'PENDING',
  requested_at timestamptz not null default now(),
  printed_at   timestamptz,
  printed_by   uuid references public.users (id) on delete set null,
  notified_at  timestamptz
);
create index idx_print_requests_event_status on public.print_requests (event_id, status, requested_at desc);
create index idx_print_requests_photo        on public.print_requests (photo_id);

-- ---------------------------------------------------------------------------
-- crm_leads
-- ---------------------------------------------------------------------------
create table public.crm_leads (
  id             uuid primary key default gen_random_uuid(),
  phone          text not null check (char_length(phone) between 6 and 30),
  name           text not null check (char_length(name) between 1 and 120),
  event_id       uuid references public.events (id) on delete set null,
  event_type     text,
  estimated_date date,
  notes          text check (notes is null or char_length(notes) <= 2000),
  status         public.lead_status not null default 'NEW',
  created_at     timestamptz not null default now()
);
create index idx_crm_leads_created on public.crm_leads (created_at desc);

-- ---------------------------------------------------------------------------
-- audit_logs
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid,
  user_email text,
  action     text not null,
  entity     text not null,
  details    text,
  ip_address text,
  created_at timestamptz not null default now()
);
create index idx_audit_logs_created on public.audit_logs (created_at desc);

-- ---------------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------------
create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.users (id) on delete cascade,
  title      text not null,
  message    text not null default '',
  type       text not null default 'INFO',
  read       boolean not null default false,
  link_url   text,
  created_at timestamptz not null default now()
);
create index idx_notifications_user on public.notifications (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- system_settings (fila única 'global_config')
-- ---------------------------------------------------------------------------
create table public.system_settings (
  id                             text primary key default 'global_config' check (id = 'global_config'),
  default_max_photos_per_guest   int  not null default 15,
  default_max_prints_per_guest   int  not null default 2,
  default_gallery_retention_days int  not null default 7,
  auto_purge_enabled             boolean not null default true,
  whatsapp_guest_message         text,
  whatsapp_host_message          text,
  updated_at                     timestamptz not null default now()
);
insert into public.system_settings (id) values ('global_config');

-- ---------------------------------------------------------------------------
-- storage_purge_queue: URLs de Cloudinary pendientes de borrar.
-- La purga borra filas de photos y deja aquí los assets para que una
-- Edge Function (con el API secret de Cloudinary) los elimine.
-- ---------------------------------------------------------------------------
create table public.storage_purge_queue (
  id           bigint generated always as identity primary key,
  event_id     uuid,
  asset_url    text not null,
  enqueued_at  timestamptz not null default now(),
  processed_at timestamptz,
  error        text
);
create index idx_storage_purge_pending on public.storage_purge_queue (enqueued_at) where processed_at is null;
