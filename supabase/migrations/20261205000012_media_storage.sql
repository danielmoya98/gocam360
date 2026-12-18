-- =============================================================================
-- gocam360 · Fotos y videos en Supabase Storage (servidor propio)
--
-- Reemplaza a Cloudinary como almacén cuando el frontend usa
-- media.provider = 'storage'. Las fotos que ya están en Cloudinary siguen
-- funcionando: las URLs de ambos orígenes conviven.
--
--   · Bucket público `media` con la misma estructura de carpetas que Cloudinary
--     (sin el prefijo gocam360/): events/{id}/photos|videos|archives, frames,
--     covers, backgrounds, logos, branding. Nombres de archivo = UUID.
--   · Subidas con las mismas reglas que la Edge Function cloudinary-sign
--     (función storage_can_upload). Solo el servicio borra o sobrescribe.
--   · Las URLs de medios aceptan http://localhost para el entorno local.
--   · Una foto de Storage solo puede apuntar a la carpeta de su propio evento.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- URLs de medios: https en todos lados; http solo para localhost (desarrollo).
-- ---------------------------------------------------------------------------
create or replace function public.is_media_url(p_url text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_url ~ '^https://' or p_url ~ '^http://(localhost|127\.0\.0\.1)(:[0-9]+)?/';
$$;

alter table public.photos drop constraint if exists photos_storage_path_check;
alter table public.photos drop constraint if exists photos_thumbnail_path_check;
alter table public.photos drop constraint if exists photos_original_path_check;
alter table public.photos
  add constraint photos_storage_path_check check (public.is_media_url(storage_path)),
  add constraint photos_thumbnail_path_check check (thumbnail_path is null or public.is_media_url(thumbnail_path)),
  add constraint photos_original_path_check check (original_path is null or public.is_media_url(original_path));

alter table public.events drop constraint if exists events_background_image_check;
alter table public.events
  add constraint events_background_image_check check (background_image is null or public.is_media_url(background_image));

alter table public.system_settings drop constraint if exists system_settings_brand_logo_url_check;
alter table public.system_settings
  add constraint system_settings_brand_logo_url_check check (brand_logo_url is null or public.is_media_url(brand_logo_url));

-- ---------------------------------------------------------------------------
-- Bucket
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'media', 'media', true, 524288000, -- 500 MB (videos 360°)
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
        'video/mp4', 'video/quicktime', 'video/webm', 'application/zip']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- ¿Puede la sesión actual crear este objeto en `media`?
--   · invitado: events/{evento}/photos/{uuid}.jpg|png|webp de un evento ACTIVO
--     al que se unió (can_upload_to_event).
--   · operador: también videos de sus eventos, y portadas, fondos y logos.
--   · SUPER_ADMIN: además marcos y marca blanca.
-- Los ZIP (events/{id}/archives) solo los escribe el servicio (event-archive).
-- ---------------------------------------------------------------------------
create or replace function public.storage_can_upload(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_parts    text[] := string_to_array(p_name, '/');
  v_event_id uuid;
  v_uuid_file constant text := '^[0-9a-f-]{36}';
begin
  if p_name is null or p_name ~ '\.\.' then
    return false;
  end if;

  if v_parts[1] = 'events' and array_length(v_parts, 1) = 4 then
    if v_parts[2] !~ '^[0-9a-f-]{36}$' then
      return false;
    end if;
    v_event_id := v_parts[2]::uuid;

    if v_parts[3] = 'photos' and v_parts[4] ~ (v_uuid_file || '\.(jpe?g|png|webp)$') then
      return public.can_upload_to_event(v_event_id);
    end if;
    if v_parts[3] = 'videos' and v_parts[4] ~ (v_uuid_file || '(\.(mp4|mov|webm)|\.poster\.jpg)$') then
      return public.is_event_operator(v_event_id);
    end if;
    return false;
  end if;

  if array_length(v_parts, 1) = 2 and v_parts[2] ~ (v_uuid_file || '\.(jpe?g|png|webp)$') then
    if v_parts[1] in ('covers', 'backgrounds', 'logos') then
      return public.is_admin_or_super();
    end if;
    if v_parts[1] in ('frames', 'branding') then
      return public.is_super_admin();
    end if;
  end if;

  return false;
end;
$$;
revoke all on function public.storage_can_upload(text) from public, anon;
grant execute on function public.storage_can_upload(text) to authenticated;

drop policy if exists media_insert on storage.objects;
create policy media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.storage_can_upload(name));

-- Storage devuelve la fila recién creada (INSERT … RETURNING), lo que exige
-- verla: cada sesión ve solo los objetos de `media` que ella misma subió.
-- La lectura pública de los archivos va por la URL pública, sin RLS.
drop policy if exists media_select_own on storage.objects;
create policy media_select_own on storage.objects for select to authenticated
  using (bucket_id = 'media' and owner_id = (select auth.uid())::text);

-- ---------------------------------------------------------------------------
-- Una foto guardada en Storage debe estar en la carpeta de su evento (evita
-- que un invitado registre como suya la URL de otro evento).
-- ---------------------------------------------------------------------------
create or replace function public.tg_photos_storage_path()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_marker constant text := '/storage/v1/object/public/media/';
begin
  if position(v_marker in new.storage_path) > 0
     and split_part(new.storage_path, v_marker, 2) !~ ('^events/' || new.event_id::text || '/(photos|videos)/') then
    raise exception 'La foto no pertenece a la carpeta de este evento' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_photos_storage_path on public.photos;
create trigger trg_photos_storage_path before insert or update of storage_path on public.photos
  for each row execute function public.tg_photos_storage_path();
