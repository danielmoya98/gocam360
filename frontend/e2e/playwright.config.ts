import { defineConfig, devices } from '@playwright/test';
import { env } from './lib/env';

// Las pruebas van en orden (cada módulo usa lo que dejó el anterior: evento,
// fotos, pedidos), con un solo navegador a la vez.
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  use: {
    baseURL: env.baseUrl,
    locale: 'es-BO',
    timezoneId: 'America/La_Paz',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chrome',
      use: { ...devices['Desktop Chrome'], ...(env.channel === 'bundled' ? {} : { channel: env.channel }) },
    },
  ],
});
