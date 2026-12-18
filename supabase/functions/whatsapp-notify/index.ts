// =============================================================================
// gocam360 · Edge Function: whatsapp-notify
//
// Avisa por WhatsApp (Meta WhatsApp Cloud API) que la foto ya está impresa.
// La dispara el trigger after_print_printed vía pg_net, o un operador
// (reenvío) con su sesión.
//
// Si la API no está configurada deja notify_status = 'MANUAL' y el operador
// usa el botón wa.me de siempre.
//
// Secrets:
//   INTERNAL_FN_SECRET                (llamada desde la base)
//   WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID
//   WHATSAPP_TEMPLATE        (opcional, por defecto "foto_impresa")
//   WHATSAPP_TEMPLATE_LANG   (opcional, por defecto "es")
//   WHATSAPP_DEFAULT_COUNTRY (opcional, ej. "591": se antepone a números locales)
//   WHATSAPP_API_BASE        (opcional, solo pruebas: URL de un servidor falso)
// La plantilla debe tener 2 variables en el cuerpo: {{1}} nombre, {{2}} evento.
// Se despliega con --no-verify-jwt (la llamada interna no lleva JWT).
// =============================================================================
import { CORS, isInternalCall, json, readJson, serviceClient, userClient } from '../_shared/common.ts';

const UUID = /^[0-9a-f-]{36}$/;
// WHATSAPP_API_BASE solo para pruebas (servidor falso local); por defecto, Meta.
const GRAPH = (Deno.env.get('WHATSAPP_API_BASE') || 'https://graph.facebook.com/v21.0').replace(/\/$/, '');

function normalizePhone(raw: string, defaultCountry?: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7) return null;
  if (defaultCountry && digits.length <= 8 && !digits.startsWith(defaultCountry)) return defaultCountry + digits;
  return digits;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const { printId } = await readJson<{ printId?: string }>(req);
  if (!printId || !UUID.test(printId)) return json({ error: 'printId inválido' }, 400);

  const db = serviceClient();
  const { data: pr, error } = await db
    .from('print_requests')
    .select('id, event_id, status, notified_at, guest:guests(name, phone), event:events(name)')
    .eq('id', printId)
    .single();
  if (error || !pr) return json({ error: 'Impresión no encontrada' }, 404);

  if (!isInternalCall(req)) {
    const { data: allowed } = await userClient(req).rpc('is_event_operator', { event_uuid: pr.event_id });
    if (!allowed) return json({ error: 'No tienes acceso a este evento' }, 403);
  }

  const setStatus = async (notify_status: string, notify_error: string | null, sent = false) => {
    await db
      .from('print_requests')
      .update({ notify_status, notify_error, ...(sent ? { notified_at: new Date().toISOString() } : {}) })
      .eq('id', printId);
    return json({ status: notify_status, error: notify_error });
  };

  if (pr.status !== 'PRINTED') return setStatus('MANUAL', 'La impresión no está marcada como impresa');

  const token = Deno.env.get('WHATSAPP_TOKEN');
  const phoneNumberId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');
  if (!token || !phoneNumberId) return setStatus('MANUAL', 'WhatsApp API no configurada');

  const guest = pr.guest as unknown as { name: string; phone: string } | null;
  const eventName = (pr.event as unknown as { name: string } | null)?.name ?? 'el evento';
  const to = guest?.phone ? normalizePhone(guest.phone, Deno.env.get('WHATSAPP_DEFAULT_COUNTRY')) : null;
  if (!guest || !to) return setStatus('MANUAL', 'El invitado no tiene un número válido');

  const res = await fetch(`${GRAPH}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: Deno.env.get('WHATSAPP_TEMPLATE') ?? 'foto_impresa',
        language: { code: Deno.env.get('WHATSAPP_TEMPLATE_LANG') ?? 'es' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: guest.name.slice(0, 60) },
              { type: 'text', text: eventName.slice(0, 60) },
            ],
          },
        ],
      },
    }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) return setStatus('FAILED', String(out?.error?.message ?? `HTTP ${res.status}`).slice(0, 300));
  return setStatus('SENT', null, true);
});
