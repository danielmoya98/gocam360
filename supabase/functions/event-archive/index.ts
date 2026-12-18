// =============================================================================
// gocam360 · Edge Function: event-archive
//
// Genera el ZIP del álbum en el servidor en vez de armarlo en el navegador:
// fotos de Cloudinary con generate_archive; fotos de Supabase Storage
// (servidor propio) empaquetadas aquí mismo y guardadas en el bucket `media`. Devuelve enlaces de descarga, en partes de PART_SIZE fotos.
//   · { token }   → galería pública (gallery_token o código): solo APPROVED.
//   · { eventId } → operador del evento / SUPER_ADMIN: todas menos REJECTED.
// Los ZIP se guardan en gocam360/events/{id}/archives/ y se reutilizan si el
// conjunto de fotos no cambió. La purga del evento los borra junto con todo.
// Secrets: CLOUDINARY_* (solo si hay fotos en Cloudinary).
// =============================================================================
import { zipSync } from 'npm:fflate@0.8.2';
import {
  adminAuthHeader,
  cloudinaryConfig,
  CORS,
  json,
  MEDIA_BUCKET,
  publicIdFromUrl,
  readJson,
  serviceClient,
  sha1Hex,
  signParams,
  storagePathFromUrl,
  stripIdFromUrl,
  userClient,
} from '../_shared/common.ts';

const PART_SIZE = 100;
const UUID = /^[0-9a-f-]{36}$/;

function slugify(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'album'
  );
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const cfg = cloudinaryConfig();

  const body = await readJson<{ token?: string; eventId?: string }>(req);
  const db = userClient(req);

  let eventId: string;
  let eventName: string;
  let urls: { url: string | null; publicId: string | null }[];

  if (body.token) {
    const { data, error } = await db.rpc('get_public_gallery', { p_token: String(body.token) });
    if (error || !data?.event) return json({ error: 'Galería no encontrada o expirada' }, 404);
    eventId = data.event.id;
    eventName = data.event.name ?? 'album';
    urls = (data.photos ?? [])
      .map((p: { storage_path: string }) => ({ url: p.storage_path, publicId: null }));
  } else if (body.eventId && UUID.test(body.eventId)) {
    eventId = body.eventId;
    const { data: allowed } = await db.rpc('is_event_operator', { event_uuid: eventId });
    if (!allowed) return json({ error: 'No tienes acceso a este evento' }, 403);
    const { data: ev } = await db.from('events').select('name').eq('id', eventId).single();
    eventName = ev?.name ?? 'album';
    const { data: photos, error } = await db
      .from('photos')
      .select('storage_path, public_id')
      .eq('event_id', eventId)
      .neq('status', 'REJECTED')
      .order('uploaded_at');
    if (error) return json({ error: error.message }, 500);
    urls = (photos ?? []).map((p) => ({ url: p.storage_path, publicId: p.public_id }));
  } else {
    return json({ error: 'Falta token o eventId' }, 400);
  }

  // Cloudinary: public_ids (sin repetir). Servidor propio: ruta en el bucket o tira.
  const cloudIds = new Set<string>();
  const storageItems: { path: string; strip: boolean }[] = [];
  for (const u of urls) {
    // Tira de fotos: la arma el servicio media (path = id de la foto)
    const stripId = stripIdFromUrl(u.url);
    if (stripId) {
      storageItems.push({ path: stripId, strip: true });
      continue;
    }
    const storagePath = storagePathFromUrl(u.url);
    if (storagePath) {
      storageItems.push({ path: storagePath, strip: false });
      continue;
    }
    if (!cfg) continue; // fotos de Cloudinary sin Cloudinary configurado: no se pueden empaquetar
    if (!u.publicId && !u.url?.includes(`res.cloudinary.com/${cfg.cloudName}/`)) continue;
    const id = u.publicId || publicIdFromUrl(u.url);
    if (!id) continue;
    cloudIds.add(id);
  }
  const chunks: string[][] = [];
  const cloudList = [...cloudIds];
  for (let i = 0; i < cloudList.length; i += PART_SIZE) chunks.push(cloudList.slice(i, i + PART_SIZE));
  const storageChunks: { path: string; strip: boolean }[][] = [];
  for (let i = 0; i < storageItems.length; i += PART_SIZE) storageChunks.push(storageItems.slice(i, i + PART_SIZE));

  const total = cloudList.length + storageItems.length;
  if (total === 0) return json({ error: 'El álbum no tiene fotos para descargar' }, 404);

  const slug = slugify(eventName);
  const key = (
    await sha1Hex(chunks.map((c) => c.join('|')).join('#') + '#storage#' + storageItems.map((i) => `${i.strip ? 'strip' : ''}:${i.path}`).join('|'))
  ).slice(0, 10);
  const totalParts = chunks.length + storageChunks.length;
  const parts: { url: string; count: number; reused: boolean }[] = [];

  for (let i = 0; i < chunks.length; i++) {
    if (!cfg) break;
    const chunk = chunks[i];
    const suffix = totalParts > 1 ? `_parte${i + 1}de${totalParts}` : '';
    const target = `gocam360/events/${eventId}/archives/${slug}_${key}${suffix}.zip`;
    const deliveryUrl = `https://res.cloudinary.com/${cfg.cloudName}/raw/upload/${target}`;

    // ¿Ya existe un ZIP con exactamente estas fotos? (Admin API: la CDN
    // cachea los 404, así que un HEAD a la URL pública no sirve.)
    const existing = await fetch(
      `https://api.cloudinary.com/v1_1/${cfg.cloudName}/resources/raw/upload/${target.split('/').map(encodeURIComponent).join('/')}`,
      { headers: { Authorization: adminAuthHeader(cfg) } }
    );
    if (existing.ok) {
      const info = await existing.json().catch(() => ({}));
      parts.push({ url: info.secure_url ?? deliveryUrl, count: chunk.length, reused: true });
      continue;
    }

    const params: Record<string, string | number | string[]> = {
      flatten_folders: 'true',
      mode: 'create',
      public_ids: chunk,
      target_format: 'zip',
      target_public_id: target,
      timestamp: Math.floor(Date.now() / 1000),
      type: 'upload',
    };
    const signature = await signParams(params, cfg.apiSecret);

    const form = new FormData();
    for (const [k, v] of Object.entries(params)) {
      if (Array.isArray(v)) v.forEach((x) => form.append(`${k}[]`, x));
      else form.append(k, String(v));
    }
    form.append('api_key', cfg.apiKey);
    form.append('signature', signature);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/generate_archive`, {
      method: 'POST',
      body: form,
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.secure_url) {
      return json({ error: out?.error?.message ?? `Cloudinary respondió HTTP ${res.status}` }, 502);
    }
    parts.push({ url: out.secure_url, count: out.file_count ?? chunk.length, reused: false });
  }

  // Fotos en Supabase Storage: el ZIP se arma aquí (sin recomprimir los JPG)
  // y se guarda en events/{id}/archives/ para reutilizarlo.
  if (storageChunks.length) {
    const admin = serviceClient();
    const internal = `${Deno.env.get('SUPABASE_URL')}/storage/v1/object/public/${MEDIA_BUCKET}/`;
    // Tiras: las arma el servicio media (red interna de Docker).
    const mediaInternal = Deno.env.get('MEDIA_INTERNAL_URL');
    const sourceUrl = (i: { path: string; strip: boolean }) =>
      i.strip ? `${mediaInternal}/media/v1/strip/${i.path}.jpg` : internal + i.path;
    const publicBase = `${Deno.env.get('SUPABASE_PUBLIC_URL') ?? Deno.env.get('SUPABASE_URL')}/storage/v1/object/public/${MEDIA_BUCKET}/`;
    for (let j = 0; j < storageChunks.length; j++) {
      const n = chunks.length + j + 1;
      const suffix = totalParts > 1 ? `_parte${n}de${totalParts}` : '';
      const fileName = `${slug}_${key}${suffix}.zip`;
      const target = `events/${eventId}/archives/${fileName}`;
      const publicUrl = `${publicBase}${target}?download=${encodeURIComponent(fileName)}`;

      const head = await fetch(internal + target, { method: 'HEAD' });
      if (head.ok) {
        parts.push({ url: publicUrl, count: storageChunks[j].length, reused: true });
        continue;
      }

      const files: Record<string, [Uint8Array, { level: 0 }]> = {};
      let added = 0;
      for (const [k, item] of storageChunks[j].entries()) {
        const res = await fetch(sourceUrl(item));
        if (!res.ok) continue; // archivo ya purgado: se omite
        const ext = item.strip ? 'jpg' : (item.path.split('.').pop() ?? 'jpg');
        files[`foto_${String(j * PART_SIZE + k + 1).padStart(4, '0')}.${ext}`] = [new Uint8Array(await res.arrayBuffer()), { level: 0 }];
        added++;
      }
      if (!added) continue;
      const zip = zipSync(files);
      const { error: upErr } = await admin.storage
        .from(MEDIA_BUCKET)
        .upload(target, new Blob([zip], { type: 'application/zip' }), { contentType: 'application/zip', upsert: true });
      if (upErr) return json({ error: `No se pudo guardar el ZIP: ${upErr.message}` }, 502);
      parts.push({ url: publicUrl, count: added, reused: false });
    }
  }

  if (!parts.length) return json({ error: 'No se pudo generar el ZIP del álbum' }, 502);
  return json({ eventId, total, parts });
});
