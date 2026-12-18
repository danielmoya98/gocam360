-- =============================================================================
-- gocam360 · Smoke test de seguridad y flujos
-- Ejecuta todo dentro de un bloque DO que termina con RAISE EXCEPTION:
-- la transacción se revierte y NO deja datos en la base.
--   npx supabase db query --remote -f supabase/tests/smoke_test.sql
-- El resultado aparece en el mensaje de error "SMOKE RESULT".
-- =============================================================================
do $$
declare
  v_log   text := '';
  v_super uuid;
  v_op    uuid;
  v_op2   uuid;
  v_event uuid;
  v_frame uuid;
  v_guest uuid;
  v_photo uuid;
  v_print uuid;
  v_json  json;
  v_n     int;
  v_ok    boolean;

  v_anon1 uuid;
  v_anon2 uuid;
  v_guest2 uuid;
  v_photo2 uuid;
  v_txt   text;
begin
  -- ---------- datos base (como postgres) ----------
  v_super := public._create_auth_user('smoke-super@example.test', 'Sm0keTest!pass', 'Smoke Super', 'SUPER_ADMIN');
  v_op    := public._create_auth_user('smoke-op@example.test',    'Sm0keTest!pass', 'Smoke Op',    'ADMIN');
  v_op2   := public._create_auth_user('smoke-op2@example.test',   'Sm0keTest!pass', 'Smoke Op2',   'ADMIN');

  insert into public.events (admin_id, name, host_name, event_date, access_code, status, max_photos_per_guest, max_prints_per_guest)
  values (v_op, 'Smoke Boda', 'Host', current_date, 'SMOKE1', 'ACTIVE', 2, 1) returning id into v_event;
  insert into public.events (admin_id, name, host_name, event_date, access_code, status)
  values (v_op, 'Smoke Draft', 'Host', current_date, 'DRAFT1', 'DRAFT');
  insert into public.frames (name, preview_image, overlay_image, orientation)
  values ('Marco smoke', 'https://x.test/p.png', 'https://x.test/o.png', 'PORTRAIT') returning id into v_frame;
  insert into public.event_frames (event_id, frame_id, display_order) values (v_event, v_frame, 1);

  -- ---------- visitante sin sesión (rol anon) ----------
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;

  v_json := public.get_public_event('smoke1');
  v_log := v_log || format(E'\n[OK?] get_public_event minúsculas → %s, marcos=%s', v_json->>'name', json_array_length(v_json->'event_frames'));

  begin
    perform public.get_public_event('%');
    v_log := v_log || E'\n[FALLA] comodín % encontró evento';
  exception when others then v_log := v_log || E'\n[OK] comodín % rechazado: ' || sqlerrm; end;

  begin
    perform public.join_event('SMOKE1', 'Sin Sesion', '+591 70000009');
    v_log := v_log || E'\n[FALLA] join sin sesión permitido';
  exception when others then v_log := v_log || E'\n[OK] join sin sesión rechazado: ' || sqlerrm; end;

  begin
    insert into public.photos (event_id, storage_path) values (v_event, 'https://res.cloudinary.com/x/0.jpg');
    v_log := v_log || E'\n[FALLA] anon sin sesión subió foto';
  exception when others then v_log := v_log || E'\n[OK] anon sin sesión no sube fotos'; end;

  begin
    perform name from public.guests limit 1;
    v_log := v_log || E'\n[FALLA] anon leyó guests';
  exception when others then v_log := v_log || E'\n[OK] anon no lee guests'; end;

  begin
    perform 1 from public.events limit 1;
    v_log := v_log || E'\n[FALLA] anon leyó events';
  exception when others then v_log := v_log || E'\n[OK] anon no lee events'; end;
  reset role;

  -- ---------- invitado 1 con sesión anónima ----------
  insert into auth.users (instance_id, id, aud, role, is_anonymous, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', true, now(), now())
  returning id into v_anon1;
  insert into auth.users (instance_id, id, aud, role, is_anonymous, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', true, now(), now())
  returning id into v_anon2;

  perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',v_anon1,'is_anonymous',true)::text, true);
  set local role authenticated;

  begin
    perform public.join_event('DRAFT1', 'Ana', '+591 70000001');
    v_log := v_log || E'\n[FALLA] join en evento DRAFT permitido';
  exception when others then v_log := v_log || E'\n[OK] join en DRAFT rechazado: ' || sqlerrm; end;

  v_json  := public.join_event('SMOKE1', 'Ana', '+591 70000001');
  v_guest := (v_json->>'guestId')::uuid;
  v_log := v_log || format(E'\n[OK] join_event con sesión anónima → guestId=%s', left(v_guest::text, 8));

  -- El cliente manda un guest_id falso: el trigger lo reemplaza por el de la sesión.
  insert into public.photos (event_id, guest_id, frame_id, storage_path, likes_count)
  values (v_event, gen_random_uuid(), v_frame, 'https://res.cloudinary.com/x/1.jpg', 999)
  returning id, likes_count, guest_id = v_guest, guest_name into v_photo, v_n, v_ok, v_txt;
  v_log := v_log || format(E'\n[%s] foto: guest_id tomado de la sesión=%s, likes=%s, guest_name=%s',
    case when v_ok and v_n = 0 and v_txt = 'Ana' then 'OK' else 'FALLA' end, v_ok, v_n, v_txt);

  begin
    insert into public.photos (event_id, storage_path) values (v_event, 'data:image/png;base64,AAA');
    v_log := v_log || E'\n[FALLA] base64 aceptado';
  exception when others then v_log := v_log || E'\n[OK] base64 rechazado'; end;

  insert into public.photos (event_id, storage_path) values (v_event, 'https://res.cloudinary.com/x/3.jpg');
  begin
    insert into public.photos (event_id, storage_path) values (v_event, 'https://res.cloudinary.com/x/4.jpg');
    v_log := v_log || E'\n[FALLA] cupo de fotos (2) superado';
  exception when others then v_log := v_log || E'\n[OK] cupo de fotos: ' || sqlerrm; end;

  insert into public.print_requests (photo_id, status, quantity)
  values (v_photo, 'PRINTED', 5) returning id, quantity into v_print, v_n;
  select status::text = 'PENDING' into v_ok from public.print_requests where id = v_print;
  v_log := v_log || format(E'\n[%s] impresión creada como PENDING x%s (pidió PRINTED x5)', case when v_ok and v_n = 1 then 'OK' else 'FALLA' end, v_n);

  begin
    insert into public.print_requests (photo_id) values (v_photo);
    v_log := v_log || E'\n[FALLA] cupo de impresiones (1) superado';
  exception when others then v_log := v_log || E'\n[OK] cupo de impresiones: ' || sqlerrm; end;

  select count(*) into v_n from public.guests;
  v_log := v_log || format(E'\n[%s] invitado ve %s fila(s) de guests (solo la suya)', case when v_n = 1 then 'OK' else 'FALLA' end, v_n);
  select count(*) into v_n from public.events;
  v_log := v_log || format(E'\n[%s] invitado ve %s eventos por REST (esperado 0)', case when v_n = 0 then 'OK' else 'FALLA' end, v_n);
  reset role;

  -- ---------- moderación activada; invitado 2 ----------
  update public.events set moderation_enabled = true where id = v_event;

  perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',v_anon2,'is_anonymous',true)::text, true);
  set local role authenticated;
  v_json   := public.join_event('SMOKE1', 'Beto', '+591 70000002');
  v_guest2 := (v_json->>'guestId')::uuid;

  begin
    insert into public.print_requests (photo_id) values (v_photo);
    v_log := v_log || E'\n[FALLA] invitado 2 imprimió foto ajena';
  exception when others then v_log := v_log || E'\n[OK] suplantación bloqueada: ' || sqlerrm; end;

  insert into public.photos (event_id, storage_path) values (v_event, 'https://res.cloudinary.com/x/5.jpg')
  returning id, status::text into v_photo2, v_txt;
  v_log := v_log || format(E'\n[%s] con moderación la foto entra como %s', case when v_txt = 'PENDING_REVIEW' then 'OK' else 'FALLA' end, v_txt);

  select count(*) into v_n from public.photos where id = v_photo2;
  v_log := v_log || format(E'\n[%s] el autor ve su foto pendiente (%s)', case when v_n = 1 then 'OK' else 'FALLA' end, v_n);
  reset role;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  v_json := public.get_public_gallery('smoke1');
  v_log := v_log || format(E'\n[%s] galería oculta la pendiente → %s fotos (esperado 2)', case when json_array_length(v_json->'photos') = 2 then 'OK' else 'FALLA' end, json_array_length(v_json->'photos'));
  select count(*) into v_n from public.photos where id = v_photo2;
  v_log := v_log || format(E'\n[%s] anon no ve la pendiente por REST/Realtime (%s)', case when v_n = 0 then 'OK' else 'FALLA' end, v_n);
  reset role;

  -- Operador aprueba
  perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',v_op)::text, true);
  set local role authenticated;
  update public.photos set status = 'APPROVED' where id = v_photo2;
  select moderated_by = v_op and moderated_at is not null into v_ok from public.photos where id = v_photo2;
  v_log := v_log || format(E'\n[%s] aprobación registra moderated_by/at', case when v_ok then 'OK' else 'FALLA' end);
  reset role;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  v_n := public.like_photo(v_photo);
  v_log := v_log || format(E'\n[%s] like_photo → %s', case when v_n = 1 then 'OK' else 'FALLA' end, v_n);
  v_json := public.get_public_gallery('smoke1');
  v_log := v_log || format(E'\n[%s] galería tras aprobar → %s fotos', case when json_array_length(v_json->'photos') = 3 then 'OK' else 'FALLA' end, json_array_length(v_json->'photos'));
  v_json := public.get_live_wall(v_event::text);
  v_log := v_log || format(E'\n[OK?] muro → %s fotos, guest=%s', json_array_length(v_json->'photos'), v_json->'photos'->0->'guest'->>'name');
  reset role;

  -- ---------- operador asignado ----------
  perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',v_op,'email','smoke-op@example.test')::text, true);
  set local role authenticated;

  select count(*) into v_n from public.events;
  v_log := v_log || format(E'\n[%s] operador ve %s eventos (esperado 2)', case when v_n = 2 then 'OK' else 'FALLA' end, v_n);

  select count(*) into v_n from public.guests where phone is not null;
  v_log := v_log || format(E'\n[%s] operador ve teléfono de sus invitados (%s)', case when v_n = 2 then 'OK' else 'FALLA' end, v_n);

  update public.print_requests set status = 'PRINTED' where id = v_print;
  select printed_by = v_op and printed_at is not null into v_ok from public.print_requests where id = v_print;
  v_log := v_log || format(E'\n[%s] PRINTED registra printed_by/printed_at', case when v_ok then 'OK' else 'FALLA' end);

  select count(*) into v_n from public.notifications;
  v_log := v_log || format(E'\n[%s] notificaciones del operador: %s', case when v_n >= 1 then 'OK' else 'FALLA' end, v_n);

  v_json := public.get_event_report(v_event);
  v_log := v_log || format(E'\n[OK?] reporte: fotos=%s prints=%s guests=%s topFrame=%s',
    v_json->>'totalPhotos', v_json->>'totalPrints', v_json->>'totalGuests', v_json->'topFrame'->>'name');

  begin
    update public.events set admin_id = v_op2 where id = v_event;
    v_log := v_log || E'\n[FALLA] operador reasignó evento';
  exception when others then v_log := v_log || E'\n[OK] operador no reasigna: ' || sqlerrm; end;

  begin
    update public.users set role = 'SUPER_ADMIN' where id = v_op;
    v_log := v_log || E'\n[FALLA] operador se auto-promovió';
  exception when others then v_log := v_log || E'\n[OK] auto-promoción bloqueada'; end;

  begin
    insert into public.events (name, event_date, access_code) values ('x', current_date, 'HACK01');
    v_log := v_log || E'\n[FALLA] operador creó evento';
  exception when others then v_log := v_log || E'\n[OK] operador no crea eventos'; end;

  begin
    perform public.create_operator_user('h@x.test', 'Sm0keTest!pass', 'h', 'SUPER_ADMIN');
    v_log := v_log || E'\n[FALLA] operador creó usuario';
  exception when others then v_log := v_log || E'\n[OK] operador no crea usuarios'; end;

  select count(*) into v_n from public.audit_logs;
  v_log := v_log || format(E'\n[%s] operador ve %s audit_logs (esperado 0)', case when v_n = 0 then 'OK' else 'FALLA' end, v_n);
  reset role;

  -- ---------- otro operador ----------
  perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',v_op2)::text, true);
  set local role authenticated;
  select count(*) into v_n from public.events;
  v_log := v_log || format(E'\n[%s] operador ajeno ve %s eventos (esperado 0)', case when v_n = 0 then 'OK' else 'FALLA' end, v_n);
  select count(*) into v_n from public.print_requests;
  v_log := v_log || format(E'\n[%s] operador ajeno ve %s impresiones — visibles por evento público', case when v_n >= 0 then 'INFO' else 'FALLA' end, v_n);
  reset role;

  -- ---------- superadmin ----------
  perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',v_super)::text, true);
  set local role authenticated;
  -- Solo los eventos del smoke test: la base puede tener otros datos (p. ej. entorno local).
  select count(*) into v_n from public.events where access_code in ('SMOKE1', 'DRAFT1');
  v_log := v_log || format(E'\n[%s] superadmin ve %s eventos', case when v_n = 2 then 'OK' else 'FALLA' end, v_n);
  v_json := public.get_dashboard_metrics();
  v_log := v_log || format(E'\n[OK?] dashboard: eventos=%s fotos=%s dbMB=%s',
    v_json->'cards'->'events'->>'total', v_json->'cards'->'photos'->>'total', v_json->'infrastructureHealth'->>'dbSizeMB');
  select count(*) into v_n from public.audit_logs;
  v_log := v_log || format(E'\n[%s] audit_logs: %s', case when v_n > 0 then 'OK' else 'FALLA' end, v_n);
  begin
    perform public.admin_update_user(v_super, null, 'ADMIN', null, null);
    v_log := v_log || E'\n[FALLA] superadmin se quitó su propio rol';
  exception when others then v_log := v_log || E'\n[OK] no puede auto-degradarse'; end;
  v_json := public.purge_expired_storage();
  v_log := v_log || E'\n[OK?] purga: ' || v_json::text;
  reset role;

  -- ---------- operación (007): agente de impresión, aviso y cola de purga ----------
  update public.print_requests set status = 'PENDING', agent_id = null where id = v_print;
  update public.print_requests set status = 'PRINTING', agent_id = 'smoke-agente' where id = v_print;
  select agent_id into v_txt from public.print_requests where id = v_print;
  v_log := v_log || format(E'\n[%s] el agente reclama el trabajo (agent_id=%s)', case when v_txt = 'smoke-agente' then 'OK' else 'FALLA' end, v_txt);

  update public.print_requests set status = 'PRINTED' where id = v_print;
  select notify_status into v_txt from public.print_requests where id = v_print;
  v_log := v_log || format(E'\n[%s] PRINTED dispara el aviso WhatsApp (notify_status=%s)', case when v_txt in ('QUEUED', 'MANUAL') then 'OK' else 'FALLA' end, v_txt);

  update public.print_requests set status = 'PRINTING' where id = v_print;
  select agent_id into v_txt from public.print_requests where id = v_print;
  v_log := v_log || format(E'\n[%s] reimprimir libera el trabajo (agent_id=%s)', case when v_txt is null then 'OK' else 'FALLA' end, coalesce(v_txt, 'null'));

  delete from public.photos where id = v_photo;
  select count(*) into v_n from public.storage_purge_queue where event_id = v_event and processed_at is null;
  v_log := v_log || format(E'\n[%s] borrar una foto la encola para Cloudinary (%s en cola)', case when v_n >= 1 then 'OK' else 'FALLA' end, v_n);

  delete from public.events where id = v_event;
  select count(*) into v_n from public.storage_purge_queue where event_id = v_event and asset_url like 'cloudinary-folder:%';
  v_log := v_log || format(E'\n[%s] borrar el evento encola su carpeta (%s)', case when v_n = 1 then 'OK' else 'FALLA' end, v_n);

  -- ---------- 022: tiras de fotos en la nube ----------
  insert into public.events (admin_id, name, host_name, event_date, access_code, status, strips_enabled)
  values (v_op, 'Smoke Tiras', 'Host', current_date, 'SMOKE2', 'ACTIVE', true) returning id into v_event;
  insert into public.frames (name, preview_image, overlay_image, orientation, layout, slots)
  values ('Tira smoke', 'https://x.test/p.png', 'https://x.test/o.png', 'PORTRAIT', 'STRIP',
          '[{"x":0.1,"y":0.05,"w":0.8,"h":0.3},{"x":0.1,"y":0.4,"w":0.8,"h":0.3}]') returning id into v_frame;
  insert into public.event_frames (event_id, frame_id, display_order) values (v_event, v_frame, 1);
  v_txt := 'https://res.cloudinary.com/x/image/upload/v1/gocam360/events/' || v_event || '/photos/tira1.jpg';
  insert into public.photos (event_id, frame_id, storage_path, strip_parts)
  values (v_event, v_frame, v_txt, array[v_txt]) returning id into v_photo;
  select storage_path = v_txt and width = 620 and height = 1844 into v_ok from public.photos where id = v_photo;
  v_log := v_log || format(E'\n[%s] la tira armada en el celular se guarda tal cual', case when v_ok then 'OK' else 'FALLA' end);
  v_json := public.get_live_wall('SMOKE2');
  v_log := v_log || format(E'\n[%s] el muro sabe que es una tira', case when (v_json->'photos'->0->>'is_strip')::boolean then 'OK' else 'FALLA' end);
  begin
    insert into public.photos (event_id, frame_id, storage_path, strip_parts)
    values (v_event, v_frame, 'https://otro.test/a.jpg', array['https://otro.test/a.jpg']);
    v_log := v_log || E'\n[FALLA] tira de otra carpeta permitida';
  exception when others then v_log := v_log || E'\n[OK] tira de otra carpeta rechazada'; end;
  delete from public.photos where id = v_photo;
  select count(*) into v_n from public.storage_purge_queue where event_id = v_event and asset_url = v_txt;
  v_log := v_log || format(E'\n[%s] borrar la tira encola su archivo', case when v_n = 1 then 'OK' else 'FALLA' end);

  -- ---------- 009: marca blanca ----------
  set local role anon;
  v_json := public.get_public_branding();
  v_log := v_log || format(E'\n[%s] invitado lee la marca pública (%s)', case when v_json->>'name' is not null then 'OK' else 'FALLA' end, v_json->>'name');
  begin
    perform 1 from public.system_settings;
    v_log := v_log || E'\n[FALLA] anon lee system_settings';
  exception when others then v_log := v_log || E'\n[OK] anon no lee system_settings'; end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('role','authenticated','sub',v_op)::text, true);
  set local role authenticated;
  begin
    update public.system_settings set brand_name = 'Hackeado' where id = 'global_config';
    get diagnostics v_n = row_count;
    v_log := v_log || format(E'\n[%s] operador no cambia la marca (%s filas)', case when v_n = 0 then 'OK' else 'FALLA' end, v_n);
  exception when others then v_log := v_log || E'\n[OK] operador no cambia la marca'; end;
  reset role;

  -- Resumen corto (la API trunca mensajes largos): conteos + líneas que no son [OK].
  raise exception E'SMOKE RESULT: ok=% fallas=%\n%',
    (select count(*) from regexp_split_to_table(v_log, E'\n') l where l like '[OK]%'),
    (select count(*) from regexp_split_to_table(v_log, E'\n') l where l like '[FALLA]%'),
    (select coalesce(string_agg(l, E'\n'), '') from regexp_split_to_table(v_log, E'\n') l
      where l <> '' and l not like '[OK]%');
end;
$$;
