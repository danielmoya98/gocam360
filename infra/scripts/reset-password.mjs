// Enlace para elegir una contraseña nueva, generado en el servidor. Es la salida
// cuando el dueño perdió el acceso y el correo (SMTP) no está configurado.
// No muestra ni cambia contraseñas: imprime un enlace de un solo uso (1 hora).
//
//   node infra/scripts/reset-password.mjs dueno@midominio.com
import { lit, psql, readEnv } from './lib.mjs';

const email = (process.argv[2] ?? '').trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Uso: node infra/scripts/reset-password.mjs <correo de la cuenta del panel>');
  process.exit(1);
}

const env = readEnv();
const staff = psql(`select full_name || '|' || status from public.users where lower(email) = ${lit(email)}`, { quiet: true }).trim();
if (!staff) {
  console.error(`No hay una cuenta del panel con el correo ${email}.`);
  process.exit(1);
}
const [name, active] = staff.split('|');
if (active !== 'true') {
  console.error(`La cuenta de ${name} está desactivada. Actívala primero:\n  update public.users set status = true where email = '${email}';`);
  process.exit(1);
}

const api = (env.SUPABASE_PUBLIC_URL || 'http://localhost:8000').replace(/\/$/, '');
const res = await fetch(`${api}/auth/v1/admin/generate_link`, {
  method: 'POST',
  headers: {
    apikey: env.SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SERVICE_ROLE_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ type: 'recovery', email }),
});
const body = await res.json().catch(() => ({}));
if (!res.ok || !body.hashed_token) {
  console.error(`No se pudo generar el enlace (HTTP ${res.status}): ${body.msg ?? body.error_description ?? JSON.stringify(body)}`);
  process.exit(1);
}

psql(
  `insert into public.audit_logs (action, entity, details) values ('PASSWORD_LINK', 'users', ${lit(`Enlace de recuperación para ${email} (desde el servidor)`)})`,
  { quiet: true },
);

const site = (env.SITE_URL || 'http://localhost:4200').replace(/\/$/, '');
console.log(`\nEnlace para ${name} (vale 1 hora, un solo uso):\n\n  ${site}/restablecer?token_hash=${encodeURIComponent(body.hashed_token)}&type=recovery\n`);
