-- =============================================================================
-- gocam360 · 004 · Realtime, Storage (avatars) y tareas programadas
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Realtime: postgres_changes respeta RLS de cada suscriptor.
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table
  public.photos, public.print_requests, public.events, public.notifications;

-- ---------------------------------------------------------------------------
-- Storage: bucket público de avatares; cada usuario escribe solo en su carpeta
-- (<user_id>/archivo.ext), tal como hace AuthService.uploadAvatar().
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy avatars_public_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'avatars');
create policy avatars_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy avatars_owner_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy avatars_owner_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------
-- pg_cron: purga nocturna a las 04:00 (America/La_Paz = 08:00 UTC)
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron;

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
end;
$$;

select cron.schedule('gocam360-nightly-purge', '0 8 * * *', $$select public._cron_nightly_purge();$$);
