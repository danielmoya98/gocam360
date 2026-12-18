// ZIP del álbum y purga de un evento vencido.
import { readFileSync } from 'node:fs';
import { admin, eventually, loadRun, one } from '../lib/backend';
import { compose } from '../lib/docker';
import { env } from '../lib/env';
import { expect, test } from '../lib/ui';
import type { E2EEvent } from './02-eventos.spec';

/** Cuántos archivos tiene un ZIP (registros del directorio central). */
function zipEntries(buf: Buffer): string[] {
  const names: string[] = [];
  for (let i = buf.indexOf('PK\x01\x02'); i >= 0; i = buf.indexOf('PK\x01\x02', i + 4)) {
    const len = buf.readUInt16LE(i + 28);
    names.push(buf.subarray(i + 46, i + 46 + len).toString('utf8'));
  }
  return names;
}

function psql(sql: string): string {
  return compose(['exec', '-T', 'db', 'psql', '-U', 'postgres', '-At', '-c', sql]).trim();
}

test('el ZIP del álbum trae las fotos aprobadas', async ({ guestPage: page }) => {
  test.setTimeout(180_000);
  const ev = loadRun()['event'] as E2EEvent;
  const { count } = await admin.from('photos').select('id', { count: 'exact', head: true })
    .eq('event_id', ev.id).eq('status', 'APPROVED');
  expect(count).toBe(2);

  await page.goto(`/gallery/${ev.galleryToken}`);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    page.getByRole('button', { name: /Descargar álbum/ }).click(),
  ]);
  const buf = readFileSync(await download.path());
  expect(buf.subarray(0, 2).toString()).toBe('PK');
  const names = zipEntries(buf);
  expect(names).toHaveLength(2);
  expect(names.every((n) => /\.(jpe?g|png|webp)$/i.test(n))).toBe(true);
});

test.describe('Purga', () => {
  test.skip(!env.docker, 'E2E_DOCKER=0: la purga se lanza con psql dentro de Docker');

  test('el evento vence y se borran sus fotos y archivos', async () => {
    test.setTimeout(240_000);
    const ev = loadRun()['event'] as E2EEvent;
    const photosBefore = (await admin.from('photos').select('id').eq('event_id', ev.id)).data!.length;
    expect(photosBefore).toBe(2);
    const approved = await one('photos', { id: (loadRun()['guest'] as { printedPhotoId: string }).printedPhotoId });
    const photoUrl = String(approved?.['storage_path']);
    expect((await fetch(photoUrl)).status).toBe(200);

    // El evento vence (fecha hace 40 días, retención 30) y corre el cron nocturno.
    const date = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10);
    await admin.from('events').update({ event_date: date, gallery_retention_days: 30 }).eq('id', ev.id);
    psql('select public._cron_nightly_purge()');
    expect((await one('events', { id: ev.id }))?.['status']).toBe('EXPIRED');
    expect((await admin.from('photos').select('id').eq('event_id', ev.id)).data).toHaveLength(0);
    await eventually(async () => psql(`select count(*) from storage.objects where bucket_id = 'media' and name like 'events/${ev.id}/%'`) === '0',
      'archivos del evento borrados de Storage', 120_000);
    await eventually(async () => (await fetch(photoUrl)).status >= 400, 'foto borrada de Storage', 60_000);
    const { data: gallery } = await admin.rpc('get_public_gallery', { p_token: ev.galleryToken });
    expect(((gallery as { photos?: unknown[] } | null)?.photos ?? []).length).toBe(0);
  });
});
