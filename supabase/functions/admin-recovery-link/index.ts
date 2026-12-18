// Enlace para que un miembro del equipo elija una contraseña nueva, generado por
// el dueño (SUPER_ADMIN) sin depender del correo: el panel lo copia o lo manda
// por WhatsApp. Vale 1 hora (GOTRUE_MAILER_OTP_EXP) y sirve una sola vez.
//
// POST { userId: uuid, origin: "https://panel.midominio.com" }
//   → { link, email, expiresInMinutes }
import { CORS, json, readJson, serviceClient, userClient } from '../_shared/common.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const caller = userClient(req);
  const { data: isSuper } = await caller.rpc('is_super_admin');
  if (!isSuper) return json({ error: 'Solo el dueño puede generar enlaces de recuperación' }, 403);

  const { userId, origin } = await readJson<{ userId?: string; origin?: string }>(req);
  if (!userId || !UUID.test(userId)) return json({ error: 'Usuario inválido' }, 400);
  let base: URL;
  try {
    base = new URL(origin ?? '');
    if (!/^https?:$/.test(base.protocol)) throw new Error();
  } catch {
    return json({ error: 'Origen inválido' }, 400);
  }

  const db = serviceClient();
  const { data: staff } = await db.from('users').select('id, email, full_name, status').eq('id', userId).maybeSingle();
  if (!staff) return json({ error: 'La cuenta no existe' }, 404);
  if (!staff.status) return json({ error: 'La cuenta está desactivada: actívala antes de mandar el enlace' }, 409);

  const { data, error } = await db.auth.admin.generateLink({ type: 'recovery', email: staff.email });
  const hashed = data?.properties?.hashed_token;
  if (error || !hashed) return json({ error: error?.message ?? 'No se pudo generar el enlace' }, 500);

  const { data: me } = await caller.auth.getUser();
  await db.from('audit_logs').insert({
    user_id: me.user?.id ?? null,
    user_email: me.user?.email ?? null,
    action: 'PASSWORD_LINK',
    entity: 'users',
    details: `Enlace de recuperación para ${staff.email}`,
  });

  const link = `${base.origin}/restablecer?token_hash=${encodeURIComponent(hashed)}&type=recovery`;
  return json({ link, email: staff.email, fullName: staff.full_name, expiresInMinutes: 60 });
});
