-- =============================================================================
-- 22 · Tiras de fotos también en la nube (Cloudinary).
--
-- * VPS (Storage): igual que antes, strip_parts = 2 a 6 fotos y la tira la arma
--   el servicio media.
-- * Nube: no hay servicio media; el celular arma la tira y la sube terminada.
--   strip_parts = [esa URL] (una sola parte). Así sigue marcada como tira y al
--   borrarla se purga su archivo.
-- * get_live_wall dice si cada foto es una tira (is_strip): en la nube la URL
--   no lo delata.
-- =============================================================================
alter table public.photos drop constraint if exists photos_strip_parts_check;
alter table public.photos add constraint photos_strip_parts_check check (
  strip_parts is null or cardinality(strip_parts) between 1 and 6
);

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
    -- Una sola parte = tira ya armada en el celular (nube): no se cuentan huecos.
    if cardinality(new.strip_parts) > 1 and jsonb_array_length(v_slots) <> cardinality(new.strip_parts) then
      raise exception 'La tira necesita % fotos', jsonb_array_length(v_slots) using errcode = '22023';
    end if;
  else
    raise exception 'Elige un diseño de tira del evento' using errcode = '22023';
  end if;

  if (select count(distinct p) from unnest(new.strip_parts) p) <> cardinality(new.strip_parts) then
    raise exception 'La tira repite una foto' using errcode = '22023';
  end if;

  -- Nube (Cloudinary): no hay servicio media; llega la tira terminada en la carpeta del evento.
  if cardinality(new.strip_parts) = 1 then
    if new.strip_parts[1] !~ ('^https://res\.cloudinary\.com/[^/?#]+/image/upload/(v[0-9]+/)?gocam360/events/'
         || new.event_id::text || '/photos/[A-Za-z0-9_-]+\.(jpe?g|png|webp)$') then
      raise exception 'La tira debe estar en la carpeta de fotos de este evento' using errcode = '42501';
    end if;
    new.storage_path   := new.strip_parts[1];
    new.thumbnail_path := new.strip_parts[1];
    new.original_path  := null;
    new.public_id      := null;
    new.width          := 620;
    new.height         := 1844;
    new.mime_type      := 'image/jpeg';
    return new;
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
               (p.strip_parts is not null) as is_strip,
               json_build_object('name', coalesce(p.guest_name, 'Invitado')) as guest
        from public.photos p
        where p.event_id = v_e.id and p.status = 'APPROVED'
        order by p.uploaded_at desc
        limit 100) x), '[]'::json)
  );
end;
$function$;
