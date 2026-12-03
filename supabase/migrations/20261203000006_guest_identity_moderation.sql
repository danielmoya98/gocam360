-- =============================================================================
-- gocam360 · 006 · Identidad del invitado + moderación del muro
--
-- 1. Identidad: el invitado inicia sesión anónima (supabase.auth.signInAnonymously)
--    y join_event vincula guests.auth_uid = auth.uid(). Los triggers ya NO
--    confían en el guest_id que manda el cliente: lo resuelven desde auth.uid().
-- 2. Moderación: events.moderation_enabled; las fotos de invitados entran como
--    PENDING_REVIEW y solo las APPROVED se ven en muro y galería.
-- 3. photos.guest_name desnormalizado: anon ya no necesita leer guests.
-- 4. photos.public_id de Cloudinary (para componer la versión de impresión).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Columnas nuevas
-- ---------------------------------------------------------------------------
alter table public.guests
  add column auth_uid uuid unique references auth.users (id) on delete set null;

alter table public.events
  add column moderation_enabled boolean not null default false;

create type public.photo_status as enum ('PENDING_REVIEW', 'APPROVED', 'REJECTED');

alter table public.photos
  add column status       public.photo_status not null default 'APPROVED',
  add column guest_name   text,
  add column public_id    text,
  add column moderated_by uuid references public.users (id) on delete set null,
  add column moderated_at timestamptz;

update public.photos p set guest_name = g.name from public.guests g where g.id = p.guest_id;

create index idx_photos_event_status on public.photos (event_id, status, uploaded_at desc);

-- ---------------------------------------------------------------------------
-- Invitado de la sesión actual
-- ---------------------------------------------------------------------------
create or replace function public.current_guest_id()
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select g.id from public.guests g where g.auth_uid = (select auth.uid());
$$;
grant execute on function public.current_guest_id() to anon, authenticated;

-- ¿Puede la sesión actual subir fotos a este evento? (la usa la Edge Function
-- que firma las subidas a Cloudinary)
create or replace function public.can_upload_to_event(p_event_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_event_operator(p_event_id) or exists (
    select 1
    from public.event_guests eg
    join public.guests g on g.id = eg.guest_id
    join public.events e on e.id = eg.event_id
    where eg.event_id = p_event_id
      and g.auth_uid = (select auth.uid())
      and e.status = 'ACTIVE'
  );
$$;
grant execute on function public.can_upload_to_event(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- join_event: requiere sesión (anónima o no) y vincula el invitado a ella
-- ---------------------------------------------------------------------------
create or replace function public.join_event(p_event_code text, p_guest_name text, p_guest_phone text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_event_id uuid := public._find_event_by_code(p_event_code);
  v_phone    text := regexp_replace(coalesce(p_guest_phone, ''), '[^0-9+]', '', 'g');
  v_name     text := left(trim(coalesce(p_guest_name, '')), 120);
  v_guest_id uuid;
  v_eg       public.event_guests%rowtype;
begin
  if v_uid is null then
    raise exception 'Sesión de invitado requerida' using errcode = '42501';
  end if;
  if v_event_id is null or not exists (select 1 from public.events where id = v_event_id and status = 'ACTIVE') then
    raise exception 'Evento no encontrado o inactivo' using errcode = 'P0002';
  end if;
  if v_name = '' then
    raise exception 'El nombre es obligatorio' using errcode = '22023';
  end if;
  if char_length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then
    raise exception 'Número de WhatsApp inválido' using errcode = '22023';
  end if;

  -- Esta sesión deja de representar a otro invitado (otro número en el mismo celular).
  update public.guests set auth_uid = null where auth_uid = v_uid and phone <> v_phone;

  -- El último dispositivo que se registra con el número queda vinculado.
  -- Los cupos son por invitado, así que no se multiplican cambiando de dispositivo.
  insert into public.guests (phone, name, auth_uid) values (v_phone, v_name, v_uid)
  on conflict (phone) do update set name = excluded.name, auth_uid = excluded.auth_uid
  returning id into v_guest_id;

  insert into public.event_guests (event_id, guest_id) values (v_event_id, v_guest_id)
  on conflict (event_id, guest_id) do update set last_activity = now()
  returning * into v_eg;

  return json_build_object(
    'guestId', v_guest_id,
    'eventId', v_event_id,
    'photosUploaded', v_eg.photos_uploaded,
    'printsRequested', v_eg.prints_requested
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Trigger de fotos: invitado desde auth.uid(), estado de moderación, guest_name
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

  new.likes_count  := 0;
  new.uploaded_at  := now();
  new.moderated_by := null;
  new.moderated_at := null;

  -- Operadores y superadmin cargan fotos sin cupo y ya aprobadas.
  if public.is_event_operator(new.event_id) then
    new.status := 'APPROVED';
    new.guest_name := coalesce(new.guest_name, (select name from public.guests where id = new.guest_id));
    return new;
  end if;

  if v_event.status <> 'ACTIVE' then
    raise exception 'El evento no está activo' using errcode = 'P0001';
  end if;

  -- El invitado es el de la sesión, no el que diga el cliente.
  new.guest_id := public.current_guest_id();
  if new.guest_id is null then
    raise exception 'Regístrate en el evento antes de subir fotos' using errcode = '42501';
  end if;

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

  new.guest_name := (select name from public.guests where id = new.guest_id);
  new.status := case when v_event.moderation_enabled then 'PENDING_REVIEW' else 'APPROVED' end::public.photo_status;
  return new;
end;
$$;

-- Moderación: registra quién y cuándo; un invitado no puede cambiar el estado.
create or replace function public.before_photo_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.event_id := old.event_id;
  new.guest_id := old.guest_id;
  if new.status is distinct from old.status then
    new.moderated_by := (select auth.uid());
    new.moderated_at := now();
  end if;
  return new;
end;
$$;
create trigger trg_photos_before_update before update on public.photos
  for each row execute function public.before_photo_update();

-- ---------------------------------------------------------------------------
-- Trigger de impresiones: el invitado se resuelve desde la sesión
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

  new.guest_id := public.current_guest_id();
  if new.guest_id is null or new.guest_id is distinct from v_photo.guest_id then
    raise exception 'Solo puedes imprimir tus propias fotos' using errcode = '42501';
  end if;
  if v_photo.status = 'REJECTED' then
    raise exception 'Esta foto fue rechazada por el operador' using errcode = 'P0001';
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

  new.status       := 'PENDING';
  new.quantity     := 1;
  new.requested_at := now();
  new.printed_at   := null;
  new.printed_by   := null;
  new.notified_at  := null;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Permisos: el rol anon ya no escribe ni lee datos de invitados.
-- Los invitados escriben como 'authenticated' (sesión anónima).
-- ---------------------------------------------------------------------------
revoke insert on public.photos         from anon;
revoke all    on public.print_requests from anon;
revoke all    on public.guests         from anon;

drop policy if exists guests_select_public on public.guests;
drop policy if exists guests_select_staff  on public.guests;
create policy guests_select on public.guests for select to authenticated
  using (public.can_see_guest(id) or auth_uid = (select auth.uid()));

drop policy if exists photos_select_public on public.photos;
drop policy if exists photos_insert        on public.photos;
create policy photos_select on public.photos for select to anon, authenticated
  using (
    (status = 'APPROVED' and public.is_event_public(event_id))
    or public.is_event_operator(event_id)
    or guest_id = public.current_guest_id()
  );
create policy photos_insert on public.photos for insert to authenticated
  with check (public.is_event_public(event_id) or public.is_event_operator(event_id));

drop policy if exists prints_select on public.print_requests;
drop policy if exists prints_insert on public.print_requests;
create policy prints_select on public.print_requests for select to authenticated
  using (public.is_event_operator(event_id) or guest_id = public.current_guest_id());
create policy prints_insert on public.print_requests for insert to authenticated
  with check (public.is_event_public(event_id) or public.is_event_operator(event_id));

-- ---------------------------------------------------------------------------
-- RPCs públicas: solo fotos APPROVED, nombre desde photos.guest_name
-- ---------------------------------------------------------------------------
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
    'status', v_e.status,
    'event_frames', public._event_frames_json(v_e.id)
  );
end;
$$;

create or replace function public.get_public_gallery(p_token text)
returns json
language plpgsql stable security definer
set search_path = ''
as $$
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
      'access_code', v_e.access_code, 'gallery_token', v_e.gallery_token),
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
$$;

create or replace function public.get_live_wall(p_code text)
returns json
language plpgsql stable security definer
set search_path = ''
as $$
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
$$;

create or replace function public.like_photo(p_photo_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_likes int;
begin
  update public.photos p set likes_count = likes_count + 1
   where p.id = p_photo_id and p.status = 'APPROVED' and public.is_event_public(p.event_id)
  returning likes_count into v_likes;
  if v_likes is null then
    raise exception 'Foto no encontrada' using errcode = 'P0002';
  end if;
  return v_likes;
end;
$$;

-- ---------------------------------------------------------------------------
-- Limpieza: usuarios anónimos de más de 30 días (guests.auth_uid queda null)
-- ---------------------------------------------------------------------------
create or replace function public._cleanup_anonymous_users()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from auth.users
   where is_anonymous
     and created_at < now() - interval '30 days';
$$;

select cron.schedule('gocam360-anon-cleanup', '30 8 * * *', $$select public._cleanup_anonymous_users();$$);
