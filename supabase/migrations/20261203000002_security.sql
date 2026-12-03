-- =============================================================================
-- gocam360 · 002 · Seguridad
-- Funciones helper de rol, triggers de reglas de negocio (cupos, guardas),
-- auditoría, GRANTs mínimos y políticas RLS.
--
-- Modelo de acceso:
--   anon (invitado)  → sin lectura directa de events / event_guests;
--                      usa RPCs (get_public_event, join_event, ...).
--                      Lee photos/print_requests de eventos ACTIVE/FINISHED
--                      (necesario para Realtime) y solo id+name de guests.
--                      Inserta photos / print_requests / crm_leads; los cupos
--                      se validan en triggers, no en el navegador.
--   authenticated    → SUPER_ADMIN ve todo; ADMIN solo sus eventos.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Helpers de rol (SECURITY DEFINER para no recursar en RLS de users)
-- ---------------------------------------------------------------------------
create or replace function public.is_super_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.users u
    where u.id = (select auth.uid()) and u.role = 'SUPER_ADMIN' and u.status
  );
$$;

create or replace function public.is_admin_or_super()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.users u
    where u.id = (select auth.uid()) and u.status
  );
$$;

create or replace function public.is_event_operator(event_uuid uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_super_admin() or exists (
    select 1 from public.events e
    join public.users u on u.id = e.admin_id
    where e.id = event_uuid and e.admin_id = (select auth.uid()) and u.status
  );
$$;

-- ¿El evento es visible públicamente (galería / muro / invitados)?
create or replace function public.is_event_public(event_uuid uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.events e
    where e.id = event_uuid and e.status in ('ACTIVE', 'FINISHED')
  );
$$;

-- ¿El invitado participa de algún evento público?
create or replace function public.is_guest_public(guest_uuid uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.event_guests eg
    join public.events e on e.id = eg.event_id
    where eg.guest_id = guest_uuid and e.status in ('ACTIVE', 'FINISHED')
  );
$$;

-- ¿El operador actual atiende algún evento de este invitado?
create or replace function public.can_see_guest(guest_uuid uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_super_admin() or exists (
    select 1 from public.event_guests eg
    join public.events e on e.id = eg.event_id
    where eg.guest_id = guest_uuid and e.admin_id = (select auth.uid())
  );
$$;

-- ---------------------------------------------------------------------------
-- Guardas de columnas sensibles
-- ---------------------------------------------------------------------------
-- Un usuario solo puede editar su nombre/avatar/last_login; rol, estado y
-- email los cambia únicamente un SUPER_ADMIN.
create or replace function public.guard_users_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not public.is_super_admin() and (select auth.role()) <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin') then
    if new.role is distinct from old.role
       or new.status is distinct from old.status
       or new.email is distinct from old.email
       or new.id is distinct from old.id then
      raise exception 'Solo un SUPER_ADMIN puede cambiar rol, estado o email' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger trg_users_guard before update on public.users
  for each row execute function public.guard_users_update();

-- Un operador no puede reasignar el evento ni regenerar sus códigos/tokens.
create or replace function public.guard_events_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not public.is_super_admin() and (select auth.role()) <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin') then
    if new.admin_id is distinct from old.admin_id
       or new.access_code is distinct from old.access_code
       or new.qr_token is distinct from old.qr_token
       or new.gallery_token is distinct from old.gallery_token then
      raise exception 'Solo un SUPER_ADMIN puede reasignar el evento o cambiar sus códigos' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger trg_events_guard before update on public.events
  for each row execute function public.guard_events_update();

-- Normaliza el código de acceso a mayúsculas.
create or replace function public.normalize_event_code()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.access_code := upper(trim(new.access_code));
  return new;
end;
$$;
create trigger trg_events_code before insert or update of access_code on public.events
  for each row execute function public.normalize_event_code();

-- ---------------------------------------------------------------------------
-- Reglas de negocio de fotos: evento activo, invitado inscrito y cupo.
-- Corre con privilegios del dueño para poder leer events/event_guests.
-- ---------------------------------------------------------------------------
create or replace function public.before_photo_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events%rowtype;
  v_eg    public.event_guests%rowtype;
begin
  select * into v_event from public.events where id = new.event_id;
  if not found then
    raise exception 'Evento no encontrado' using errcode = 'P0002';
  end if;

  -- Operadores y superadmin pueden cargar fotos sin cupo.
  if public.is_event_operator(new.event_id) then
    return new;
  end if;

  if v_event.status <> 'ACTIVE' then
    raise exception 'El evento no está activo' using errcode = 'P0001';
  end if;
  if new.guest_id is null then
    raise exception 'Falta el invitado' using errcode = 'P0001';
  end if;

  -- Bloquea la fila del invitado: serializa subidas simultáneas.
  select * into v_eg from public.event_guests
   where event_id = new.event_id and guest_id = new.guest_id
   for update;
  if not found then
    raise exception 'El invitado no está registrado en este evento' using errcode = '42501';
  end if;

  if v_eg.photos_uploaded >= v_event.max_photos_per_guest then
    raise exception 'Alcanzaste el límite de % fotos para este evento', v_event.max_photos_per_guest
      using errcode = 'P0001';
  end if;

  if new.frame_id is not null and not exists (
    select 1 from public.event_frames ef where ef.event_id = new.event_id and ef.frame_id = new.frame_id
  ) then
    new.frame_id := null;
  end if;

  new.likes_count := 0;
  new.uploaded_at := now();
  return new;
end;
$$;
create trigger trg_photos_before_insert before insert on public.photos
  for each row execute function public.before_photo_insert();

create or replace function public.after_photo_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.guest_id is not null then
    update public.event_guests
       set photos_uploaded = photos_uploaded + 1, last_activity = now()
     where event_id = new.event_id and guest_id = new.guest_id;
  end if;
  return null;
end;
$$;
create trigger trg_photos_after_insert after insert on public.photos
  for each row execute function public.after_photo_insert();

-- ---------------------------------------------------------------------------
-- Reglas de impresión: event_id derivado de la foto, dueño de la foto y cupo.
-- ---------------------------------------------------------------------------
create or replace function public.before_print_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_photo public.photos%rowtype;
  v_event public.events%rowtype;
  v_eg    public.event_guests%rowtype;
begin
  select * into v_photo from public.photos where id = new.photo_id;
  if not found then
    raise exception 'Foto no encontrada' using errcode = 'P0002';
  end if;

  new.event_id := v_photo.event_id;
  select * into v_event from public.events where id = v_photo.event_id;

  if public.is_event_operator(new.event_id) then
    new.guest_id := coalesce(new.guest_id, v_photo.guest_id);
    return new;
  end if;

  if v_event.status <> 'ACTIVE' then
    raise exception 'El evento no está activo' using errcode = 'P0001';
  end if;
  if new.guest_id is null or new.guest_id is distinct from v_photo.guest_id then
    raise exception 'Solo puedes imprimir tus propias fotos' using errcode = '42501';
  end if;

  select * into v_eg from public.event_guests
   where event_id = new.event_id and guest_id = new.guest_id
   for update;
  if not found then
    raise exception 'El invitado no está registrado en este evento' using errcode = '42501';
  end if;

  if v_eg.prints_requested + 1 > v_event.max_prints_per_guest then
    raise exception 'Alcanzaste el límite de % impresiones para este evento', v_event.max_prints_per_guest
      using errcode = 'P0001';
  end if;

  -- Un invitado no fija estado, cantidad ni fechas.
  new.status       := 'PENDING';
  new.quantity     := 1;
  new.requested_at := now();
  new.printed_at   := null;
  new.printed_by   := null;
  new.notified_at  := null;
  return new;
end;
$$;
create trigger trg_print_before_insert before insert on public.print_requests
  for each row execute function public.before_print_insert();

create or replace function public.after_print_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid;
  v_name  text;
begin
  if new.guest_id is not null then
    update public.event_guests
       set prints_requested = prints_requested + new.quantity, last_activity = now()
     where event_id = new.event_id and guest_id = new.guest_id;
  end if;

  select admin_id, name into v_admin, v_name from public.events where id = new.event_id;
  if v_admin is not null then
    insert into public.notifications (user_id, title, message, type, link_url)
    values (v_admin, 'Nueva impresión', 'Hay una foto en cola en ' || v_name, 'PRINT', '/dashboard/prints');
  end if;
  return null;
end;
$$;
create trigger trg_print_after_insert after insert on public.print_requests
  for each row execute function public.after_print_insert();

-- Al cancelar se devuelve el cupo; al imprimir se registra quién y cuándo.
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

  if new.status = 'CANCELLED' and old.status <> 'CANCELLED' and old.guest_id is not null then
    update public.event_guests
       set prints_requested = greatest(prints_requested - old.quantity, 0)
     where event_id = old.event_id and guest_id = old.guest_id;
  end if;
  return new;
end;
$$;
create trigger trg_print_before_update before update on public.print_requests
  for each row execute function public.before_print_update();

-- ---------------------------------------------------------------------------
-- Auditoría automática
-- ---------------------------------------------------------------------------
create or replace function public.write_audit_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row    jsonb := to_jsonb(coalesce(new, old));
  v_label  text  := coalesce(v_row ->> 'name', v_row ->> 'full_name', v_row ->> 'email', v_row ->> 'id');
  v_detail text;
begin
  v_detail := case tg_op
    when 'INSERT' then 'Creado: ' || v_label
    when 'DELETE' then 'Eliminado: ' || v_label
    else 'Actualizado: ' || v_label
  end;

  if tg_op = 'UPDATE' and v_row ? 'status' and (to_jsonb(old) ->> 'status') is distinct from (to_jsonb(new) ->> 'status') then
    v_detail := v_detail || ' · estado ' || coalesce(to_jsonb(old) ->> 'status', '∅') || ' → ' || coalesce(to_jsonb(new) ->> 'status', '∅');
  end if;

  insert into public.audit_logs (user_id, user_email, action, entity, details)
  values (
    (select auth.uid()),
    coalesce((select auth.jwt()) ->> 'email', 'sistema'),
    tg_op,
    tg_table_name,
    v_detail
  );
  return null;
end;
$$;

create trigger trg_audit_events    after insert or update or delete on public.events
  for each row execute function public.write_audit_log();
create trigger trg_audit_frames    after insert or update or delete on public.frames
  for each row execute function public.write_audit_log();
create trigger trg_audit_crm_leads after update or delete on public.crm_leads
  for each row execute function public.write_audit_log();
create trigger trg_audit_settings  after update on public.system_settings
  for each row execute function public.write_audit_log();
-- users: no se auditan los cambios de last_login_at.
create trigger trg_audit_users after insert or delete or update of full_name, email, role, status on public.users
  for each row execute function public.write_audit_log();

-- ---------------------------------------------------------------------------
-- GRANTs mínimos. Supabase concede todo por defecto: se revoca y se
-- concede explícitamente lo que cada rol necesita.
-- ---------------------------------------------------------------------------
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- Helpers usados dentro de políticas.
grant execute on function public.is_super_admin(), public.is_admin_or_super(),
  public.is_event_operator(uuid), public.is_event_public(uuid),
  public.is_guest_public(uuid), public.can_see_guest(uuid)
  to anon, authenticated;

-- anon (invitados, galería pública, muro)
grant select (id, name) on public.guests to anon;
grant select, insert on public.photos         to anon;
grant select, insert on public.print_requests to anon;
grant insert         on public.crm_leads      to anon;

-- authenticated (operadores y superadmin; RLS decide filas)
grant select, update                 on public.users           to authenticated;
grant select, insert, update, delete on public.events          to authenticated;
grant select, insert, update, delete on public.frames          to authenticated;
grant select, insert, update, delete on public.event_frames    to authenticated;
grant select                         on public.guests          to authenticated;
grant select                         on public.event_guests    to authenticated;
grant select, insert, update, delete on public.photos          to authenticated;
grant select, insert, update, delete on public.print_requests  to authenticated;
grant select, insert, update, delete on public.crm_leads       to authenticated;
grant select                         on public.audit_logs      to authenticated;
grant select, update, delete         on public.notifications   to authenticated;
grant select, insert, update         on public.system_settings to authenticated;
grant select                         on public.storage_purge_queue to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.users               enable row level security;
alter table public.events              enable row level security;
alter table public.frames              enable row level security;
alter table public.event_frames        enable row level security;
alter table public.guests              enable row level security;
alter table public.event_guests        enable row level security;
alter table public.photos              enable row level security;
alter table public.print_requests      enable row level security;
alter table public.crm_leads           enable row level security;
alter table public.audit_logs          enable row level security;
alter table public.notifications       enable row level security;
alter table public.system_settings     enable row level security;
alter table public.storage_purge_queue enable row level security;

-- users
create policy users_select on public.users for select to authenticated
  using (id = (select auth.uid()) or public.is_super_admin());
create policy users_update on public.users for update to authenticated
  using (id = (select auth.uid()) or public.is_super_admin())
  with check (id = (select auth.uid()) or public.is_super_admin());

-- events
create policy events_select on public.events for select to authenticated
  using (public.is_super_admin() or admin_id = (select auth.uid()));
create policy events_insert on public.events for insert to authenticated
  with check (public.is_super_admin());
create policy events_update on public.events for update to authenticated
  using (public.is_event_operator(id)) with check (public.is_event_operator(id));
create policy events_delete on public.events for delete to authenticated
  using (public.is_super_admin());

-- frames (catálogo global; lo administra el superadmin)
create policy frames_select on public.frames for select to authenticated
  using (public.is_admin_or_super());
create policy frames_write on public.frames for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

-- event_frames
create policy event_frames_select on public.event_frames for select to authenticated
  using (public.is_event_operator(event_id));
create policy event_frames_write on public.event_frames for all to authenticated
  using (public.is_event_operator(event_id)) with check (public.is_event_operator(event_id));

-- guests: anon solo ve id+name (grant por columna) de invitados de eventos públicos
create policy guests_select_public on public.guests for select to anon
  using (public.is_guest_public(id));
create policy guests_select_staff on public.guests for select to authenticated
  using (public.can_see_guest(id) or public.is_guest_public(id));

-- event_guests: solo staff
create policy event_guests_select on public.event_guests for select to authenticated
  using (public.is_event_operator(event_id));

-- photos
create policy photos_select_public on public.photos for select to anon, authenticated
  using (public.is_event_public(event_id) or public.is_event_operator(event_id));
create policy photos_insert on public.photos for insert to anon, authenticated
  with check (public.is_event_public(event_id) or public.is_event_operator(event_id));
create policy photos_update on public.photos for update to authenticated
  using (public.is_event_operator(event_id)) with check (public.is_event_operator(event_id));
create policy photos_delete on public.photos for delete to authenticated
  using (public.is_event_operator(event_id));

-- print_requests
create policy prints_select on public.print_requests for select to anon, authenticated
  using (public.is_event_public(event_id) or public.is_event_operator(event_id));
create policy prints_insert on public.print_requests for insert to anon, authenticated
  with check (public.is_event_public(event_id) or public.is_event_operator(event_id));
create policy prints_update on public.print_requests for update to authenticated
  using (public.is_event_operator(event_id)) with check (public.is_event_operator(event_id));
create policy prints_delete on public.print_requests for delete to authenticated
  using (public.is_super_admin());

-- crm_leads: cualquiera crea un lead NEW; solo el superadmin los gestiona
create policy leads_insert on public.crm_leads for insert to anon, authenticated
  with check (status = 'NEW');
create policy leads_admin on public.crm_leads for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

-- audit_logs: solo lectura superadmin (las filas las escriben triggers)
create policy audit_select on public.audit_logs for select to authenticated
  using (public.is_super_admin());

-- notifications: cada usuario las suyas
create policy notif_select on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy notif_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy notif_delete on public.notifications for delete to authenticated
  using (user_id = (select auth.uid()));

-- system_settings
create policy settings_select on public.system_settings for select to authenticated
  using (public.is_admin_or_super());
create policy settings_write on public.system_settings for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

-- storage_purge_queue
create policy purge_queue_select on public.storage_purge_queue for select to authenticated
  using (public.is_super_admin());
