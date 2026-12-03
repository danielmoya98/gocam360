-- Nueva paleta "noche de evento": el violeta eléctrico #6C5CFF pasa a ser el color de marca por defecto.
-- Solo cambia las instalaciones que nunca personalizaron el color (siguen con el valor por defecto anterior).
alter table public.system_settings
  alter column brand_primary_color set default '#6C5CFF';

update public.system_settings
   set brand_primary_color = '#6C5CFF'
 where id = 'global_config'
   and upper(brand_primary_color) = '#7C3AED';
