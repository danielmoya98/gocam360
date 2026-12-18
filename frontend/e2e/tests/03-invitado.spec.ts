// Invitado: QR → registro → foto → marco → subida → pedido de impresión.
import { E2E_PREFIX, admin, eventually, loadRun, one, remember } from '../lib/backend';
import { env, fixture } from '../lib/env';
import { expect, test } from '../lib/ui';
import type { E2EEvent } from './02-eventos.spec';
import type { Page } from '@playwright/test';

export interface E2EGuest {
  name: string;
  phone: string;
  guestId: string;
  printedPhotoId: string;
  savedPhotoId: string;
}

async function joinAsGuest(page: Page, code: string, name: string, phone: string) {
  // El QR abre la página con el código: se autocompleta y se valida solo.
  await page.goto(`/guest/event-join?code=${encodeURIComponent(code)}`);
  await page.getByPlaceholder('Ej. Camila Moya').fill(name);
  await page.getByPlaceholder('71234567').fill(phone);
  await page.getByRole('button', { name: 'Entrar al evento' }).click();
  await expect(page.getByRole('button', { name: 'Tomar foto', exact: true })).toBeVisible({ timeout: 30_000 });
}

test('un invitado se registra con el QR, elige marco y pide la impresión', async ({ guestPage: page }) => {
  const ev = loadRun()['event'] as E2EEvent;
  const { runId } = loadRun();
  const name = `${E2E_PREFIX} Invitada ${runId}`;
  const phone = `7${String(Date.now()).slice(-7)}`;

  await joinAsGuest(page, ev.code, name, phone);

  // Foto vertical desde la galería del celular (la cámara usa el mismo flujo).
  await page.locator('input[type="file"]:not([capture])').setInputFiles(fixture('retrato.jpg'));
  await expect(page.getByText('Vertical', { exact: true })).toBeVisible();

  // Solo aparecen marcos verticales: el del evento.
  await page.getByRole('button', { name: `${E2E_PREFIX} marco vertical` }).click();

  await page.getByRole('button', { name: /Guardar e imprimir/ }).click();
  await expect(page.getByRole('heading', { name: '¡Tu foto va a la impresora!' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Puedes tomar 3 fotos más\s+y pedir 1 impresión más/)).toBeVisible();

  // En la base: guest + foto en revisión + pedido PENDING.
  const guest = await eventually(() => one('guests', { name }), 'invitado registrado');
  expect(String(guest['phone'])).toContain(phone);
  const photo = await eventually(async () => {
    const { data } = await admin.from('photos').select('*').eq('guest_id', guest['id']).eq('event_id', ev.id);
    return data?.[0];
  }, 'foto del invitado');
  expect(photo['frame_id']).toBe(ev.frameId);
  expect(photo['status']).toBe('PENDING_REVIEW'); // el evento modera
  expect(photo['storage_path']).toContain(`/storage/v1/object/public/media/events/${ev.id}/photos/`);
  const img = await fetch(photo['storage_path']);
  expect(img.status).toBe(200);
  expect(img.headers.get('content-type')).toContain('image/jpeg');

  const pr = await eventually(() => one('print_requests', { photo_id: photo['id'] }), 'pedido de impresión');
  expect(pr['status']).toBe('PENDING');
  expect(pr['event_id']).toBe(ev.id);

  // Segunda foto, horizontal, solo para la galería (sin marco: no hay horizontales).
  await page.getByRole('button', { name: /Tomar otra foto/ }).click();
  await page.locator('input[type="file"]:not([capture])').setInputFiles(fixture('paisaje.jpg'));
  await expect(page.getByText('Horizontal', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: `${E2E_PREFIX} marco vertical` })).toHaveCount(0);
  await page.getByRole('button', { name: /Solo guardar/ }).click();
  const saved = await eventually(async () => {
    const { data } = await admin.from('photos').select('*').eq('guest_id', guest['id']).neq('id', photo['id']);
    return data?.[0];
  }, 'segunda foto');
  expect(saved['frame_id']).toBeNull();
  expect(Number(saved['width'])).toBeGreaterThan(Number(saved['height']));
  expect(await one('print_requests', { photo_id: saved['id'] })).toBeNull();

  remember('guest', { name, phone, guestId: guest['id'], printedPhotoId: photo['id'], savedPhotoId: saved['id'] } satisfies E2EGuest);
});

test('la cuota de impresiones la impone la base aunque el navegador insista', async ({ guestPage: page }) => {
  const ev = loadRun()['event'] as E2EEvent;
  const g = loadRun()['guest'] as E2EGuest;
  // Mismo invitado (mismo teléfono) en otro celular: se vuelve a vincular.
  await joinAsGuest(page, ev.code, g.name, g.phone);
  const postOnce = (photoId: string) =>
    page.evaluate(async ({ photoId, url, anon }) => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));
      const token = key ? JSON.parse(localStorage.getItem(key) ?? '{}').access_token : null;
      return fetch(`${url}/rest/v1/print_requests`, {
        method: 'POST',
        headers: { apikey: anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ photo_id: photoId, quantity: 1 }),
      }).then((r) => r.status);
    }, { photoId, url: env.supabaseUrl, anon: env.anonKey });

  // Sin marco no se imprime, aunque el navegador lo pida directo a la API.
  expect(await postOnce(g.savedPhotoId)).toBeGreaterThanOrEqual(400);
  // Con marco (lo pone el servicio) ya se puede pedir.
  const { error: frameErr } = await admin.from('photos').update({ frame_id: ev.frameId }).eq('id', g.savedPhotoId);
  expect(frameErr).toBeNull();

  const result = await page.evaluate(async ({ photoId, url, anon }) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));
    const token = key ? JSON.parse(localStorage.getItem(key) ?? '{}').access_token : null;
    const post = () =>
      fetch(`${url}/rest/v1/print_requests`, {
        method: 'POST',
        headers: { apikey: anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ photo_id: photoId, quantity: 1 }),
      }).then((r) => r.status);
    return [await post(), await post()];
  }, { photoId: g.savedPhotoId, url: env.supabaseUrl, anon: env.anonKey });
  // Cuota 2: el primer pedido extra entra, el segundo se rechaza.
  expect(result[0]).toBe(201);
  expect(result[1]).toBeGreaterThanOrEqual(400);
  const { count } = await admin.from('print_requests').select('id', { count: 'exact', head: true }).eq('guest_id', g.guestId);
  expect(count).toBe(2);
});
