-- gocam360 · 005 · Correcciones del linter
-- get_dashboard_metrics lee pg_database_size() y pg_stat_activity (volátiles).
alter function public.get_dashboard_metrics() volatile;
