-- =============================================================================
-- Efectos de foto con Supabase Storage (servidor propio, fase 3 del plan VPS).
--
-- En Cloudinary el efecto va dentro de la URL (/image/upload/e_…/). Con Storage
-- lo aplica el servicio `media` (infra/media) en el mismo dominio:
--   original : {origen}/storage/v1/object/public/media/events/{id}/photos/{f}.jpg
--   con efecto: {origen}/media/v1/fx/{efecto}/events/{id}/photos/{f}.jpg
--   miniatura : la misma URL con ?w=600
-- Igual que antes, original_path guarda la original y todo lo que muestra
-- storage_path recibe el efecto sin cambios. La impresión la arma el servicio
-- media leyendo el efecto de la fila (no de la URL).
-- =============================================================================

create or replace function public.tg_photos_apply_effect()
returns trigger
language plpgsql
security definer -- lee events aunque RLS no se lo permita al invitado
set search_path = ''
as $$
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

  if new.media_type is distinct from 'IMAGE' then
    raise exception 'Los efectos solo se aplican a fotos' using errcode = '22023';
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
$$;

-- Carpeta del evento: vale para la URL de Storage y para la del servicio media,
-- y también para original_path (de ahí sale la impresión).
-- trg_photos_effect corre antes (orden alfabético), así que aquí ya llegan las
-- URLs finales.
create or replace function public.tg_photos_storage_path()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_re   constant text := '/(storage/v1/object/public/media|media/v1/fx/[a-z]+)/';
  v_path text;
begin
  foreach v_path in array array[new.storage_path, new.original_path] loop
    continue when v_path is null or v_path !~ v_re;
    if (regexp_split_to_array(v_path, v_re))[2] !~ ('^events/' || new.event_id::text || '/(photos|videos)/') then
      raise exception 'La foto no pertenece a la carpeta de este evento' using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists trg_photos_storage_path on public.photos;
create trigger trg_photos_storage_path before insert or update of storage_path, original_path on public.photos
  for each row execute function public.tg_photos_storage_path();
