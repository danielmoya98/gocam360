// =============================================================================
// gocam360 · Edge Function: media-usage
//
// Espacio real que ocupan las imágenes en Cloudinary (modo nube). Solo el dueño
// (SUPER_ADMIN). En el servidor propio no se usa: ahí el dato sale de
// get_server_health() y del disco.
//
// POST {} → { bytes, files, truncated, topEvents: [{ eventId, bytes, files }], planUsedPercent }
// Secrets: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET.
// =============================================================================
import { adminAuthHeader, cloudinaryConfig, CORS, json, userClient } from '../_shared/common.ts';

const PREFIX = 'gocam360/';
/** 500 archivos por página: hasta 5.000 por consulta (la Admin API limita las llamadas por hora). */
const MAX_PAGES = 10;
const CACHE_MS = 60_000;

interface Usage {
  bytes: number;
  files: number;
  truncated: boolean;
  topEvents: { eventId: string; bytes: number; files: number }[];
  planUsedPercent: number | null;
}

let cache: { at: number; value: Usage } | null = null;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const { data: isSuper } = await userClient(req).rpc('is_super_admin');
  if (!isSuper) return json({ error: 'Solo el dueño puede ver el espacio usado' }, 403);

  const cfg = cloudinaryConfig();
  if (!cfg) return json({ error: 'El almacenamiento de imágenes no está configurado' }, 500);
  if (cache && Date.now() - cache.at < CACHE_MS) return json(cache.value);

  const base = `https://api.cloudinary.com/v1_1/${cfg.cloudName}`;
  const headers = { Authorization: adminAuthHeader(cfg) };
  try {
    let bytes = 0;
    let files = 0;
    let cursor = '';
    const events = new Map<string, { bytes: number; files: number }>();
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = new URLSearchParams({ prefix: PREFIX, max_results: '500' });
      if (cursor) query.set('next_cursor', cursor);
      const res = await fetch(`${base}/resources/image/upload?${query}`, { headers });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
      for (const r of body.resources ?? []) {
        bytes += r.bytes ?? 0;
        files++;
        const eventId = /^gocam360\/events\/([0-9a-f-]{36})\//.exec(r.public_id)?.[1];
        if (eventId) {
          const e = events.get(eventId) ?? { bytes: 0, files: 0 };
          e.bytes += r.bytes ?? 0;
          e.files++;
          events.set(eventId, e);
        }
      }
      cursor = body.next_cursor ?? '';
      if (!cursor) break;
    }

    // Consumo del plan de la cuenta (espacio + descargas + transformaciones). Si falla, no es grave.
    const plan = await fetch(`${base}/usage`, { headers })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);

    const value: Usage = {
      bytes,
      files,
      truncated: !!cursor,
      topEvents: [...events].map(([eventId, e]) => ({ eventId, ...e })).sort((a, b) => b.bytes - a.bytes).slice(0, 5),
      planUsedPercent: typeof plan?.credits?.used_percent === 'number' ? plan.credits.used_percent : null,
    };
    cache = { at: Date.now(), value };
    return json(value);
  } catch (e) {
    console.error('media-usage:', (e as Error).message);
    return json({ error: 'No se pudo leer el espacio usado' }, 502);
  }
});
