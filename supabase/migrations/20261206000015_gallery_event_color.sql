-- Galería pública: devuelve también el color del evento (para teñir la portada del álbum).
-- Igual que en 20261203000008 más 'primary_color'. create or replace conserva los GRANT.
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
      'access_code', v_e.access_code, 'gallery_token', v_e.gallery_token,
      'video_effect', v_e.video_effect, 'primary_color', v_e.primary_color),
    'photos', coalesce((
      select json_agg(json_build_object(
               'id', p.id, 'storage_path', p.storage_path, 'thumbnail_path', p.thumbnail_path,
               'uploaded_at', p.uploaded_at, 'likes_count', p.likes_count,
               'width', p.width, 'height', p.height,
               'media_type', p.media_type, 'duration_seconds', p.duration_seconds,
               'guest', json_build_object('name', coalesce(p.guest_name, 'Invitado')))
             order by p.uploaded_at desc)
      from public.photos p
      where p.event_id = v_e.id and p.status = 'APPROVED'), '[]'::json)
  );
end;
$$;
