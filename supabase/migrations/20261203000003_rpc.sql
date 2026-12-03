-- =============================================================================
-- gocam360 · 003 · Funciones RPC
-- Todas SECURITY DEFINER con search_path vacío y validación de rol explícita.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Instalación inicial
-- ---------------------------------------------------------------------------
create or replace function public.is_platform_installed()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.users where role = 'SUPER_ADMIN');
$$;

-- Crea un usuario confirmado en auth.users + auth.identities + public.users.
-- Interna: no se expone a anon/authenticated.
create or replace function public._create_auth_user(
  p_email text, p_password text, p_full_name text, p_role public.user_role
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id    uuid := gen_random_uuid();
  v_email text := lower(trim(p_email));
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Email inválido' using errcode = '22023';
  end if;
  if coalesce(char_length(p_password), 0) < 8 then
    raise exception 'La contraseña debe tener al menos 8 caracteres' using errcode = '22023';
  end if;
  if coalesce(trim(p_full_name), '') = '' then
    raise exception 'El nombre es obligatorio' using errcode = '22023';
  end if;
  if exists (select 1 from auth.users where email = v_email) then
    raise exception 'Ya existe un usuario con ese email' using errcode = '23505';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
    -- El rol NO va en user_metadata (lo puede editar el propio usuario).
    jsonb_build_object('full_name', trim(p_full_name)),
    now(), now(), '', '', '', ''
  );

  insert into auth.identities (
    id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(), v_id, v_id::text,
    jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
    'email', now(), now(), now()
  );

  insert into public.users (id, full_name, email, role, status)
  values (v_id, trim(p_full_name), v_email, p_role, true);

  return v_id;
end;
$$;

-- Primer SUPER_ADMIN. Solo funciona mientras no exista ninguno.
create or replace function public.setup_first_admin(
  p_email text, p_password text, p_full_name text, p_company_name text default null
)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  -- Serializa llamadas concurrentes al setup.
  perform pg_advisory_xact_lock(hashtext('gocam360_setup_first_admin'));

  if exists (select 1 from public.users where role = 'SUPER_ADMIN') then
    raise exception 'La plataforma ya fue instalada' using errcode = '42501';
  end if;

  v_id := public._create_auth_user(p_email, p_password, p_full_name, 'SUPER_ADMIN');
  return json_build_object('id', v_id, 'email', lower(trim(p_email)), 'role', 'SUPER_ADMIN');
end;
$$;

-- ---------------------------------------------------------------------------
-- Gestión de usuarios (solo SUPER_ADMIN)
-- ---------------------------------------------------------------------------
create or replace function public.create_operator_user(
  p_email text, p_password text, p_full_name text, p_role text default 'ADMIN'
)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.is_super_admin() then
    raise exception 'Solo un SUPER_ADMIN puede crear usuarios' using errcode = '42501';
  end if;
  v_id := public._create_auth_user(p_email, p_password, p_full_name, coalesce(p_role, 'ADMIN')::public.user_role);
  return (select row_to_json(u) from public.users u where u.id = v_id);
end;
$$;

create or replace function public.admin_update_user(
  p_user_id uuid,
  p_full_name text default null,
  p_role text default null,
  p_status boolean default null,
  p_password text default null
)
returns json
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Solo un SUPER_ADMIN puede editar usuarios' using errcode = '42501';
  end if;

  -- Evita que el sistema se quede sin superadmin activo.
  if p_user_id = (select auth.uid()) and (p_status is false or p_role = 'ADMIN') then
    raise exception 'No puedes desactivarte ni quitarte el rol de SUPER_ADMIN' using errcode = '42501';
  end if;

  if p_password is not null then
    if char_length(p_password) < 8 then
      raise exception 'La contraseña debe tener al menos 8 caracteres' using errcode = '22023';
    end if;
    update auth.users
       set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
           updated_at = now()
     where id = p_user_id;
  end if;

  update public.users set
    full_name = coalesce(nullif(trim(p_full_name), ''), full_name),
    role      = coalesce(p_role::public.user_role, role),
    status    = coalesce(p_status, status)
  where id = p_user_id;

  if not found then
    raise exception 'Usuario no encontrado' using errcode = 'P0002';
  end if;

  -- Usuario desactivado: se cierran sus sesiones.
  if p_status is false then
    delete from auth.sessions where user_id = p_user_id;
  end if;

  return (select row_to_json(u) from public.users u where u.id = p_user_id);
end;
$$;

create or replace function public.admin_delete_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Solo un SUPER_ADMIN puede eliminar usuarios' using errcode = '42501';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'No puedes eliminar tu propia cuenta' using errcode = '42501';
  end if;
  -- public.users cae en cascada; los eventos quedan con admin_id = null.
  delete from auth.users where id = p_user_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Acceso público (invitados, galería, muro). Sustituyen las consultas
-- directas a events: anon nunca lee la tabla, solo lo que devuelven estas
-- funciones, y la búsqueda es por coincidencia exacta (sin comodines).
-- ---------------------------------------------------------------------------
create or replace function public._find_event_by_code(p_code text)
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select e.id from public.events e
  where e.access_code = upper(trim(p_code))
     or e.qr_token::text = lower(trim(p_code))
  limit 1;
$$;

create or replace function public._event_frames_json(p_event_id uuid)
returns json
language sql stable security definer
set search_path = ''
as $$
  select coalesce(json_agg(json_build_object(
           'display_order', ef.display_order,
           'frame', json_build_object(
             'id', f.id, 'name', f.name, 'preview_image', f.preview_image,
             'overlay_image', f.overlay_image, 'orientation', f.orientation, 'active', f.active)
         ) order by ef.display_order), '[]'::json)
  from public.event_frames ef
  join public.frames f on f.id = ef.frame_id
  where ef.event_id = p_event_id and f.active;
$$;

-- Datos del evento para la página del invitado (solo eventos ACTIVE).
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
    'status', v_e.status,
    'event_frames', public._event_frames_json(v_e.id)
  );
end;
$$;

-- Registro del invitado en el evento.
create or replace function public.join_event(p_event_code text, p_guest_name text, p_guest_phone text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_id uuid := public._find_event_by_code(p_event_code);
  v_phone    text := regexp_replace(coalesce(p_guest_phone, ''), '[^0-9+]', '', 'g');
  v_name     text := left(trim(coalesce(p_guest_name, '')), 120);
  v_guest_id uuid;
  v_eg       public.event_guests%rowtype;
begin
  if v_event_id is null or not exists (select 1 from public.events where id = v_event_id and status = 'ACTIVE') then
    raise exception 'Evento no encontrado o inactivo' using errcode = 'P0002';
  end if;
  if v_name = '' then
    raise exception 'El nombre es obligatorio' using errcode = '22023';
  end if;
  if char_length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then
    raise exception 'Número de WhatsApp inválido' using errcode = '22023';
  end if;

  insert into public.guests (phone, name) values (v_phone, v_name)
  on conflict (phone) do update set name = excluded.name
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

-- Galería pública (anfitrión / invitados): por gallery_token o código de acceso.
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
               'guest', json_build_object('name', g.name))
             order by p.uploaded_at desc)
      from public.photos p left join public.guests g on g.id = p.guest_id
      where p.event_id = v_e.id), '[]'::json)
  );
end;
$$;

-- Muro en vivo: por id de evento, código de acceso o qr_token.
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
               json_build_object('name', g.name) as guest
        from public.photos p left join public.guests g on g.id = p.guest_id
        where p.event_id = v_e.id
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
   where p.id = p_photo_id and public.is_event_public(p.event_id)
  returning likes_count into v_likes;
  if v_likes is null then
    raise exception 'Foto no encontrada' using errcode = 'P0002';
  end if;
  return v_likes;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reportes y métricas
-- ---------------------------------------------------------------------------
create or replace function public.get_event_report(p_event_id uuid)
returns json
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_e       public.events%rowtype;
  v_photos  int;
  v_prints  int;
  v_guests  int;
  v_likes   int;
begin
  if not public.is_event_operator(p_event_id) then
    raise exception 'Sin acceso a este evento' using errcode = '42501';
  end if;
  select * into v_e from public.events where id = p_event_id;
  if not found then
    raise exception 'Evento no encontrado' using errcode = 'P0002';
  end if;

  select count(*), coalesce(sum(likes_count), 0) into v_photos, v_likes from public.photos where event_id = p_event_id;
  select coalesce(sum(quantity), 0) into v_prints from public.print_requests where event_id = p_event_id and status <> 'CANCELLED';
  select count(*) into v_guests from public.event_guests where event_id = p_event_id;

  return json_build_object(
    'eventId', v_e.id, 'eventName', v_e.name, 'hostName', v_e.host_name,
    'hostPhone', coalesce(v_e.host_phone, ''), 'eventDate', v_e.event_date, 'status', v_e.status,
    'accessCode', v_e.access_code, 'galleryToken', v_e.gallery_token,
    'totalPhotos', v_photos, 'totalPrints', v_prints, 'totalGuests', v_guests, 'totalLikes', v_likes,
    'avgPhotosPerGuest', case when v_guests > 0 then round(v_photos::numeric / v_guests, 1) else 0 end,
    'printRatePct', case when v_photos > 0 then round(v_prints::numeric * 100 / v_photos, 1) else 0 end,
    'topFrame', (
      select json_build_object('name', f.name, 'orientation', f.orientation,
                               'preview_url', f.preview_image, 'usage_count', count(*))
      from public.photos p join public.frames f on f.id = p.frame_id
      where p.event_id = p_event_id
      group by f.id order by count(*) desc limit 1),
    'hourlyActivity', coalesce((
      select json_agg(json_build_object('hour_label', h.hour_label, 'count', h.cnt) order by h.hr)
      from (
        select date_trunc('hour', uploaded_at) as hr,
               to_char(date_trunc('hour', uploaded_at), 'HH24:00') as hour_label,
               count(*) as cnt
        from public.photos where event_id = p_event_id
        group by 1, 2) h), '[]'::json)
  );
end;
$$;

create or replace function public.get_dashboard_metrics()
returns json
language plpgsql stable security definer
set search_path = ''
as $$
declare
  c_db_limit_mb  constant numeric := 500;   -- Supabase Free
  c_cld_limit_gb constant numeric := 25;    -- Cloudinary Free (aprox. 25 créditos)
  c_mau_limit    constant int     := 50000;
  v_db_mb   numeric;
  v_cld_gb  numeric;
  v_photos  int;
  v_prints  int;
begin
  if not public.is_super_admin() then
    raise exception 'Solo SUPER_ADMIN' using errcode = '42501';
  end if;

  v_db_mb  := round(pg_database_size(current_database()) / 1024.0 / 1024.0, 1);
  v_cld_gb := round(coalesce((select sum(file_size) from public.photos), 0) / 1024.0 / 1024.0 / 1024.0, 3);
  select count(*) into v_photos from public.photos;
  select count(*) into v_prints from public.print_requests where status <> 'CANCELLED';

  return json_build_object(
    'cards', json_build_object(
      'admins', (select json_build_object('total', count(*), 'active', count(*) filter (where status),
                                          'inactive', count(*) filter (where not status)) from public.users),
      'events', (select json_build_object('total', count(*), 'active', count(*) filter (where status = 'ACTIVE'),
                                          'finished', count(*) filter (where status in ('FINISHED', 'EXPIRED'))) from public.events),
      'photos', json_build_object('total', v_photos,
                                  'today', (select count(*) from public.photos where uploaded_at >= current_date)),
      'prints', json_build_object('total', v_prints,
                                  'week', (select count(*) from public.print_requests
                                           where status <> 'CANCELLED' and requested_at >= now() - interval '7 days')),
      'storage', json_build_object('usedGB', v_cld_gb, 'limitGB', c_cld_limit_gb,
                                   'storageUsedPercent', round(v_cld_gb * 100 / c_cld_limit_gb, 1))
    ),
    'infrastructureHealth', json_build_object(
      'dbSizeMB', v_db_mb, 'dbLimitMB', c_db_limit_mb, 'dbUsedPercent', round(v_db_mb * 100 / c_db_limit_mb, 1),
      'activeConnections', (select count(*) from pg_stat_activity where datname = current_database()),
      'maxConnections', current_setting('max_connections')::int,
      'totalGuests', (select count(*) from public.guests), 'mauLimit', c_mau_limit,
      'cloudinaryUsedGB', v_cld_gb, 'cloudinaryLimitGB', c_cld_limit_gb,
      'cloudinaryPercent', round(v_cld_gb * 100 / c_cld_limit_gb, 1),
      'printConversionRate', case when v_photos > 0 then round(v_prints::numeric * 100 / v_photos, 1) else 0 end,
      'totalLeads', (select count(*) from public.crm_leads),
      'newLeads', (select count(*) from public.crm_leads where status = 'NEW'),
      'expiringEvents', (select count(*) from public.events
                         where status in ('ACTIVE', 'FINISHED')
                           and event_date + gallery_retention_days between current_date and current_date + 3)
    ),
    'charts', json_build_object(
      'activityTrends', (
        select json_agg(json_build_object(
                 'date', to_char(d, 'YYYY-MM-DD'), 'dayLabel', to_char(d, 'Dy'),
                 'photos', (select count(*) from public.photos where uploaded_at::date = d),
                 'prints', (select count(*) from public.print_requests where requested_at::date = d and status <> 'CANCELLED'))
               order by d)
        from generate_series(current_date - 6, current_date, interval '1 day') as g(d0),
             lateral (select g.d0::date as d) dd),
      'eventsDistribution', (select json_build_object('active', count(*) filter (where status = 'ACTIVE'),
                                                      'finished', count(*) filter (where status in ('FINISHED', 'EXPIRED')),
                                                      'total', count(*)) from public.events)
    ),
    'recentActivity', coalesce((
      select json_agg(a order by a.ts desc) from (
        (select 'EVENT_CREATED' as type, 'Evento creado: ' || name as description, created_at as ts,
                created_at as timestamp, location, status::text as status
           from public.events order by created_at desc limit 5)
        union all
        (select 'PHOTO_UPLOADED', 'Nueva foto en ' || e.name, p.uploaded_at, p.uploaded_at, e.location, null
           from public.photos p join public.events e on e.id = p.event_id order by p.uploaded_at desc limit 5)
        union all
        (select 'PRINT_REQUESTED', 'Impresión solicitada en ' || e.name, r.requested_at, r.requested_at, e.location, r.status::text
           from public.print_requests r join public.events e on e.id = r.event_id order by r.requested_at desc limit 5)
      ) a), '[]'::json)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Purga de eventos vencidos
-- Marca EXPIRED, encola los assets de Cloudinary y borra las filas de fotos.
-- El borrado físico en Cloudinary lo hace una Edge Function que lee
-- storage_purge_queue (requiere el API secret, que no debe vivir en SQL).
-- ---------------------------------------------------------------------------
create or replace function public._purge_expired_events()
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_events int;
  v_photos int;
begin
  with expired as (
    update public.events
       set status = 'EXPIRED'
     where status in ('ACTIVE', 'FINISHED')
       and event_date + gallery_retention_days < current_date
    returning id
  ), queued as (
    insert into public.storage_purge_queue (event_id, asset_url)
    select distinct p.event_id, u.url
    from public.photos p
    join expired x on x.id = p.event_id
    cross join lateral (values (p.storage_path), (p.thumbnail_path), (p.original_path)) as u(url)
    where u.url is not null
    returning 1
  )
  select (select count(*) from expired), (select count(*) from queued) into v_events, v_photos;

  delete from public.photos p
   using public.events e
   where e.id = p.event_id and e.status = 'EXPIRED';
  get diagnostics v_photos = row_count;

  return json_build_object('expiredEventsCount', v_events, 'deletedPhotosCount', v_photos, 'executedAt', now());
end;
$$;

create or replace function public.purge_expired_storage()
returns json
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Solo SUPER_ADMIN' using errcode = '42501';
  end if;
  return public._purge_expired_events();
end;
$$;

-- ---------------------------------------------------------------------------
-- Permisos de ejecución
-- ---------------------------------------------------------------------------
grant execute on function
  public.is_platform_installed(),
  public.setup_first_admin(text, text, text, text),
  public.get_public_event(text),
  public.join_event(text, text, text),
  public.get_public_gallery(text),
  public.get_live_wall(text),
  public.like_photo(uuid)
to anon, authenticated;

grant execute on function
  public.create_operator_user(text, text, text, text),
  public.admin_update_user(uuid, text, text, boolean, text),
  public.admin_delete_user(uuid),
  public.get_event_report(uuid),
  public.get_dashboard_metrics(),
  public.purge_expired_storage()
to authenticated;
