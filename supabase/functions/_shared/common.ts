// Utilidades compartidas por las Edge Functions de gocam360.
import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-internal-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

/** Cliente con los permisos de quien llama (respeta RLS). */
export function userClient(req: Request): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });
}

/** Cliente de servicio (ignora RLS): solo para llamadas ya autorizadas. */
export function serviceClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
}

/** Llamada interna desde la base (pg_net) con el secreto compartido. */
export function isInternalCall(req: Request): boolean {
  const expected = Deno.env.get('INTERNAL_FN_SECRET');
  const got = req.headers.get('x-internal-secret');
  if (!expected || !got || got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}

// ---------------------------------------------------------------------------
// Cloudinary
// ---------------------------------------------------------------------------
export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export function cloudinaryConfig(): CloudinaryConfig | null {
  const cloudName = Deno.env.get('CLOUDINARY_CLOUD_NAME');
  const apiKey = Deno.env.get('CLOUDINARY_API_KEY');
  const apiSecret = Deno.env.get('CLOUDINARY_API_SECRET');
  return cloudName && apiKey && apiSecret ? { cloudName, apiKey, apiSecret } : null;
}

export async function sha1Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Firma de la Upload API: params ordenados (arrays unidos con coma) + secret. */
export async function signParams(params: Record<string, string | number | string[]>, apiSecret: string): Promise<string> {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '')
    .sort()
    .map((k) => `${k}=${Array.isArray(params[k]) ? (params[k] as string[]).join(',') : params[k]}`)
    .join('&');
  return sha1Hex(toSign + apiSecret);
}

export function adminAuthHeader(cfg: CloudinaryConfig): string {
  return 'Basic ' + btoa(`${cfg.apiKey}:${cfg.apiSecret}`);
}

/** public_id a partir de una URL de entrega (quita transformaciones, versión y extensión). */
export function publicIdFromUrl(url: string | null | undefined): string | null {
  if (!url || !url.includes('res.cloudinary.com')) return null;
  const afterUpload = url.split('/upload/')[1];
  if (!afterUpload) return null;
  const segments = afterUpload.split('?')[0].split('/');
  while (segments.length > 1 && /^[a-z]{1,3}_[^/]*$|,/.test(segments[0]) && !/^v\d+$/.test(segments[0])) {
    segments.shift();
  }
  if (/^v\d+$/.test(segments[0])) segments.shift();
  return decodeURIComponent(segments.join('/').replace(/\.[a-z0-9]+$/i, ''));
}

// ---------------------------------------------------------------------------
// Supabase Storage (servidor propio): bucket público `media`
// ---------------------------------------------------------------------------
export const MEDIA_BUCKET = 'media';
/** `/storage/v1/object/public/media/{ruta}`. */
const MEDIA_URL_RE = /\/storage\/v1\/object\/public\/media\/([^?#]+)/;

/** Ruta dentro del bucket `media` si la URL es de Storage (si no, null). */
export function storagePathFromUrl(url: string | null | undefined): string | null {
  const m = url ? MEDIA_URL_RE.exec(url) : null;
  return m ? decodeURIComponent(m[1]) || null : null;
}

/** Id de la foto si la URL es una tira de fotos del servicio media (`/media/v1/strip/{id}.jpg`), o null. */
export function stripIdFromUrl(url: string | null | undefined): string | null {
  return (url && /\/media\/v1\/strip\/([0-9a-f-]{36})\.jpg/i.exec(url)?.[1]) || null;
}

/**
 * Borra la caché del servicio media (impresiones, tiras) bajo un
 * prefijo `events/{id}[/photos/{archivo}]`. Sin MEDIA_INTERNAL_URL
 * (nube) no hace nada. Best-effort: la caché igual caduca por antigüedad.
 */
export async function purgeMediaCache(prefix: string): Promise<void> {
  const base = Deno.env.get('MEDIA_INTERNAL_URL');
  const secret = Deno.env.get('INTERNAL_FN_SECRET');
  if (!base || !secret) return;
  await fetch(`${base}/media/v1/internal/purge`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-secret': secret },
    body: JSON.stringify({ prefix: prefix.replace(/\.[a-z0-9]+$/i, '') }),
  })
    .then((r) => r.body?.cancel())
    .catch(() => {});
}

/** Todos los objetos bajo un prefijo (recorre subcarpetas). */
export async function listStorageTree(db: SupabaseClient, prefix: string): Promise<string[]> {
  const out: string[] = [];
  const dirs = [prefix.replace(/\/$/, '')];
  while (dirs.length) {
    const dir = dirs.pop()!;
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db.storage.from(MEDIA_BUCKET).list(dir, { limit: 1000, offset });
      if (error) throw new Error(error.message);
      for (const item of data ?? []) {
        // Las "carpetas" vienen sin id.
        if (item.id) out.push(`${dir}/${item.name}`);
        else dirs.push(`${dir}/${item.name}`);
      }
      if (!data || data.length < 1000) break;
    }
  }
  return out;
}

/** Borra objetos de `media` en lotes (los que no existen se ignoran). */
export async function removeStorageObjects(db: SupabaseClient, paths: string[]): Promise<void> {
  for (let i = 0; i < paths.length; i += 1000) {
    const { error } = await db.storage.from(MEDIA_BUCKET).remove(paths.slice(i, i + 1000));
    if (error) throw new Error(error.message);
  }
}
