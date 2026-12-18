-- Quita los respaldos propios: en producción los hace Hostinger.
--  * server_settings queda solo con las secciones visibles del inicio.
--  * get_server_health() ya no informa respaldos.
--  * El aviso de disco casi lleno lo da ahora el servicio infra/monitor.

-- Solo auditaba la configuración de respaldos (y su WHEN depende de esas columnas).
drop trigger if exists trg_audit_server_settings on public.server_settings;

create or replace function public._server_settings_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce((select auth.uid()), new.updated_by);
  return new;
end;
$$;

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
    )
  );
end;
$$;

alter table public.server_settings
  drop column if exists backup_enabled,
  drop column if exists backup_time,
  drop column if exists backup_keep_daily,
  drop column if exists backup_keep_weekly,
  drop column if exists backup_keep_monthly,
  drop column if exists backup_offsite_enabled,
  drop column if exists backup_offsite_remote,
  drop column if exists backup_include_files,
  drop column if exists backup_requested_at,
  drop column if exists backup_status;
