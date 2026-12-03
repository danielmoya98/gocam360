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
