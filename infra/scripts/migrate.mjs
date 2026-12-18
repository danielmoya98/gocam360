// Aplica supabase/migrations al Supabase autoalojado y carga los secretos de Vault.
//
//   node infra/scripts/migrate.mjs
//
// Es idempotente: `supabase db push` solo aplica migraciones nuevas y los
// secretos de Vault se actualizan si ya existen.
import { lit, psql, readEnv, repoRoot, run } from './lib.mjs';

const env = readEnv();
const port = env.DB_HOST_PORT || '54322';
const tenant = env.POOLER_TENANT_ID;
// Supavisor identifica el proyecto por el sufijo del usuario: postgres.<tenant>.
const dbUrl = `postgresql://postgres.${tenant}:${encodeURIComponent(env.POSTGRES_PASSWORD)}@127.0.0.1:${port}/postgres`;

console.log('1/2 Migraciones…');
run(`npx supabase db push --remote="${dbUrl}" --yes`, [], { cwd: repoRoot });

console.log('2/2 Secretos de Vault (pg_net → Edge Functions)…');
const secrets = {
  // pg_net llama a las funciones dentro de la red de Docker, sin pasar por el gateway.
  gocam360_functions_url: 'http://functions:9000',
  gocam360_internal_secret: env.INTERNAL_FN_SECRET,
};
for (const [name, value] of Object.entries(secrets)) {
  psql(`
    do $$
    declare v_id uuid;
    begin
      select id into v_id from vault.secrets where name = ${lit(name)};
      if v_id is null then
        perform vault.create_secret(${lit(value)}, ${lit(name)});
      else
        perform vault.update_secret(v_id, ${lit(value)});
      end if;
    end $$;`);
}
console.log('Listo.');
