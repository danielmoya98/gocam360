-- =============================================================================
-- 20 · Se quitan los efectos de foto (Caricatura, Óleo, Noir…).
--      Los invitados editan su foto en el celular antes de subirla.
--
-- 1. Las fotos que tenían efecto vuelven a su original (no quedan URLs
--    /media/v1/fx/... ni transformaciones e_* de Cloudinary).
-- 2. Fuera trigger, funciones, columnas y CHECKs de efectos.
-- 3. get_public_event sin photo_effects y con un motivo claro cuando el evento
--    existe pero no está activo (hint DRAFT / FINISHED, detail = token del
--    álbum si ya terminó) para que el invitado sepa qué pasa.
-- =============================================================================

-- 1. Fotos con efecto → su original.
update public.photos
   set storage_path   = original_path,
       thumbnail_path = case
         when original_path ~ '/storage/v1/object/public/media/' then
           replace(original_path, '/storage/v1/object/public/', '/storage/v1/render/image/public/') || '?width=600'
         else original_path
       end
 where effect is not null and original_path is not null;

-- 2. Trigger, funciones, columnas.
drop trigger if exists trg_photos_effect on public.photos;
drop function if exists public.tg_photos_apply_effect();
drop function if exists public.photo_effect_transform(text);

create or replace function public.tg_photos_strip()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

-- get_public_event lee photo_effects: se reemplaza antes de borrar la columna.
create or replace function public.get_public_event(p_code text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid := public._find_event_by_code(p_code);
  v_e  public.events%rowtype;
begin
  select * into v_e from public.events where id = v_id;
  if not found then
    raise exception 'Evento no encontrado o código inválido' using errcode = 'P0002', hint = 'NOT_FOUND';
  end if;
  if v_e.status = 'DRAFT' then
    raise exception 'Este evento todavía no abrió' using errcode = 'P0002', hint = 'DRAFT';
  end if;
  if v_e.status <> 'ACTIVE' then
    raise exception 'Este evento ya terminó' using errcode = 'P0002', hint = 'FINISHED',
      detail = case when v_e.status = 'FINISHED' then v_e.gallery_token::text else '' end;
  end if;

  return json_build_object(
    'id', v_e.id, 'name', v_e.name, 'description', v_e.description,
    'cover_image', v_e.cover_image, 'logo_url', v_e.logo_url, 'primary_color', v_e.primary_color,
    'host_name', v_e.host_name, 'location', v_e.location, 'event_date', v_e.event_date,
    'access_code', v_e.access_code, 'qr_token', v_e.qr_token, 'gallery_token', v_e.gallery_token,
    'max_photos_per_guest', v_e.max_photos_per_guest, 'max_prints_per_guest', v_e.max_prints_per_guest,
    'moderation_enabled', v_e.moderation_enabled,
    'strips_enabled', v_e.strips_enabled,
    'status', v_e.status,
    'event_frames', public._event_frames_json(v_e.id)
  );
end;
$$;

alter table public.photos drop constraint if exists photos_effect_check;
alter table public.events drop constraint if exists events_photo_effects_valid;
alter table public.photos drop column if exists effect;
alter table public.events drop column if exists photo_effects;
