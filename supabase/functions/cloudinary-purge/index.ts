// =============================================================================
// gocam360 · Edge Function: cloudinary-purge  (purga de medios)
//
// Procesa storage_purge_queue y borra físicamente los archivos, estén en
// Cloudinary o en Supabase Storage (servidor propio, bucket `media`):
//   · Evento borrado o EXPIRED → borra toda su carpeta events/{id}/ (fotos,
//     videos y ZIP) en ambos almacenes.
//   · Foto suelta de un evento vigente → borra ese archivo (en Storage, los
//     videos se llevan también su póster `.poster.jpg`).
// Si Cloudinary no está configurado, solo se purga Storage; los assets de
// Cloudinary quedan pendientes con su error para reintentar.
//
// Quién puede llamarla: pg_cron (cabecera x-internal-secret) o un SUPER_ADMIN.
// Se despliega con --no-verify-jwt porque la llamada interna no lleva JWT.
// Secrets: CLOUDINARY_* (opcionales), INTERNAL_FN_SECRET.
// El nombre se conserva por compatibilidad con pg_cron y el despliegue en la nube.
// =============================================================================
import {
  adminAuthHeader,
  cloudinaryConfig,
  CORS,
  isInternalCall,
  json,
  listStorageTree,
  publicIdFromUrl,
  purgeMediaCache,
  removeStorageObjects,
  serviceClient,
  storagePathFromUrl,
  userClient,
} from '../_shared/common.ts';

const MAX_ATTEMPTS = 5;
const BATCH = 500;
const UUID = /^[0-9a-f-]{36}$/;
const NO_CLOUDINARY = 'Cloudinary no está configurado en el servidor';

interface QueueRow {
  id: number;
  event_id: string | null;
  asset_url: string;
  public_id: string | null;
  attempts: number;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  if (!isInternalCall(req)) {
    const { data: isSuper } = await userClient(req).rpc('is_super_admin');
    if (!isSuper) return json({ error: 'Solo SUPER_ADMIN' }, 403);
  }

  const cfg = cloudinaryConfig();
  const base = cfg ? `https://api.cloudinary.com/v1_1/${cfg.cloudName}` : '';
  const auth = cfg ? adminAuthHeader(cfg) : '';
  const db = serviceClient();

  const { data: rows, error } = await db
    .from('storage_purge_queue')
    .select('id, event_id, asset_url, public_id, attempts')
    .is('processed_at', null)
    .lt('attempts', MAX_ATTEMPTS)
    .order('enqueued_at')
    .limit(BATCH);
  if (error) return json({ error: error.message }, 500);
  const queue = (rows ?? []) as QueueRow[];
  if (queue.length === 0) return json({ processed: 0, failed: 0 });

  // ¿Qué eventos se borran completos? Los que ya no existen o están EXPIRED.
  const eventIds = [...new Set(queue.map((r) => r.event_id).filter((id): id is string => !!id && UUID.test(id)))];
  const alive = new Map<string, string>();
  if (eventIds.length) {
    const { data: evs } = await db.from('events').select('id, status').in('id', eventIds);
    for (const e of evs ?? []) alive.set(e.id, e.status);
  }
  const folderEvents = new Set(eventIds.filter((id) => !alive.has(id) || alive.get(id) === 'EXPIRED'));

  const done: number[] = [];
  const failed: { id: number; attempts: number; error: string }[] = [];

  // 1) Carpetas completas por prefijo, en Storage y (si está configurado) en Cloudinary.
  const folderErrors = new Map<string, string>();
  for (const eventId of folderEvents) {
    try {
      await removeStorageObjects(db, await listStorageTree(db, `events/${eventId}`));
      await purgeMediaCache(`events/${eventId}`);
    } catch (e) {
      folderErrors.set(eventId, `Storage: ${(e as Error).message}`);
      continue;
    }
    if (!cfg) continue; // servidor propio sin Cloudinary: no hay nada más que borrar
    const prefix = `gocam360/events/${eventId}/`;
    try {
      for (const type of ['image', 'video', 'raw']) {
        for (let round = 0; round < 20; round++) {
          const res = await fetch(`${base}/resources/${type}/upload?prefix=${encodeURIComponent(prefix)}`, {
            method: 'DELETE',
            headers: { Authorization: auth },
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(body?.error?.message ?? `HTTP ${res.status} (${type})`);
          if (!body.partial) break;
        }
      }
      // Carpeta vacía (best-effort: puede no existir)
      await fetch(`${base}/folders/${prefix.replace(/\/$/, '')}`, { method: 'DELETE', headers: { Authorization: auth } }).catch(() => {});
    } catch (e) {
      folderErrors.set(eventId, (e as Error).message);
    }
  }

  // 2) Archivos sueltos
  const storageSingles: { row: QueueRow; paths: string[] }[] = [];
  const singles: { row: QueueRow; publicId: string; type: 'image' | 'video' }[] = [];
  for (const row of queue) {
    if (row.event_id && folderEvents.has(row.event_id)) {
      const err = folderErrors.get(row.event_id);
      if (err) failed.push({ id: row.id, attempts: row.attempts + 1, error: err });
      else done.push(row.id);
      continue;
    }

    const storagePath = storagePathFromUrl(row.asset_url);
    if (storagePath) {
      const paths = [storagePath];
      if (/\.(mp4|mov|webm)$/i.test(storagePath)) paths.push(storagePath.replace(/\.[a-z0-9]+$/i, '.poster.jpg'));
      storageSingles.push({ row, paths });
      continue;
    }

    const isCloudinary = row.asset_url.includes('res.cloudinary.com/') || (!!row.public_id && row.public_id.startsWith('gocam360/'));
    if (!isCloudinary) {
      done.push(row.id); // marcador sin archivo (p. ej. carpeta de un evento que sigue vivo)
      continue;
    }
    if (!cfg) {
      failed.push({ id: row.id, attempts: row.attempts + 1, error: NO_CLOUDINARY });
      continue;
    }
    const publicId = row.public_id || publicIdFromUrl(row.asset_url);
    const ownAsset = !!row.public_id || row.asset_url.includes(`res.cloudinary.com/${cfg.cloudName}/`);
    if (!publicId || !ownAsset) {
      done.push(row.id); // no es de esta cuenta
      continue;
    }
    // Restos de videos 360 (la función se quitó en la migración 18): tipo de recurso "video".
    singles.push({ row, publicId, type: row.asset_url.includes('/video/upload/') ? 'video' : 'image' });
  }

  if (storageSingles.length) {
    try {
      await removeStorageObjects(db, storageSingles.flatMap((s) => s.paths));
      await Promise.all(storageSingles.map((s) => purgeMediaCache(s.paths[0])));
      storageSingles.forEach((s) => done.push(s.row.id));
    } catch (e) {
      storageSingles.forEach((s) => failed.push({ id: s.row.id, attempts: s.row.attempts + 1, error: `Storage: ${(e as Error).message}` }));
    }
  }

  const batches: { type: string; items: typeof singles }[] = [];
  for (const type of ['image', 'video'] as const) {
    const ofType = singles.filter((s) => s.type === type);
    for (let i = 0; i < ofType.length; i += 100) batches.push({ type, items: ofType.slice(i, i + 100) });
  }

  for (const { type, items: chunk } of batches) {
    const qs = chunk.map((s) => `public_ids[]=${encodeURIComponent(s.publicId)}`).join('&');
    try {
      const res = await fetch(`${base}/resources/${type}/upload?${qs}`, { method: 'DELETE', headers: { Authorization: auth } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
      chunk.forEach((s) => done.push(s.row.id)); // 'deleted' o 'not_found': ambos resueltos
    } catch (e) {
      chunk.forEach((s) => failed.push({ id: s.row.id, attempts: s.row.attempts + 1, error: (e as Error).message }));
    }
  }

  const now = new Date().toISOString();
  if (done.length) {
    await db.from('storage_purge_queue').update({ processed_at: now, error: null }).in('id', done);
  }
  for (const f of failed) {
    await db.from('storage_purge_queue').update({ attempts: f.attempts, error: f.error.slice(0, 500) }).eq('id', f.id);
  }

  return json({
    processed: done.length,
    failed: failed.length,
    folders: folderEvents.size,
    storageFiles: storageSingles.length,
    cloudinaryFiles: singles.length,
  });
});
