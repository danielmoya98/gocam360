-- =============================================================================
-- gocam360 · 007 · Operación del evento
--   · Purga real en Cloudinary: cola alimentada por triggers + Edge Function
--     cloudinary-purge invocada por pg_cron vía pg_net.
--   · WhatsApp automático cuando una impresión pasa a PRINTED
--     (Edge Function whatsapp-notify).
--   · Campos para el agente puente de impresión (print-agent/).
--
-- Las Edge Functions internas se llaman con la cabecera x-internal-secret.
-- La URL y el secreto viven en Supabase Vault (NO en este archivo):
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1', 'gocam360_functions_url');
--   select vault.create_secret('<secreto aleatorio>', 'gocam360_internal_secret');
-- y el mismo secreto como INTERNAL_FN_SECRET en los secrets de las funciones.
-- Sin esos secretos todo sigue funcionando: la purga solo encola y el
-- WhatsApp queda en modo MANUAL (botón wa.me del operador).
-- =============================================================================

create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------------
-- Llamada interna a Edge Functions
-- ---------------------------------------------------------------------------
create or replace function public._call_edge_function(p_name text, p_body jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'gocam360_functions_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'gocam360_internal_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;
  return net.http_post(
    url := rtrim(v_url, '/') || '/' || p_name,
    body := p_body,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', v_secret),
    timeout_milliseconds := 15000
  );
end;
$$;
revoke all on function public._call_edge_function(text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Cola de purga: cada foto borrada (a mano, por cascada o por vencimiento)
-- deja su asset en storage_purge_queue. Al borrar o vencer un evento se
-- encola además su carpeta completa (incluye los ZIP generados).
-- ---------------------------------------------------------------------------
alter table public.storage_purge_queue
  add column if not exists public_id text,
  add column if not exists attempts  int not null default 0;

create or replace function public.after_photo_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.storage_purge_queue (event_id, asset_url, public_id)
  values (old.event_id, old.storage_path, old.public_id);
  return null;
end;
$$;
drop trigger if exists trg_photo_after_delete on public.photos;
create trigger trg_photo_after_delete after delete on public.photos
  for each row execute function public.after_photo_delete();

create or replace function public._enqueue_event_folder(p_event_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.storage_purge_queue (event_id, asset_url)
  values (p_event_id, 'cloudinary-folder:gocam360/events/' || p_event_id || '/');
$$;
revoke all on function public._enqueue_event_folder(uuid) from public, anon, authenticated;

create or replace function public.after_event_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._enqueue_event_folder(old.id);
  return null;
end;
$$;
drop trigger if exists trg_event_after_delete on public.events;
create trigger trg_event_after_delete after delete on public.events
  for each row execute function public.after_event_delete();

-- Vencimiento: marca EXPIRED, encola la carpeta y borra las filas de fotos
-- (el trigger after_photo_delete encola cada asset).
create or replace function public._purge_expired_events()
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids    uuid[];
  v_photos int;
begin
  with expired as (
    update public.events
       set status = 'EXPIRED'
     where status in ('ACTIVE', 'FINISHED')
       and event_date + gallery_retention_days < current_date
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_ids from expired;

  perform public._enqueue_event_folder(x) from unnest(v_ids) as x;

  delete from public.photos p
   using public.events e
   where e.id = p.event_id and e.status = 'EXPIRED';
  get diagnostics v_photos = row_count;

  return json_build_object(
    'expiredEventsCount', coalesce(array_length(v_ids, 1), 0),
    'deletedPhotosCount', v_photos,
    'executedAt', now());
end;
$$;

-- Purga manual (SUPER_ADMIN): vence lo que corresponda y procesa la cola.
create or replace function public.purge_expired_storage()
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result json;
  v_req    bigint;
begin
  if not public.is_super_admin() then
    raise exception 'Solo SUPER_ADMIN' using errcode = '42501';
  end if;
  v_result := public._purge_expired_events();
  v_req := public._call_edge_function('cloudinary-purge');
  return (v_result::jsonb || jsonb_build_object(
    'pendingAssets', (select count(*) from public.storage_purge_queue where processed_at is null),
    'cloudinaryPurgeRequested', v_req is not null))::json;
end;
$$;

create or replace function public._cron_nightly_purge()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((select auto_purge_enabled from public.system_settings where id = 'global_config'), true) then
    perform public._purge_expired_events();
  end if;
  if exists (select 1 from public.storage_purge_queue where processed_at is null and attempts < 5) then
    perform public._call_edge_function('cloudinary-purge');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Impresión: estado de notificación y agente de impresión
-- ---------------------------------------------------------------------------
alter table public.print_requests
  add column if not exists notify_status    text check (notify_status in ('QUEUED', 'SENT', 'FAILED', 'MANUAL')),
  add column if not exists notify_error     text,
  add column if not exists agent_id         text check (agent_id is null or char_length(agent_id) <= 64),
  add column if not exists agent_claimed_at timestamptz,
  add column if not exists print_error      text check (print_error is null or char_length(print_error) <= 500);

alter table public.system_settings
  add column if not exists whatsapp_auto_notify boolean not null default true;

-- Al volver a PENDING/PRINTING desde la UI (sin tocar agent_id) se libera el
-- trabajo para que un agente lo tome de nuevo (reimpresión).
create or replace function public.before_print_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.event_id := old.event_id;
  new.photo_id := old.photo_id;
  new.guest_id := old.guest_id;

  if new.status = 'PRINTED' and old.status <> 'PRINTED' then
    new.printed_at := coalesce(new.printed_at, now());
    new.printed_by := coalesce(new.printed_by, (select auth.uid()));
  end if;

  if new.status in ('PENDING', 'PRINTING') and new.status <> old.status
     and new.agent_id is not distinct from old.agent_id then
    new.agent_id := null;
    new.agent_claimed_at := null;
    new.print_error := null;
  end if;

  if new.status = 'CANCELLED' and old.status <> 'CANCELLED' and old.guest_id is not null then
    update public.event_guests
       set prints_requested = greatest(prints_requested - old.quantity, 0)
     where event_id = old.event_id and guest_id = old.guest_id;
  end if;
  return new;
end;
$$;

create or replace function public.after_print_printed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req bigint;
begin
  if new.status = 'PRINTED' and old.status <> 'PRINTED' and new.notified_at is null
     and coalesce((select whatsapp_auto_notify from public.system_settings where id = 'global_config'), true) then
    v_req := public._call_edge_function('whatsapp-notify', jsonb_build_object('printId', new.id));
    update public.print_requests
       set notify_status = case when v_req is null then 'MANUAL' else 'QUEUED' end
     where id = new.id;
  end if;
  return null;
end;
$$;
drop trigger if exists trg_print_after_printed on public.print_requests;
create trigger trg_print_after_printed after update of status on public.print_requests
  for each row execute function public.after_print_printed();
