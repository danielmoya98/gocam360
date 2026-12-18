// Configuración de las pruebas e2e. Por defecto apuntan al stack autoalojado
// de la PC (infra/) y leen las claves de infra/supabase/.env; cada valor se
// puede pisar con una variable E2E_*.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
export const e2eDir = fileURLToPath(new URL('../', import.meta.url));

function readDotenv(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

const infra = readDotenv(`${repoRoot}infra/supabase/.env`);

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Falta ${name}: define la variable o levanta el stack (infra/supabase/.env).`);
  return value;
}

export const env = {
  /** Frontend: `ng serve -c selfhost --port 4201` (ver README.md). */
  baseUrl: process.env['E2E_BASE_URL'] ?? 'http://localhost:4201',
  supabaseUrl: (process.env['E2E_SUPABASE_URL'] ?? infra['SUPABASE_PUBLIC_URL'] ?? 'http://localhost:8000').replace(/\/$/, ''),
  anonKey: required('E2E_ANON_KEY / ANON_KEY', process.env['E2E_ANON_KEY'] ?? infra['ANON_KEY']),
  serviceRoleKey: required('E2E_SERVICE_ROLE_KEY / SERVICE_ROLE_KEY', process.env['E2E_SERVICE_ROLE_KEY'] ?? infra['SERVICE_ROLE_KEY']),
  /** Chrome instalado en la máquina ('chrome'); 'bundled' usa el Chromium de Playwright. */
  channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome',
  /** Carpeta de docker compose (para pruebas que tocan servicios: WhatsApp, purga). */
  composeDir: `${repoRoot}infra/supabase`,
  /** E2E_DOCKER=0 salta las pruebas que reinician servicios con docker compose. */
  docker: process.env['E2E_DOCKER'] !== '0',
};

export const statePath = (name: string) => `${e2eDir}.state/${name}`;
export const fixture = (name: string) => `${e2eDir}fixtures/${name}`;
