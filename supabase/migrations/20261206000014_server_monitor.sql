-- Monitor del servidor y respaldos configurables desde el panel (solo SUPER_ADMIN).
--  * system_metrics: una lectura por minuto del servicio infra/monitor (CPU, RAM,
--    disco del VPS y estado de cada contenedor). Se guardan 7 días.
--  * server_settings: secciones visibles del dashboard y programación de los
--    respaldos; el servicio infra/backup la lee y escribe backup_status.
--  * get_server_health(): todo lo que muestra la sección "Servidor".

-- ---------------------------------------------------------------------------
-- Métricas
-- ---------------------------------------------------------------------------
create table public.system_metrics (
  id         bigint generated always as identity primary key,
  taken_at   timestamptz not null default now(),
  host       jsonb not null,
  containers jsonb not null default '[]'::jsonb
);
create index idx_system_metrics_taken on public.system_metrics (taken_at desc);

alter table public.system_metrics enable row level security;
revoke all on public.system_metrics from anon, authenticated;
grant select, insert, delete on public.system_metrics to service_role;
-- Sin políticas para authenticated: se lee solo con get_server_health().

-- ---------------------------------------------------------------------------
-- Ajustes del servidor (fila única)
-- ---------------------------------------------------------------------------
create table public.server_settings (
  id                     text primary key default 'server' check (id = 'server'),
  dashboard_sections     text[] not null
    default array['kpis', 'server', 'storage', 'charts', 'operations', 'recent']
    check (dashboard_sections <@ array['kpis', 'server', 'storage', 'charts', 'operations', 'recent']),
  backup_enabled         boolean not null default true,
  backup_time            time not null default '03:30',
  backup_keep_daily      int not null default 7 check (backup_keep_daily between 1 and 60),
  backup_keep_weekly     int not null default 4 check (backup_keep_weekly between 0 and 52),
  backup_keep_monthly    int not null default 3 check (backup_keep_monthly between 0 and 36),
  backup_offsite_enabled boolean not null default false,
  -- Remoto de rclone ya configurado en el servidor + carpeta, p. ej. "b2cifrado:gocam360".
  -- Las credenciales viven en rclone.conf (en el servidor), nunca en la base.
  backup_offsite_remote  text check (
    backup_offsite_remote is null
    or (length(backup_offsite_remote) <= 200 and backup_offsite_remote ~ '^[A-Za-z0-9_-]+:[A-Za-z0-9_./-]*$')
  ),
  backup_include_files   boolean not null default false,
  backup_requested_at    timestamptz,
  -- Lo escribe el servicio de respaldos: último resultado, archivos, remotos disponibles.
  backup_status          jsonb not null default '{}'::jsonb,
  updated_at             timestamptz not null default now(),
  updated_by             uuid
);
insert into public.server_settings default values;

alter table public.server_settings enable row level security;
revoke all on public.server_settings from anon, authenticated;
grant select on public.server_settings to authenticated;
-- backup_status no se puede escribir desde el panel (lo informa el servidor).
grant update (dashboard_sections, backup_enabled, backup_time, backup_keep_daily, backup_keep_weekly,
              backup_keep_monthly, backup_offsite_enabled, backup_offsite_remote, backup_include_files,
              backup_requested_at)
  on public.server_settings to authenticated;
grant select, update on public.server_settings to service_role;

create policy server_settings_select on public.server_settings for select to authenticated
  using (public.is_super_admin());
create policy server_settings_update on public.server_settings for update to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

create or replace function public._server_settings_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce((select auth.uid()), new.updated_by);
  -- No se puede pedir un respaldo "en el futuro" (lo usaría como disparador eterno).
  if new.backup_requested_at is distinct from old.backup_requested_at and new.backup_requested_at > now() + interval '1 minute' then
    new.backup_requested_at := now();
  end if;
  return new;
end;
$$;
create trigger trg_server_settings_touch before update on public.server_settings
  for each row execute function public._server_settings_touch();

-- Cambios de la configuración de respaldos quedan en la bitácora (no los informes del servidor).
create trigger trg_audit_server_settings after update on public.server_settings
  for each row
  when (old.backup_enabled is distinct from new.backup_enabled
     or old.backup_time is distinct from new.backup_time
     or old.backup_keep_daily is distinct from new.backup_keep_daily
     or old.backup_keep_weekly is distinct from new.backup_keep_weekly
     or old.backup_keep_monthly is distinct from new.backup_keep_monthly
     or old.backup_offsite_enabled is distinct from new.backup_offsite_enabled
     or old.backup_offsite_remote is distinct from new.backup_offsite_remote
     or old.backup_include_files is distinct from new.backup_include_files
     or old.backup_requested_at is distinct from new.backup_requested_at)
  execute function public.write_audit_log();

-- ---------------------------------------------------------------------------
-- Salud del servidor (sección "Servidor" del dashboard)
-- ---------------------------------------------------------------------------
create or replace function public.get_server_health()
returns json
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_latest public.system_metrics;
begin
  if not public.is_super_admin() then
    raise exception 'Solo SUPER_ADMIN' using errcode = '42501';
  end if;

  select * into v_latest from public.system_metrics order by taken_at desc limit 1;

  return json_build_object(
    'takenAt', v_latest.taken_at,
    'monitorAgeSeconds', case when v_latest.taken_at is null then null
                              else round(extract(epoch from now() - v_latest.taken_at)) end,
    'host', v_latest.host,
    'containers', coalesce(v_latest.containers, '[]'::jsonb),
    -- Últimas 24 h en tramos de 15 minutos (para los gráficos).
    'history', coalesce((
      select json_agg(json_build_object('at', b, 'cpu', cpu, 'mem', mem, 'disk', disk) order by b)
      from (
        select date_bin('15 minutes', taken_at, timestamptz '2000-01-01') as b,
               round(avg((host ->> 'cpuPercent')::numeric), 1) as cpu,
               round(avg((host ->> 'memUsedPercent')::numeric), 1) as mem,
               round(max((host ->> 'diskUsedPercent')::numeric), 1) as disk
        from public.system_metrics
        where taken_at > now() - interval '24 hours'
        group by 1
      ) h
    ), '[]'::json),
    'database', json_build_object(
      'sizeBytes', pg_database_size(current_database()),
      'connectionsActive', (select count(*) from pg_stat_activity
                            where datname = current_database() and state = 'active'),
      'connectionsIdle', (select count(*) from pg_stat_activity
                          where datname = current_database() and state like 'idle%'),
      'connectionsTotal', (select count(*) from pg_stat_activity where datname = current_database()),
      'connectionsMax', current_setting('max_connections')::int
    ),
    'storage', json_build_object(
      'bytes', coalesce((select sum((metadata ->> 'size')::bigint) from storage.objects where bucket_id = 'media'), 0),
      'files', (select count(*) from storage.objects where bucket_id = 'media'),
      'topEvents', coalesce((
        select json_agg(json_build_object('eventId', t.event_id, 'name', e.name, 'status', e.status,
                                          'bytes', t.bytes, 'files', t.files) order by t.bytes desc)
        from (
          select split_part(name, '/', 2) as event_id,
                 sum((metadata ->> 'size')::bigint) as bytes, count(*) as files
          from storage.objects
          where bucket_id = 'media' and name like 'events/%'
          group by 1 order by 2 desc limit 5
        ) t
        left join public.events e on e.id::text = t.event_id
      ), '[]'::json)
    ),
    'backup', (select json_build_object(
                 'enabled', s.backup_enabled, 'time', to_char(s.backup_time, 'HH24:MI'),
                 'offsite', s.backup_offsite_enabled, 'status', s.backup_status)
               from public.server_settings s)
  );
end;
$$;
grant execute on function public.get_server_health() to authenticated;

-- Las métricas viejas se borran cada noche (04:45 America/La_Paz = 08:45 UTC).
select cron.schedule('gocam360-metrics-prune', '45 8 * * *',
  $$delete from public.system_metrics where taken_at < now() - interval '7 days';$$);
