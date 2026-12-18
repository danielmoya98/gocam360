-- Efectos artísticos para las fotos de invitados (caricatura, dibujo, óleo…).
--
-- Son transformaciones de Cloudinary, así que no se guardan copias nuevas: la
-- foto original se sube una vez y la base inserta el efecto en la URL de
-- entrega (storage_path / thumbnail_path). original_path conserva la original.
-- Muro, galería, "mis fotos" y moderación muestran storage_path tal cual; la
-- impresión (CloudinaryService.buildPrintUrl y print-agent) y el ZIP leen el
-- efecto de esa misma URL.
--
-- El catálogo vive en public.photo_effect_transform(); el frontend tiene una
-- copia solo para las miniaturas (shared/models/photo-effects.ts).

create or replace function public.photo_effect_transform(p_effect text)
returns text
language sql immutable
set search_path = ''
as $$
  select case p_effect
    when 'CARTOON' then 'e_cartoonify'
    when 'SKETCH'  then 'e_cartoonify:70:bw'
    when 'OIL'     then 'e_oil_paint:70'
    when 'INK'     then 'e_art:hokusai'
    when 'AURORA'  then 'e_art:aurora'
    when 'NOIR'    then 'e_art:zorro'
    when 'SEPIA'   then 'e_sepia:70'
    when 'PIXEL'   then 'e_pixelate:14'
  end
$$;

alter table public.events
  add column if not exists photo_effects text[] not null
    default array['CARTOON', 'SKETCH', 'OIL', 'INK', 'NOIR', 'SEPIA'];

alter table public.events
  add constraint events_photo_effects_valid check (
    photo_effects <@ array['CARTOON', 'SKETCH', 'OIL', 'INK', 'AURORA', 'NOIR', 'SEPIA', 'PIXEL']
  );

alter table public.photos
  add column if not exists effect text
    check (effect in ('CARTOON', 'SKETCH', 'OIL', 'INK', 'AURORA', 'NOIR', 'SEPIA', 'PIXEL'));

-- El efecto lo elige el invitado al subir; la base valida que el evento lo
-- ofrezca y escribe la transformación en la URL (el navegador no puede colar
-- transformaciones propias por esta vía). Después no se puede cambiar.
create or replace function public.tg_photos_apply_effect()
returns trigger
language plpgsql
security definer -- lee events aunque RLS no se lo permita al invitado
set search_path = ''
as $$
declare
  v_t text;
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

drop trigger if exists trg_photos_effect on public.photos;
create trigger trg_photos_effect before insert or update of effect on public.photos
  for each row execute function public.tg_photos_apply_effect();

-- El invitado necesita saber qué efectos ofrece el evento.
create or replace function public.get_public_event(p_code text)
returns json
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_id uuid := public._find_event_by_code(p_code);
  v_e  public.events%rowtype;
begin
  select * into v_e from public.events where id = v_id and status = 'ACTIVE';
  if not found then
    raise exception 'Evento no encontrado o código inválido' using errcode = 'P0002';
  end if;

  return json_build_object(
    'id', v_e.id, 'name', v_e.name, 'description', v_e.description,
    'cover_image', v_e.cover_image, 'logo_url', v_e.logo_url, 'primary_color', v_e.primary_color,
    'host_name', v_e.host_name, 'location', v_e.location, 'event_date', v_e.event_date,
    'access_code', v_e.access_code, 'qr_token', v_e.qr_token, 'gallery_token', v_e.gallery_token,
    'max_photos_per_guest', v_e.max_photos_per_guest, 'max_prints_per_guest', v_e.max_prints_per_guest,
    'moderation_enabled', v_e.moderation_enabled,
    'photo_effects', v_e.photo_effects,
    'status', v_e.status,
    'event_frames', public._event_frames_json(v_e.id)
  );
end;
$$;
