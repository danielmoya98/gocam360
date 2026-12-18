// Acceso directo a la base para preparar datos y comprobar resultados.
// Usa la clave service_role: solo contra un stack de pruebas.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { env, statePath } from './env';

export const admin: SupabaseClient = createClient(env.supabaseUrl, env.serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export interface Staff {
  id: string;
  email: string;
  password: string;
  fullName: string;
  role: 'SUPER_ADMIN' | 'ADMIN';
}

export interface RunState {
  runId: string;
  superAdmin: Staff;
  operator: Staff;
  /** Datos que van dejando las pruebas para las siguientes (archivo en .state/). */
  [key: string]: unknown;
}

/** Prefijo de todo lo que crean las pruebas: así el teardown lo encuentra. */
export const E2E_PREFIX = 'E2E';

export function newPassword(): string {
  return `E2e-${randomBytes(12).toString('base64url')}`;
}

export async function createStaff(role: Staff['role'], runId: string, label: string): Promise<Staff> {
  const email = `e2e-${label}-${runId}@gocam360.test`.toLowerCase();
  const password = newPassword();
  const fullName = `${E2E_PREFIX} ${label} ${runId}`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error || !data.user) throw new Error(`No se pudo crear ${email}: ${error?.message}`);
  const { error: e2 } = await admin.from('users').insert({ id: data.user.id, email, full_name: fullName, role, status: true });
  if (e2) throw new Error(`No se pudo crear el perfil de ${email}: ${e2.message}`);
  return { id: data.user.id, email, password, fullName, role };
}

/** Cliente con la sesión de un usuario (para comprobar RLS y RPCs como él). */
export async function clientAs(user: Pick<Staff, 'email' | 'password'>): Promise<SupabaseClient> {
  const c = createClient(env.supabaseUrl, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: user.email, password: user.password });
  if (error) throw new Error(`Login de ${user.email} falló: ${error.message}`);
  return c;
}

export function anonClient(): SupabaseClient {
  return createClient(env.supabaseUrl, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

const runFile = statePath('run.json');

export function saveRun(state: RunState): void {
  mkdirSync(dirname(runFile), { recursive: true });
  writeFileSync(runFile, JSON.stringify(state, null, 2), { mode: 0o600 });
}

export function loadRun(): RunState {
  if (!existsSync(runFile)) throw new Error('Falta .state/run.json: corre la suite completa (global-setup).');
  return JSON.parse(readFileSync(runFile, 'utf8')) as RunState;
}

/** Guarda un dato para pruebas posteriores del mismo run. */
export function remember(key: string, value: unknown): void {
  const s = loadRun();
  s[key] = value;
  saveRun(s);
}

export function recall<T>(key: string): T {
  const v = loadRun()[key];
  if (v === undefined) throw new Error(`Falta "${key}" en el run: ¿falló una prueba anterior?`);
  return v as T;
}

/** Repite `fn` hasta que devuelva algo "truthy" o se acabe el tiempo. */
export async function eventually<T>(fn: () => Promise<T | null | undefined | false>, what: string, timeoutMs = 30_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < until) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Tiempo agotado esperando: ${what}${last ? ` (último error: ${String(last)})` : ''}`);
}

export async function one<T = Record<string, any>>(table: string, match: Record<string, unknown>): Promise<T | null> {
  const { data, error } = await admin.from(table).select('*').match(match).maybeSingle();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data as T | null;
}

export const shortId = () => randomUUID().slice(0, 6);

/** Ancho y alto de un JPEG (lee el marcador SOF, sin dependencias). */
export function jpegSize(buf: Uint8Array): { width: number; height: number } {
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error('JPEG inválido');
    const marker = buf[i + 1];
    const len = (buf[i + 2] << 8) | buf[i + 3];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: (buf[i + 5] << 8) | buf[i + 6], width: (buf[i + 7] << 8) | buf[i + 8] };
    }
    i += 2 + len;
  }
  throw new Error('JPEG sin marcador SOF');
}

/** Lee el texto de un QR que muestra la página (lo dibuja en un canvas y lo decodifica). */
export async function readQr(page: import('@playwright/test').Page, img: import('@playwright/test').Locator): Promise<string> {
  const { default: jsQR } = await import('jsqr');
  await expect_(img);
  const src = await img.getAttribute('src');
  if (!src) throw new Error('El QR no tiene imagen');
  const pixels = await page.evaluate(async (url) => {
    const im = new Image();
    im.src = url;
    await im.decode();
    const c = document.createElement('canvas');
    c.width = 600;
    c.height = 600;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 600, 600);
    ctx.drawImage(im, 0, 0, 600, 600);
    return Array.from(ctx.getImageData(0, 0, 600, 600).data);
  }, src);
  const code = jsQR(Uint8ClampedArray.from(pixels), 600, 600);
  if (!code) throw new Error('No se pudo leer el QR');
  return code.data;
}

async function expect_(img: import('@playwright/test').Locator) {
  await img.waitFor({ state: 'visible' });
}
