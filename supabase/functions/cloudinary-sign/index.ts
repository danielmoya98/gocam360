// =============================================================================
// gocam360 · Edge Function: cloudinary-sign
//
// Firma subidas a Cloudinary para que el API secret nunca llegue al navegador
// y para decidir en el servidor DÓNDE puede subir cada quien:
//   · Invitado (sesión anónima)  → solo gocam360/events/{eventId}/photos
//                                  de un evento ACTIVE en el que está registrado.
//   · Operador / SUPER_ADMIN     → cualquier carpeta bajo gocam360/, y
//                                  videos (resourceType "video", p. ej. 360°).
//
// Secrets requeridos (npx supabase secrets set ...):
//   CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET
// =============================================================================
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ALLOWED_FORMATS = 'jpg,jpeg,png,webp,heic,heif';
const VIDEO_FORMATS = 'mp4,mov,m4v,webm';
const GUEST_FOLDER = /^gocam360\/events\/([0-9a-f-]{36})\/photos$/;
const STAFF_FOLDER = /^gocam360(\/[a-z0-9_-]+)*$/i;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

async function sha1Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const cloudName = Deno.env.get('CLOUDINARY_CLOUD_NAME');
  const apiKey = Deno.env.get('CLOUDINARY_API_KEY');
  const apiSecret = Deno.env.get('CLOUDINARY_API_SECRET');
  if (!cloudName || !apiKey || !apiSecret) {
    return json({ error: 'Cloudinary no está configurado en el servidor' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  });

  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) return json({ error: 'Sesión requerida' }, 401);

  let body: { folder?: string; tags?: string[]; resourceType?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'JSON inválido' }, 400);
  }

  const folder = String(body.folder ?? '').trim();
  const tags = (Array.isArray(body.tags) ? body.tags : [])
    .map((t) => String(t).replace(/[^a-zA-Z0-9_-]/g, ''))
    .filter(Boolean)
    .slice(0, 5)
    .join(',');

  // ¿Quién es y adónde puede subir?
  const resourceType = body.resourceType === 'video' ? 'video' : 'image';
  const { data: isStaff } = await supabase.rpc('is_admin_or_super');
  if (resourceType === 'video' && !isStaff) return json({ error: 'Solo el staff sube videos' }, 403);
  if (isStaff) {
    if (!STAFF_FOLDER.test(folder)) return json({ error: 'Carpeta no permitida' }, 403);
  } else {
    const match = GUEST_FOLDER.exec(folder);
    if (!match) return json({ error: 'Carpeta no permitida' }, 403);
    const { data: allowed } = await supabase.rpc('can_upload_to_event', { p_event_id: match[1] });
    if (!allowed) return json({ error: 'No estás registrado en este evento o no está activo' }, 403);
  }

  // Firma de Cloudinary: parámetros ordenados alfabéticamente + secret, SHA-1.
  const timestamp = Math.floor(Date.now() / 1000);
  const params: Record<string, string | number> = {
    allowed_formats: resourceType === 'video' ? VIDEO_FORMATS : ALLOWED_FORMATS,
    folder,
    timestamp,
  };
  if (tags) params.tags = tags;

  const toSign = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  const signature = await sha1Hex(toSign + apiSecret);

  return json({ cloudName, apiKey, signature, resourceType, ...params });
});
