// =============================================================================
// gocam360 · Edge Function: event-archive
//
// Genera el ZIP del álbum en Cloudinary (generate_archive) en vez de armarlo
// en el navegador. Devuelve enlaces de descarga, en partes de PART_SIZE fotos.
//   · { token }   → galería pública (gallery_token o código): solo APPROVED.
//   · { eventId } → operador del evento / SUPER_ADMIN: todas menos REJECTED.
// Los ZIP se guardan en gocam360/events/{id}/archives/ y se reutilizan si el
// conjunto de fotos no cambió. La purga del evento los borra junto con todo.
// Secrets: CLOUDINARY_*.
// =============================================================================
import { adminAuthHeader, cloudinaryConfig, CORS, json, publicIdFromUrl, readJson, sha1Hex, signParams, userClient } from '../_shared/common.ts';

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
  if (!cfg) return json({ error: 'Cloudinary no está configurado en el servidor' }, 500);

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
    // Solo imágenes: generate_archive trabaja por tipo de recurso (los videos 360 se descargan aparte).
    urls = (data.photos ?? [])
      .filter((p: { media_type?: string }) => (p.media_type ?? 'IMAGE') === 'IMAGE')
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
      .eq('media_type', 'IMAGE')
      .order('uploaded_at');
    if (error) return json({ error: error.message }, 500);
    urls = (photos ?? []).map((p) => ({ url: p.storage_path, publicId: p.public_id }));
  } else {
    return json({ error: 'Falta token o eventId' }, 400);
  }

  const ids = [
    ...new Set(
      urls
        .filter((u) => u.publicId || u.url?.includes(`res.cloudinary.com/${cfg.cloudName}/`))
        .map((u) => u.publicId || publicIdFromUrl(u.url))
        .filter((id): id is string => !!id)
    ),
  ];
  if (ids.length === 0) return json({ error: 'El álbum no tiene fotos para descargar' }, 404);

  const slug = slugify(eventName);
  const key = (await sha1Hex(ids.join('|'))).slice(0, 10);
  const totalParts = Math.ceil(ids.length / PART_SIZE);
  const parts: { url: string; count: number; reused: boolean }[] = [];

  for (let i = 0; i < totalParts; i++) {
    const chunk = ids.slice(i * PART_SIZE, (i + 1) * PART_SIZE);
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

  return json({ eventId, total: ids.length, parts });
});
