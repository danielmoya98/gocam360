// Deja la base LOCAL vacía para pruebas manuales, con un solo usuario dueño.
//
//   node infra/scripts/reset-local.mjs --yes [--email dueno@gocam360.test] [--password <clave>]
//
// Qué hace:
//   1. Copia de seguridad previa con pg_dump en infra/backups/db/manual/antes-de-limpiar-<fecha>.dump
//      (volver atrás: docker exec -i supabase-db pg_restore -U postgres -d postgres --clean --if-exists < archivo).
//   2. Vacía eventos, marcos, invitados, fotos, impresiones, leads, auditoría, notificaciones,
//      cola de purga, agentes de impresión y métricas (TRUNCATE: no dispara triggers ni purgas).
//   3. Borra TODOS los usuarios de Auth (staff e invitados anónimos).
//   4. Borra los archivos del bucket `media` (menos `branding/`: el logo de marca blanca sigue).
//   5. Crea un único SUPER_ADMIN con setup_first_admin.
// Conserva: system_settings (marca blanca, WhatsApp) y server_settings (secciones del inicio).
// La clave queda en frontend/e2e/.state/manual-admin.json (carpeta ignorada por git), no en pantalla.
//
// Solo para el stack local de Docker: se niega si SUPABASE_PUBLIC_URL no es localhost.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lit, psql, readEnv, repoRoot } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const email = (opt('email') ?? 'dueno@gocam360.test').trim().toLowerCase();
const password = opt('password') ?? `Prueba-${randomBytes(6).toString('base64url')}`;
const fullName = opt('nombre') ?? 'Dueño de prueba';

const env = readEnv();
const api = (env.SUPABASE_PUBLIC_URL || 'http://localhost:8000').replace(/\/$/, '');
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(api)) {
  console.error(`SUPABASE_PUBLIC_URL es ${api}: este script solo limpia el stack local.`);
  process.exit(1);
}
if (!args.includes('--yes')) {
  console.log('Esto BORRA todos los datos de la base local (eventos, fotos, usuarios, archivos) y deja un solo dueño.');
  console.log('Antes guarda una copia con pg_dump. Para continuar: node infra/scripts/reset-local.mjs --yes');
  process.exit(0);
}
if (password.length < 8) {
  console.error('La clave debe tener al menos 8 caracteres.');
  process.exit(1);
}

// 1. Copia previa
const dir = join(repoRoot, 'infra', 'backups', 'db', 'manual');
mkdirSync(dir, { recursive: true });
const dumpFile = join(dir, `antes-de-limpiar-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
console.log('1/5 Copia previa…');
const dump = spawnSync('docker', ['exec', 'supabase-db', 'pg_dump', '-U', 'postgres', '-d', 'postgres', '-Fc'], {
  maxBuffer: 1024 * 1024 * 1024,
});
if (dump.status !== 0) throw new Error(String(dump.stderr || 'pg_dump falló'));
writeFileSync(dumpFile, dump.stdout);
console.log(`    ${dumpFile}`);

// 2 y 3. Datos y usuarios
console.log('2/5 Vaciando tablas…');
psql(`
truncate table
  public.print_requests, public.photos, public.event_guests, public.guests,
  public.event_frames, public.frames, public.print_agents, public.events,
  public.crm_leads, public.notifications, public.storage_purge_queue,
  public.system_metrics, public.audit_logs, public.users
  restart identity cascade;
`);
console.log('3/5 Borrando usuarios de Auth…');
psql('delete from auth.users;');

// 4. Archivos del bucket media (por la API de Storage, así se borran también del disco)
console.log('4/5 Borrando archivos subidos…');
const names = psql(
  "select name from storage.objects where bucket_id = 'media' and name not like 'branding/%' order by name;",
  { quiet: true },
)
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean);
for (let i = 0; i < names.length; i += 100) {
  const res = await fetch(`${api}/storage/v1/object/media`, {
    method: 'DELETE',
    headers: {
      apikey: env.SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ prefixes: names.slice(i, i + 100) }),
  });
  if (!res.ok) throw new Error(`Storage respondió HTTP ${res.status}: ${await res.text()}`);
}
console.log(`    ${names.length} archivos`);

// 5. Dueño
console.log('5/5 Creando el dueño…');
psql(`select public.setup_first_admin(${lit(email)}, ${lit(password)}, ${lit(fullName)});`, { quiet: true });

const credFile = join(repoRoot, 'frontend', 'e2e', '.state', 'manual-admin.json');
mkdirSync(join(credFile, '..'), { recursive: true });
writeFileSync(credFile, JSON.stringify({ email, password, role: 'SUPER_ADMIN', createdAt: new Date().toISOString() }, null, 2) + '\n');

console.log('\nListo. Base local vacía con un solo dueño.');
console.log(`  Correo: ${email}`);
console.log(`  Clave:  en ${credFile}`);
console.log('  Entra en http://localhost:4200/login');

// fetch deja sockets keep-alive abiertos: salir explícitamente.
process.exit(0);
