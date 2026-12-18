// ZIP del álbum, purga de un evento vencido y
// respaldo + restauración (la restauración devuelve el evento purgado).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { admin, eventually, loadRun, one, recall, remember } from '../lib/backend';
import { compose } from '../lib/docker';
import { env, repoRoot } from '../lib/env';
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

test.describe('Purga y respaldo', () => {
  test.skip(!env.docker, 'E2E_DOCKER=0: no se tocan los servicios');

  test('respaldo → el evento vence y se purga → la restauración lo devuelve', async () => {
    test.setTimeout(600_000);
    const ev = loadRun()['event'] as E2EEvent;
    const photosBefore = (await admin.from('photos').select('id').eq('event_id', ev.id)).data!.length;
    expect(photosBefore).toBe(2);
    const approved = await one('photos', { id: (loadRun()['guest'] as { printedPhotoId: string }).printedPhotoId });
    const photoUrl = String(approved?.['storage_path']);
    expect((await fetch(photoUrl)).status).toBe(200);

    // 1) Respaldo manual.
    const out = compose(['exec', '-T', 'backup', 'backup.sh']);
    const file = /Guardado (gocam360_[0-9_-]+\.tar)/.exec(out)?.[1];
    expect(file, out).toBeTruthy();
    const status = JSON.parse(compose(['exec', '-T', 'backup', 'cat', '/backups/status.json']));
    expect(status).toMatchObject({ status: 'ok', file });

    // 2) El evento vence (fecha hace 40 días, retención 30) y corre el cron nocturno.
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
    remember('backupFile', file);

    // 3) Restaurar el respaldo: vuelven el evento y sus filas.
    const log = execFileSync(process.execPath, [`${repoRoot}infra/scripts/restore.mjs`, file!, '--yes'], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 540_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(log).toContain('Restauración terminada.');
    expect(log).not.toContain('DISTINTO');
    await eventually(async () => {
      const r = await fetch(`${env.supabaseUrl}/rest/v1/`, { headers: { apikey: env.anonKey } });
      return r.status < 500;
    }, 'API de vuelta tras la restauración', 120_000);
    const restored = await eventually(() => one('events', { id: ev.id }), 'evento restaurado', 60_000);
    expect(restored['status']).toBe('ACTIVE');
    expect((await admin.from('photos').select('id').eq('event_id', ev.id)).data).toHaveLength(photosBefore);
    expect(recall<string>('backupFile')).toBe(file);
    // Los archivos se borraron del disco: sin copia externa (--storage) no vuelven.
  });
});
