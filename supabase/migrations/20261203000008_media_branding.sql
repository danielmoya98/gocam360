-- =============================================================================
-- gocam360 · 008 · Diferenciación: video 360°, texto en la impresión y fondos
--   · photos.media_type (IMAGE | VIDEO) + duración. Los videos 360 los sube
--     el operador; los invitados solo pueden registrar imágenes.
--   · events.print_caption / caption_color / caption_position: texto
--     dinámico (nombres, fecha) que Cloudinary dibuja sobre cada impresión.
--   · events.background_image: fondo temático; la impresión quita el fondo
--     real (e_background_removal) y pone este debajo.
--   · events.video_effect: NONE | SLOWMO | BOOMERANG para los videos 360.
-- =============================================================================

do $$ begin
  create type public.media_type as enum ('IMAGE', 'VIDEO');
exception when duplicate_object then null; end $$;

alter table public.photos
  add column if not exists media_type       public.media_type not null default 'IMAGE',
  add column if not exists duration_seconds numeric(6, 2) check (duration_seconds is null or duration_seconds between 0 and 600);

create index if not exists idx_photos_event_media on public.photos (event_id, media_type);

alter table public.events
  add column if not exists print_caption    text check (print_caption is null or char_length(print_caption) <= 60),
  add column if not exists caption_color    text not null default '#FFFFFF' check (caption_color ~ '^#[0-9A-Fa-f]{6}$'),
  add column if not exists caption_position text not null default 'BOTTOM' check (caption_position in ('TOP', 'BOTTOM')),
  add column if not exists background_image text check (background_image is null or background_image ~ '^https://'),
  add column if not exists video_effect     text not null default 'NONE' check (video_effect in ('NONE', 'SLOWMO', 'BOOMERANG'));

-- Invitados: solo imágenes (el video lo carga el operador).
create or replace function public.before_photo_media_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_event_operator(new.event_id) then
    new.media_type := 'IMAGE';
    new.duration_seconds := null;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_photo_media_guard on public.photos;
create trigger trg_photo_media_guard before insert on public.photos
  for each row execute function public.before_photo_media_guard();

-- Los videos no se imprimen.
create or replace function public.before_print_no_video()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.photos where id = new.photo_id and media_type = 'VIDEO') then
    raise exception 'Los videos no se pueden imprimir' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_print_no_video on public.print_requests;
create trigger trg_print_no_video before insert on public.print_requests
  for each row execute function public.before_print_no_video();

-- ---------------------------------------------------------------------------
-- RPCs públicas: incluyen media_type/duración y la configuración de video
-- ---------------------------------------------------------------------------
create or replace function public.get_public_gallery(p_token text)
returns json
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_e public.events%rowtype;
begin
  select * into v_e from public.events e
   where (e.gallery_token::text = lower(trim(p_token)) or e.access_code = upper(trim(p_token)))
     and e.status in ('ACTIVE', 'FINISHED')
   limit 1;
  if not found then
    raise exception 'Galería no encontrada o expirada' using errcode = 'P0002';
  end if;

  return json_build_object(
    'event', json_build_object(
      'id', v_e.id, 'name', v_e.name, 'description', v_e.description,
      'cover_image', v_e.cover_image, 'logo_url', v_e.logo_url, 'host_name', v_e.host_name,
      'event_date', v_e.event_date, 'location', v_e.location,
      'access_code', v_e.access_code, 'gallery_token', v_e.gallery_token,
      'video_effect', v_e.video_effect),
    'photos', coalesce((
      select json_agg(json_build_object(
               'id', p.id, 'storage_path', p.storage_path, 'thumbnail_path', p.thumbnail_path,
               'uploaded_at', p.uploaded_at, 'likes_count', p.likes_count,
               'width', p.width, 'height', p.height,
               'media_type', p.media_type, 'duration_seconds', p.duration_seconds,
               'guest', json_build_object('name', coalesce(p.guest_name, 'Invitado')))
             order by p.uploaded_at desc)
      from public.photos p
      where p.event_id = v_e.id and p.status = 'APPROVED'), '[]'::json)
  );
end;
$$;

create or replace function public.get_live_wall(p_code text)
returns json
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_e public.events%rowtype;
begin
  select * into v_e from public.events e
   where (e.id::text = lower(trim(p_code)) or e.access_code = upper(trim(p_code)) or e.qr_token::text = lower(trim(p_code)))
     and e.status in ('ACTIVE', 'FINISHED')
   limit 1;
  if not found then
    raise exception 'Evento no encontrado' using errcode = 'P0002';
  end if;

  return json_build_object(
    'id', v_e.id, 'name', v_e.name, 'access_code', v_e.access_code, 'qr_token', v_e.qr_token,
    'primary_color', v_e.primary_color, 'logo_url', v_e.logo_url, 'video_effect', v_e.video_effect,
    'photos', coalesce((
      select json_agg(x order by x.uploaded_at desc) from (
        select p.id, p.storage_path, p.thumbnail_path, p.uploaded_at, p.likes_count,
               p.media_type, p.duration_seconds,
               json_build_object('name', coalesce(p.guest_name, 'Invitado')) as guest
        from public.photos p
        where p.event_id = v_e.id and p.status = 'APPROVED'
        order by p.uploaded_at desc
        limit 100) x), '[]'::json)
  );
end;
$$;
