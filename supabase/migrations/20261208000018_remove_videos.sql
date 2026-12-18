-- =============================================================================
-- Sin videos 360°: la plataforma maneja solo fotos (y tiras de fotos).
--   · Borra los videos que existan (el trigger after_photo_delete los encola
--     en storage_purge_queue para borrar sus archivos).
--   · Quita photos.media_type / duration_seconds, events.video_effect, el tipo
--     public.media_type y los triggers que solo existían por los videos.
--   · Storage: ya no se aceptan archivos de video ni la carpeta events/{id}/videos.
--   · Las RPCs públicas y los triggers de efectos y tiras dejan de mirar media_type.
-- =============================================================================

delete from public.photos where media_type = 'VIDEO';

drop trigger if exists trg_photo_media_guard on public.photos;
drop function if exists public.before_photo_media_guard();
drop trigger if exists trg_print_no_video on public.print_requests;
drop function if exists public.before_print_no_video();

-- Funciones que leían las columnas que se van (se recrean sin ellas)

CREATE OR REPLACE FUNCTION public.tg_photos_apply_effect()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_t       text;
  v_marker  constant text := '/storage/v1/object/public/media/';
begin
  if tg_op = 'UPDATE' then
    if new.effect is distinct from old.effect then
      raise exception 'El efecto de una foto no se puede cambiar' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.effect is null then
    return new;
  end if;

  if not exists (
    select 1 from public.events e where e.id = new.event_id and new.effect = any (e.photo_effects)
  ) then
    raise exception 'Este evento no ofrece el efecto %', new.effect using errcode = '22023';
  end if;

  -- Servidor propio: la original debe ser una foto del bucket, sin parámetros.
  if position(v_marker in new.storage_path) > 0 then
    if new.storage_path !~ ('^https?://[^/?#]+/storage/v1/object/public/media/events/[0-9a-f-]{36}/photos/[0-9a-f-]{36}\.(jpe?g|png|webp)$') then
      raise exception 'La foto debe ser la original del almacenamiento para aplicar un efecto' using errcode = '22023';
    end if;
    new.original_path  := coalesce(new.original_path, new.storage_path);
    new.storage_path   := replace(new.storage_path, v_marker, '/media/v1/fx/' || lower(new.effect) || '/');
    new.thumbnail_path := new.storage_path || '?w=600';
    return new;
  end if;

  v_t := public.photo_effect_transform(new.effect);
  if new.storage_path !~ '^https://res\.cloudinary\.com/[^/]+/image/upload/v[0-9]+/' then
    raise exception 'La foto debe ser la original de Cloudinary para aplicar un efecto' using errcode = '22023';
  end if;

  new.original_path  := coalesce(new.original_path, new.storage_path);
  new.storage_path   := regexp_replace(new.storage_path, '/image/upload/', '/image/upload/' || v_t || '/');
  new.thumbnail_path := new.storage_path;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.tg_photos_strip()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_layout  text;
  v_slots   jsonb;
  v_origin  text;
  v_part    text;
  v_re      text;
  v_m       text[];
begin
  if tg_op = 'UPDATE' then
    if new.strip_parts is distinct from old.strip_parts then
      raise exception 'Las fotos de una tira no se pueden cambiar' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.frame_id is not null then
    select f.layout, f.slots into v_layout, v_slots from public.frames f where f.id = new.frame_id;
  end if;

  if new.strip_parts is null then
    if v_layout = 'STRIP' then
      raise exception 'Ese marco es para tiras de fotos' using errcode = '22023';
    end if;
    return new;
  end if;

  if not exists (select 1 from public.events e where e.id = new.event_id and e.strips_enabled) then
    raise exception 'Este evento no ofrece tiras de fotos' using errcode = '22023';
  end if;
  if new.effect is not null then
    raise exception 'Las tiras no llevan efecto' using errcode = '22023';
  end if;

  if new.frame_id is not null then
    if v_layout is distinct from 'STRIP' then
      raise exception 'Ese marco no es de tira' using errcode = '22023';
    end if;
    if not exists (select 1 from public.event_frames ef where ef.event_id = new.event_id and ef.frame_id = new.frame_id) then
      raise exception 'Ese marco no es de este evento' using errcode = '22023';
    end if;
    if jsonb_array_length(v_slots) <> cardinality(new.strip_parts) then
      raise exception 'La tira necesita % fotos', jsonb_array_length(v_slots) using errcode = '22023';
    end if;
  else
    raise exception 'Elige un diseño de tira del evento' using errcode = '22023';
  end if;

  if (select count(distinct p) from unnest(new.strip_parts) p) <> cardinality(new.strip_parts) then
    raise exception 'La tira repite una foto' using errcode = '22023';
  end if;

  -- Cada parte: original del bucket, en la carpeta de fotos de este evento, mismo origen.
  v_re := '^(https?://[^/?#]+)/storage/v1/object/public/media/events/' || new.event_id::text
       || '/photos/[0-9a-f-]{36}\.(jpe?g|png|webp)$';
  foreach v_part in array new.strip_parts loop
    v_m := regexp_match(v_part, v_re);
    if v_m is null then
      raise exception 'Las fotos de la tira deben estar en el almacenamiento de este evento' using errcode = '42501';
    end if;
    if v_origin is null then
      v_origin := v_m[1];
    elsif v_origin <> v_m[1] then
      raise exception 'Las fotos de la tira deben venir del mismo servidor' using errcode = '22023';
    end if;
  end loop;

  new.storage_path   := v_origin || '/media/v1/strip/' || new.id::text || '.jpg';
  new.thumbnail_path := new.storage_path || '?w=600';
  new.original_path  := null;
  new.public_id      := null;
  new.width          := 620;
  new.height         := 1844;
  new.mime_type      := 'image/jpeg';
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_live_wall(p_code text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    'primary_color', v_e.primary_color, 'logo_url', v_e.logo_url,
    'photos', coalesce((
      select json_agg(x order by x.uploaded_at desc) from (
        select p.id, p.storage_path, p.thumbnail_path, p.uploaded_at, p.likes_count,
               json_build_object('name', coalesce(p.guest_name, 'Invitado')) as guest
        from public.photos p
        where p.event_id = v_e.id and p.status = 'APPROVED'
        order by p.uploaded_at desc
        limit 100) x), '[]'::json)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_gallery(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      'primary_color', v_e.primary_color),
    'photos', coalesce((
      select json_agg(json_build_object(
               'id', p.id, 'storage_path', p.storage_path, 'thumbnail_path', p.thumbnail_path,
               'uploaded_at', p.uploaded_at, 'likes_count', p.likes_count,
               'width', p.width, 'height', p.height,
               'guest', json_build_object('name', coalesce(p.guest_name, 'Invitado')))
             order by p.uploaded_at desc)
      from public.photos p
      where p.event_id = v_e.id and p.status = 'APPROVED'), '[]'::json)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.storage_can_upload(p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

drop index if exists public.idx_photos_event_media;
alter table public.photos drop column if exists media_type;
alter table public.photos drop column if exists duration_seconds;
alter table public.events drop column if exists video_effect;
drop type if exists public.media_type;

update storage.buckets
   set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/zip']
 where id = 'media';
