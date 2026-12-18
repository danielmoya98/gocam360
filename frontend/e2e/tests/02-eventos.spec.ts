// Eventos: el dueño crea y asigna un evento con marco, texto de
// impresión, cuotas y moderación; el operador solo ve lo suyo.
import { readFileSync } from 'node:fs';
import { E2E_PREFIX, admin, clientAs, eventually, loadRun, one, readQr, remember } from '../lib/backend';
import { env, fixture } from '../lib/env';
import { expect, expectToast, test } from '../lib/ui';

export interface E2EEvent {
  id: string;
  name: string;
  code: string;
  galleryToken: string;
  frameId: string;
}

test('el dueño crea un evento activo, lo asigna al operador y le pone marco', async ({ superPage: page }) => {
  const { runId, operator } = loadRun();
  const name = `${E2E_PREFIX} Boda ${runId}`;

  await page.goto('/dashboard/events');
  await page.getByRole('button', { name: 'Nuevo Evento' }).first().click();

  // Detalles generales
  await page.locator('select').filter({ has: page.locator(`option[value="${operator.id}"]`) }).selectOption(operator.id);
  await page.locator('#event-status').selectOption('ACTIVE');
  await page.getByPlaceholder('Ej. Boda Sofía & Carlos 360').fill(name);
  await page.getByPlaceholder('Ej. Salón Real Ritz Carlton').fill('Salón de pruebas');
  await page.getByPlaceholder('Ej. Sofía Martínez').fill(`${E2E_PREFIX} Anfitriona`);

  // Marcos y texto de impresión
  await page.getByRole('button', { name: 'Marcos', exact: true }).click();
  await page.locator('input[type="file"][accept="image/png"]').setInputFiles({
    name: `${E2E_PREFIX} marco vertical.png`,
    mimeType: 'image/png',
    buffer: readFileSync(fixture('marco-vertical.png')),
  });
  await expect(page.getByText('1 asignados')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Vertical', { exact: true }).first()).toBeVisible();

  await page.getByPlaceholder('Ana & Luis · 12.12.2026').fill('Ana & Luis, 2026');

  // Cuotas y moderación
  await page.getByRole('button', { name: 'Límites', exact: true }).click();
  const numbers = page.locator('input[type="number"]');
  await numbers.nth(0).fill('4');
  await numbers.nth(1).fill('2');
  await numbers.nth(2).fill('30');
  await page.getByText('Moderar fotos antes del Muro en Vivo').click();

  await page.getByRole('button', { name: 'Crear evento' }).click();
  await expectToast(page, 'Evento Creado');

  const ev = await eventually(() => one('events', { name }), 'evento en la base');
  expect(ev['admin_id']).toBe(operator.id);
  expect(ev['status']).toBe('ACTIVE');
  expect(ev['moderation_enabled']).toBe(true);
  expect(ev['max_photos_per_guest']).toBe(4);
  expect(ev['max_prints_per_guest']).toBe(2);
  expect(ev['gallery_retention_days']).toBe(30);
  expect(ev['print_caption']).toBe('Ana & Luis, 2026');
  expect(String(ev['access_code'])).toMatch(/^[A-Z0-9-]{4,}$/);

  const links = await eventually(async () => {
    const { data } = await admin.from('event_frames').select('frame_id, frames(orientation, overlay_image)').eq('event_id', ev['id']);
    return data?.length ? data : null;
  }, 'marco asignado al evento');
  const frame = links[0] as unknown as { frame_id: string; frames: { orientation: string; overlay_image: string } };
  expect(frame.frames.orientation).toBe('PORTRAIT');
  expect(frame.frames.overlay_image).toContain('/storage/v1/object/public/media/frames/');
  expect((await fetch(frame.frames.overlay_image)).status).toBe(200);

  remember('event', {
    id: ev['id'],
    name,
    code: ev['access_code'],
    galleryToken: ev['gallery_token'],
    frameId: frame.frame_id,
  } satisfies E2EEvent);
});

test('el código QR del evento lleva a la página del invitado', async ({ superPage: page }) => {
  const ev = loadRun()['event'] as E2EEvent;
  await page.goto('/dashboard/events');
  await page.locator('input[placeholder="Buscar evento o ubicación..."]').filter({ visible: true }).first().fill(ev.name);
  await page.getByRole('button', { name: 'Más opciones' }).filter({ visible: true }).first().click();
  await page.getByRole('menuitem', { name: 'Ver código QR' }).click();
  await expect(page.getByText(ev.code).first()).toBeVisible();
  // El QR se genera en el navegador (sin servicios externos) y lleva al registro del invitado.
  const qr = page.locator('img[alt^="QR "]').first();
  expect(await qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
  expect(await readQr(page, qr)).toBe(`${env.baseUrl}/guest/event-join?code=${ev.code}`);
});

test('el operador solo ve sus eventos y no puede crear ni reasignar', async ({ operatorPage: page }) => {
  const { operator, superAdmin } = loadRun();
  const ev = loadRun()['event'] as E2EEvent;

  await page.goto('/dashboard/events');
  await expect(page.getByText(ev.name).first()).toBeVisible();
  // Eventos de otros (p. ej. de prueba anteriores) no aparecen.
  const c = await clientAs(operator);
  const { data: visible } = await c.from('events').select('id, admin_id');
  expect(visible?.every((e) => e.admin_id === operator.id)).toBe(true);

  const { error: createErr } = await c.from('events').insert({
    admin_id: operator.id,
    name: `${E2E_PREFIX} intento operador`,
    host_name: 'x',
    event_date: '2026-12-31',
  });
  expect(createErr, 'el operador no debe poder crear eventos').not.toBeNull();

  const { error: reassignErr } = await c.from('events').update({ admin_id: superAdmin.id }).eq('id', ev.id);
  expect(reassignErr, 'el operador no debe poder reasignar').not.toBeNull();
  expect((await one('events', { id: ev.id }))?.['admin_id']).toBe(operator.id);
});
