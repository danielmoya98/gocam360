// Moderación, muro en vivo (Realtime) y galería pública.
import type { Page } from '@playwright/test';
import { anonClient, eventually, loadRun, one, readQr } from '../lib/backend';
import { env } from '../lib/env';
import { expect, test } from '../lib/ui';
import type { E2EEvent } from './02-eventos.spec';
import type { E2EGuest } from './03-invitado.spec';

/** Nombre del archivo de la foto (aparece en todas sus URLs). */
async function fileOf(photoId: string): Promise<string> {
  const p = await one('photos', { id: photoId });
  return String(p?.['original_path'] ?? p?.['storage_path']).split('/').pop()!.replace(/\?.*$/, '');
}

function moderationCard(page: Page, file: string) {
  return page
    .locator('div')
    .filter({ has: page.locator(`img[src*="${file}"]`) })
    .filter({ has: page.getByRole('button', { name: /Aprobar|Rechazar|Quitar del muro/ }) })
    .last();
}

test('las fotos en revisión no salen en la galería ni en el muro', async () => {
  const ev = loadRun()['event'] as E2EEvent;
  const { data, error } = await anonClient().rpc('get_public_gallery', { p_token: ev.galleryToken });
  expect(error).toBeNull();
  expect(((data as { photos?: unknown[] })?.photos ?? []).length).toBe(0);
});

test('el operador aprueba una foto y aparece en el muro en vivo sin recargar', async ({ operatorPage: page, browser }) => {
  const ev = loadRun()['event'] as E2EEvent;
  const g = loadRun()['guest'] as E2EGuest;
  const qrToken = String((await one('events', { id: ev.id }))?.['qr_token']);
  const approvedFile = await fileOf(g.printedPhotoId);
  const rejectedFile = await fileOf(g.savedPhotoId);

  // Muro en vivo en otra pestaña (como en el proyector del salón).
  const wall = await page.context().newPage();
  await wall.goto(`/live-wall/${qrToken}`);
  await wall.waitForLoadState('networkidle');
  // El QR del muro (para que se sumen invitados) se genera localmente y es correcto.
  expect(await readQr(wall, wall.getByAltText('Escanear QR'))).toBe(`${env.baseUrl}/guest/event-join?code=${ev.code}`);
  await expect(wall.locator(`img[src*="${approvedFile}"]`)).toHaveCount(0);

  await page.goto('/dashboard/moderation');
  await page.locator('select').filter({ has: page.locator(`option[value="${ev.id}"]`) }).selectOption(ev.id);
  await expect(moderationCard(page, approvedFile)).toBeVisible();
  await expect(moderationCard(page, rejectedFile)).toBeVisible();

  await moderationCard(page, approvedFile).getByRole('button', { name: 'Aprobar' }).click();
  await moderationCard(page, rejectedFile).getByRole('button', { name: 'Rechazar' }).click();
  await eventually(async () => (await one('photos', { id: g.printedPhotoId }))?.['status'] === 'APPROVED', 'foto aprobada');
  await eventually(async () => (await one('photos', { id: g.savedPhotoId }))?.['status'] === 'REJECTED', 'foto rechazada');
  const moderated = await one('photos', { id: g.printedPhotoId });
  expect(moderated?.['moderated_by']).toBe(loadRun().operator.id);

  // Llega por Realtime (miniatura de Storage).
  const onWall = wall.locator(`img[src*="${approvedFile}"]`).first();
  await expect(onWall).toBeVisible({ timeout: 30_000 });
  expect(await onWall.getAttribute('src')).toContain('/storage/v1/');
  await expect(wall.locator(`img[src*="${rejectedFile}"]`)).toHaveCount(0);
  await wall.close();

  // Proyección pública (sin sesión) también la muestra.
  const ctx = await browser.newContext();
  const publicWall = await ctx.newPage();
  await publicWall.goto(`/live-wall/${qrToken}`);
  await expect(publicWall.locator(`img[src*="${approvedFile}"]`).first()).toBeVisible({ timeout: 30_000 });
  await ctx.close();
});

test('la galería pública muestra solo la aprobada y acepta "me gusta"', async ({ guestPage: page }) => {
  const ev = loadRun()['event'] as E2EEvent;
  const g = loadRun()['guest'] as E2EGuest;
  const approvedFile = await fileOf(g.printedPhotoId);
  const rejectedFile = await fileOf(g.savedPhotoId);

  await page.goto(`/gallery/${ev.galleryToken}`);
  const img = page.locator(`img[src*="${approvedFile}"]`).first();
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  await expect(page.locator(`img[src*="${rejectedFile}"]`)).toHaveCount(0);
  await expect(page.getByText('Descargar álbum (1)')).toBeVisible();

  await page.getByRole('button', { name: 'Me gusta: 0' }).first().click();
  await expect(page.getByRole('button', { name: 'Me gusta: 1' }).first()).toBeVisible();
  await eventually(async () => (await one('photos', { id: g.printedPhotoId }))?.['likes_count'] === 1, 'like guardado');

  // Un token inventado no muestra nada.
  const { error } = await anonClient().rpc('get_public_gallery', { p_token: '00000000-0000-4000-8000-000000000000' });
  const { data } = await anonClient().rpc('get_public_gallery', { p_token: '00000000-0000-4000-8000-000000000000' });
  expect(error !== null || ((data as { photos?: unknown[] })?.photos ?? []).length === 0).toBe(true);
});
