-- =============================================================================
-- gocam360 · 009 · Marca blanca (un solo negocio)
--   Nombre, eslogan, logo, color y datos de contacto que ven invitados,
--   anfitriones y el equipo. Se editan en Configuración (SUPER_ADMIN) y se
--   leen sin sesión con get_public_branding() (solo estos campos).
-- =============================================================================

alter table public.system_settings
  add column if not exists brand_name             text not null default 'gocam360'
    check (char_length(brand_name) between 1 and 40),
  add column if not exists brand_tagline          text not null default 'Experiencias 360° e impresión instantánea'
    check (char_length(brand_tagline) <= 80),
  add column if not exists brand_logo_url         text
    check (brand_logo_url is null or brand_logo_url ~ '^https://'),
  add column if not exists brand_primary_color    text not null default '#7C3AED'
    check (brand_primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  add column if not exists brand_support_whatsapp text
    check (brand_support_whatsapp is null or brand_support_whatsapp ~ '^\+?[0-9 ]{6,20}$'),
  add column if not exists brand_website          text
    check (brand_website is null or brand_website ~ '^https?://'),
  add column if not exists brand_instagram        text
    check (brand_instagram is null or brand_instagram ~ '^@?[A-Za-z0-9._]{1,30}$'),
  add column if not exists brand_footer_text      text
    check (brand_footer_text is null or char_length(brand_footer_text) <= 120);

create or replace function public.get_public_branding()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select json_build_object(
    'name', s.brand_name,
    'tagline', s.brand_tagline,
    'logo_url', s.brand_logo_url,
    'primary_color', s.brand_primary_color,
    'support_whatsapp', s.brand_support_whatsapp,
    'website', s.brand_website,
    'instagram', s.brand_instagram,
    'footer_text', s.brand_footer_text)
  from public.system_settings s
  where s.id = 'global_config';
$$;

revoke all on function public.get_public_branding() from public;
grant execute on function public.get_public_branding() to anon, authenticated;
