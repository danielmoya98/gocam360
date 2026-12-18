-- =============================================================================
-- Tiras de fotos (servidor propio): 2 a 6 fotos apiladas en una tira de 2x6".
--
-- * frames.layout = 'STRIP' + frames.slots: huecos de la tira como fracciones
--   del lienzo [{x,y,w,h}, …] de arriba a abajo (el panel los detecta en el PNG).
-- * events.strips_enabled: el operador ofrece (o no) tiras a los invitados.
-- * photos.strip_parts: las fotos originales de la tira (Storage del evento).
--   El trigger escribe storage_path = {origen}/media/v1/strip/{id}.jpg: el
--   servicio media arma la tira (y la impresión 10x15 con dos tiras para el
--   corte de 2" de la impresora). Muro, galería y ZIP la usan como una foto más.
-- * Una tira es UNA foto y UNA impresión para el cupo del invitado.
-- * Sin marco hay diseños por defecto de 3 o 4 fotos (infra/media/src/strip.mjs
--   y frontend shared/models/photo-strip.ts: mantener en sincronía).
-- =============================================================================

alter table public.frames
  add column if not exists layout text not null default 'SINGLE',
  add column if not exists slots  jsonb;

create or replace function public.valid_strip_slots(p_slots jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_s jsonb;
  v_x numeric; v_y numeric; v_w numeric; v_h numeric;
begin
  if p_slots is null or jsonb_typeof(p_slots) <> 'array' or jsonb_array_length(p_slots) not between 2 and 6 then
    return false;
  end if;
  for v_s in select * from jsonb_array_elements(p_slots) loop
    if jsonb_typeof(v_s) <> 'object'
       or jsonb_typeof(v_s -> 'x') <> 'number' or jsonb_typeof(v_s -> 'y') <> 'number'
       or jsonb_typeof(v_s -> 'w') <> 'number' or jsonb_typeof(v_s -> 'h') <> 'number' then
      return false;
    end if;
    v_x := (v_s ->> 'x')::numeric; v_y := (v_s ->> 'y')::numeric;
    v_w := (v_s ->> 'w')::numeric; v_h := (v_s ->> 'h')::numeric;
    if v_x < 0 or v_y < 0 or v_w < 0.05 or v_h < 0.03 or v_x + v_w > 1.001 or v_y + v_h > 1.001 then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

alter table public.frames drop constraint if exists frames_layout_check;
alter table public.frames add constraint frames_layout_check check (
  (layout = 'SINGLE' and slots is null) or (layout = 'STRIP' and public.valid_strip_slots(slots))
);

alter table public.events
  add column if not exists strips_enabled boolean not null default false;

alter table public.photos
  add column if not exists strip_parts text[];
alter table public.photos drop constraint if exists photos_strip_parts_check;
alter table public.photos add constraint photos_strip_parts_check check (
  strip_parts is null or cardinality(strip_parts) between 2 and 6
);

-- ---------------------------------------------------------------------------
-- Validación y URL de la tira. Corre después de trg_photos_effect y
-- trg_photos_storage_path (orden alfabético), así que define la URL final.
-- ---------------------------------------------------------------------------
create or replace function public.tg_photos_strip()
returns trigger
language plpgsql
security definer -- lee events/frames aunque RLS no se lo permita al invitado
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
  if new.media_type is distinct from 'IMAGE' then
    raise exception 'Las tiras solo llevan fotos' using errcode = '22023';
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
  elsif cardinality(new.strip_parts) not in (3, 4) then
    raise exception 'La tira sin marco lleva 3 o 4 fotos' using errcode = '22023';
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

drop trigger if exists trg_photos_strip on public.photos;
create trigger trg_photos_strip before insert or update of strip_parts on public.photos
  for each row execute function public.tg_photos_strip();

-- Al borrar una tira se purgan sus fotos originales (la URL de la tira no es un archivo).
create or replace function public.after_photo_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.strip_parts is not null then
    insert into public.storage_purge_queue (event_id, asset_url, public_id)
    select old.event_id, p, null from unnest(old.strip_parts) p;
  else
    insert into public.storage_purge_queue (event_id, asset_url, public_id)
    values (old.event_id, old.storage_path, old.public_id);
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC públicas: el invitado necesita saber si hay tiras y los huecos de cada marco.
-- ---------------------------------------------------------------------------
create or replace function public._event_frames_json(p_event_id uuid)
returns json
language sql stable security definer
set search_path = ''
as $$
  select coalesce(json_agg(json_build_object(
           'display_order', ef.display_order,
           'frame', json_build_object(
             'id', f.id, 'name', f.name, 'preview_image', f.preview_image,
             'overlay_image', f.overlay_image, 'orientation', f.orientation, 'active', f.active,
             'layout', f.layout, 'slots', f.slots)
         ) order by ef.display_order), '[]'::json)
  from public.event_frames ef
  join public.frames f on f.id = ef.frame_id
  where ef.event_id = p_event_id and f.active;
$$;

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
    'strips_enabled', v_e.strips_enabled,
    'status', v_e.status,
    'event_frames', public._event_frames_json(v_e.id)
  );
end;
$$;
