// Antes de la suite: crea un SUPER_ADMIN y un operador de prueba (contraseñas
// al azar, solo en .state/), entra con cada uno por el formulario de login y
// guarda la sesión para las pruebas.
import { chromium, type FullConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { createStaff, saveRun, shortId } from './lib/backend';
import { env, statePath } from './lib/env';
import { SKIP_TOUR, loginUI } from './lib/ui';

export default async function globalSetup(_config: FullConfig): Promise<void> {
  const health = await fetch(`${env.supabaseUrl}/auth/v1/health`, { headers: { apikey: env.anonKey } }).catch(() => null);
  if (!health?.ok) throw new Error(`El stack no responde en ${env.supabaseUrl}. Levántalo: cd infra/supabase; docker compose up -d`);
  const app = await fetch(env.baseUrl).catch(() => null);
  if (!app?.ok) throw new Error(`El frontend no responde en ${env.baseUrl}. Levántalo: npm --prefix frontend start -- -c selfhost --port 4201`);

  const runId = shortId();
  const superAdmin = await createStaff('SUPER_ADMIN', runId, 'dueno');
  const operator = await createStaff('ADMIN', runId, 'operador');
  saveRun({ runId, superAdmin, operator, startedAt: new Date().toISOString() });

  mkdirSync(statePath(''), { recursive: true });
  const browser = await chromium.launch(env.channel === 'bundled' ? {} : { channel: env.channel });
  try {
    for (const [user, file] of [
      [superAdmin, 'super.json'],
      [operator, 'operator.json'],
    ] as const) {
      const ctx = await browser.newContext({ baseURL: env.baseUrl });
      await ctx.addInitScript(SKIP_TOUR);
      const page = await ctx.newPage();
      await loginUI(page, user.email, user.password);
      await ctx.storageState({ path: statePath(file) });
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}
