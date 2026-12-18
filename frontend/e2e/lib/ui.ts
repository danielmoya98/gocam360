// Pruebas con sesión: `superPage` (SUPER_ADMIN) y `operatorPage` (ADMIN) ya
// entran logueados (estado guardado por global-setup). `guestPage` es un
// celular sin sesión.
import { test as base, expect, devices, type Browser, type BrowserContextOptions, type Page, type TestInfo } from '@playwright/test';
import { env, statePath } from './env';

/** El tour de bienvenida tapa la pantalla: se marca como visto. */
export const SKIP_TOUR = () => {
  localStorage.setItem('gocam360_tour_completed_SUPERADMIN', 'true');
  localStorage.setItem('gocam360_tour_completed_ADMIN', 'true');
};

export async function pageWith(browser: Browser, state?: string, extra: BrowserContextOptions = {}): Promise<Page> {
  const ctx = await browser.newContext({
    ...(state ? { storageState: statePath(state) } : {}),
    baseURL: env.baseUrl,
    locale: 'es-BO',
    timezoneId: 'America/La_Paz',
    ...extra,
  });
  await ctx.addInitScript(SKIP_TOUR);
  return ctx.newPage();
}

/** Errores de consola y respuestas HTTP fallidas: se adjuntan si la prueba falla. */
function watch(page: Page, log: string[]): void {
  const ctx = page.context();
  ctx.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(`[console.${m.type()}] ${m.text()}`);
  });
  ctx.on('weberror', (e) => log.push(`[pageerror] ${e.error().message}`));
  ctx.on('response', (r) => {
    if (r.status() >= 400) log.push(`[http ${r.status()}] ${r.request().method()} ${r.url()}`);
  });
}

async function withPage(page: Page, use: (p: Page) => Promise<void>, testInfo: TestInfo): Promise<void> {
  const log: string[] = [];
  watch(page, log);
  await use(page);
  if (testInfo.status !== testInfo.expectedStatus && log.length) {
    await testInfo.attach('navegador.log', { body: log.join('\n'), contentType: 'text/plain' });
    console.log(`--- navegador (${testInfo.title}) ---\n${log.slice(-30).join('\n')}`);
  }
  await page.context().close();
}

export const test = base.extend<{ superPage: Page; operatorPage: Page; guestPage: Page }>({
  superPage: async ({ browser }, use, testInfo) => withPage(await pageWith(browser, 'super.json'), use, testInfo),
  operatorPage: async ({ browser }, use, testInfo) => withPage(await pageWith(browser, 'operator.json'), use, testInfo),
  guestPage: async ({ browser }, use, testInfo) => {
    const { defaultBrowserType: _ignored, ...phone } = devices['Pixel 7'];
    await withPage(await pageWith(browser, undefined, phone), use, testInfo);
  },
});

export { expect };

/** Login real por el formulario (lo usa global-setup y la prueba de login). */
export async function loginUI(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByPlaceholder('usuario@gocam360.io').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
  await page.waitForURL('**/dashboard**', { timeout: 30_000 });
}

/** Espera un toast con ese texto (éxito o error). */
export async function expectToast(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.locator('app-toast-container').getByText(text).first()).toBeVisible({ timeout: 20_000 });
}
