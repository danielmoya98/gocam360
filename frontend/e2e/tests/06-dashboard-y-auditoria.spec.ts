// Dashboard (dueño y operador), reporte PDF y bitácora de auditoría.
import { readFileSync } from 'node:fs';
import { admin, loadRun } from '../lib/backend';
import { expect, test } from '../lib/ui';
import type { E2EEvent } from './02-eventos.spec';

test('el dueño ve las métricas globales y exporta el reporte PDF', async ({ superPage: page }) => {
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Resumen', exact: true })).toBeVisible();

  const { count } = await admin.from('events').select('id', { count: 'exact', head: true });
  const card = page.locator('xpath=//span[normalize-space()="Eventos Totales"]/ancestor::div[2]').first();
  await expect(card).toContainText(String(count));

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.getByRole('button', { name: /Exportar Reporte PDF/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^reporte_ejecutivo_\d{4}-\d{2}-\d{2}\.pdf$/);
  const file = await download.path();
  expect(readFileSync(file).subarray(0, 5).toString()).toBe('%PDF-');
});

test('la bitácora registra quién creó el evento', async ({ superPage: page }) => {
  const ev = loadRun()['event'] as E2EEvent;
  const { superAdmin } = loadRun();
  await page.goto('/dashboard/audit-logs');
  await page.locator('input[placeholder="Buscar por correo, acción o detalle..."]').first().fill(ev.name);
  const row = page.getByText(`Creado: ${ev.name}`).first();
  await expect(row).toBeVisible();
  await expect(page.getByText(superAdmin.email).first()).toBeVisible();
});

test('el operador entra a la consola de su evento, sin el panel', async ({ operatorPage: page }) => {
  const ev = loadRun()['event'] as E2EEvent;
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/consola/);
  await page.goto(`/consola?evento=${ev.id}`);
  await expect(page.getByRole('heading', { name: ev.name, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Impresiones' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Abrir el muro en vivo/ })).toBeVisible();
  // Sin menú del panel ni acciones del dueño
  await expect(page.getByText('Crear Evento')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Panel completo' })).toHaveCount(0);
});
