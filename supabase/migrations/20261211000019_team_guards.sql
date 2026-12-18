-- =============================================================================
-- 19 · Equipo e inicio: borrar cuentas sin dejar eventos huérfanos y nunca un
--      inicio vacío.
--
-- 1. admin_delete_user: el borrado sigue siendo definitivo (auth.users +
--    public.users), pero se niega si la cuenta tiene eventos en BORRADOR o
--    ACTIVOS (quedarían sin operador y el agente de impresión perdería la
--    sesión en pleno evento). Lo terminado queda: eventos, fotos, impresiones y
--    bitácora siguen en la base (admin_id / printed_by / moderated_by pasan a
--    null; audit_logs guarda el correo como texto). La bitácora lo
--    registra sola (trg_audit_users). Tampoco se puede borrar al último dueño activo.
-- 2. server_settings.dashboard_sections: al menos una sección visible.
-- =============================================================================

create or replace function public.admin_delete_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user public.users%rowtype;
  v_open int;
begin
  if not public.is_super_admin() then
    raise exception 'Solo un dueño puede eliminar cuentas' using errcode = '42501';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'No puedes eliminar tu propia cuenta' using errcode = '42501';
  end if;

  select * into v_user from public.users where id = p_user_id for update;
  if not found then
    raise exception 'La cuenta no existe' using errcode = 'P0002';
  end if;

  if v_user.role = 'SUPER_ADMIN' and v_user.status and not exists (
    select 1 from public.users
    where role = 'SUPER_ADMIN' and status and id <> p_user_id
  ) then
    raise exception 'Es el único dueño activo: no se puede eliminar' using errcode = '42501';
  end if;

  select count(*) into v_open
  from public.events
  where admin_id = p_user_id and status in ('DRAFT', 'ACTIVE');
  if v_open > 0 then
    raise exception '% tiene % evento(s) pendiente(s) o en curso. Asígnalos a otra persona o desactiva la cuenta.',
      v_user.full_name, v_open using errcode = '23503';
  end if;

  -- public.users cae en cascada; lo histórico queda con la referencia en null.
  delete from auth.users where id = p_user_id;
end;
$$;

revoke all on function public.admin_delete_user(uuid) from public, anon;
grant execute on function public.admin_delete_user(uuid) to authenticated;

update public.server_settings
   set dashboard_sections = array['kpis', 'server', 'storage', 'charts', 'operations', 'recent']
 where coalesce(cardinality(dashboard_sections), 0) = 0;

alter table public.server_settings
  drop constraint if exists dashboard_sections_not_empty,
  add constraint dashboard_sections_not_empty check (cardinality(dashboard_sections) >= 1);
