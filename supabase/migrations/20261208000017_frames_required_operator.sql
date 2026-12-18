-- =============================================================================
-- Marcos obligatorios para imprimir, marcos solo del dueño y latido del agente
-- =============================================================================
-- 1. Solo el dueño (SUPER_ADMIN) asigna marcos a un evento. El operador los ve.
-- 2. No se imprime una foto sin marco (para nadie: invitado ni operador).
-- 3. Las tiras de fotos siempre llevan un marco de tira subido por el dueño.
-- 4. print_agents: el agente de impresión reporta que está vivo (consola del operador).

-- 1 ---------------------------------------------------------------------------
drop policy if exists event_frames_write on public.event_frames;
create policy event_frames_write on public.event_frames for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

-- 2 ---------------------------------------------------------------------------
create or replace function public.tg_print_needs_frame()
returns trigger
language plpgsql
security definer -- lee la foto aunque RLS no se lo permita a quien inserta
set search_path = ''
as $$
begin
  if not exists (select 1 from public.photos p where p.id = new.photo_id and p.frame_id is not null) then
    raise exception 'Esta foto no tiene marco: solo se imprimen fotos con un marco del evento'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_print_needs_frame on public.print_requests;
create trigger trg_print_needs_frame before insert on public.print_requests
  for each row execute function public.tg_print_needs_frame();

-- 3 ---------------------------------------------------------------------------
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

-- 4 ---------------------------------------------------------------------------
create table if not exists public.print_agents (
  event_id    uuid not null references public.events (id) on delete cascade,
  agent_id    text not null check (char_length(agent_id) between 1 and 64),
  printer     text check (printer is null or char_length(printer) <= 120),
  mode        text check (mode in ('manual', 'auto')),
  dry_run     boolean not null default false,
  last_error  text check (last_error is null or char_length(last_error) <= 500),
  started_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  primary key (event_id, agent_id)
);
alter table public.print_agents enable row level security;
revoke all on public.print_agents from anon, authenticated;
grant select on public.print_agents to authenticated;
create policy print_agents_select on public.print_agents for select to authenticated
  using (public.is_event_operator(event_id));

-- El agente (sesión del operador) se reporta cada pocos segundos.
create or replace function public.print_agent_heartbeat(
  p_event_id uuid, p_agent_id text, p_printer text default null, p_mode text default null,
  p_dry_run boolean default false, p_last_error text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_event_operator(p_event_id) then
    raise exception 'No tienes acceso a este evento' using errcode = '42501';
  end if;
  insert into public.print_agents as a (event_id, agent_id, printer, mode, dry_run, last_error, started_at, last_seen)
  values (p_event_id, left(p_agent_id, 64), left(p_printer, 120), p_mode, coalesce(p_dry_run, false),
          left(p_last_error, 500), now(), now())
  on conflict (event_id, agent_id) do update
    set printer = excluded.printer, mode = excluded.mode, dry_run = excluded.dry_run,
        last_error = excluded.last_error, last_seen = now(),
        -- Si estuvo caído más de 2 minutos cuenta como un arranque nuevo
        started_at = case when a.last_seen < now() - interval '2 minutes' then now() else a.started_at end;
end;
$$;
revoke all on function public.print_agent_heartbeat(uuid, text, text, text, boolean, text) from public, anon;
grant execute on function public.print_agent_heartbeat(uuid, text, text, text, boolean, text) to authenticated;

