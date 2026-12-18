// Utilidades compartidas por los scripts de infra (sin dependencias).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const supabaseDir = join(repoRoot, 'infra', 'supabase');

/** Lee infra/supabase/.env como objeto (sin interpolar). */
export function readEnv() {
  const text = readFileSync(join(supabaseDir, '.env'), 'utf8');
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return env;
}

/** Ejecuta SQL dentro del contenedor de Postgres (por stdin: los secretos no quedan en la línea de comandos). */
export function psql(sql, { quiet = false } = {}) {
  const res = spawnSync(
    'docker',
    ['exec', '-i', 'supabase-db', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-At'],
    { input: sql, encoding: 'utf8' },
  );
  if (res.status !== 0) throw new Error(res.stderr || res.stdout || 'psql falló');
  if (!quiet && res.stdout.trim()) console.log(res.stdout.trim());
  return res.stdout;
}

/** Comillas simples de SQL. */
export const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;

export function run(cmd, args, opts = {}) {
  // Un solo string con shell: npx es un .cmd en Windows y Node ya no acepta args sueltos con shell.
  const line = [cmd, ...args].join(' ');
  const res = spawnSync(line, { stdio: 'inherit', shell: true, ...opts });
  if (res.status !== 0) throw new Error(`${cmd} ${args[0] ?? ''} terminó con código ${res.status}`);
}
