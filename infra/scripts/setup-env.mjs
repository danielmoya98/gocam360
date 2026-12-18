// Genera infra/supabase/.env con secretos nuevos a partir del .env.example oficial.
//
//   node infra/scripts/setup-env.mjs                       # PC local (localhost)
//   node infra/scripts/setup-env.mjs --domain app.midominio.com   # VPS
//   node infra/scripts/setup-env.mjs --force               # regenerar (¡invalida sesiones y datos cifrados!)
//
// Nunca imprime secretos. El .env está ignorado por git: guárdalo también en un
// gestor de contraseñas, porque sin él no se pueden leer los backups de Vault.
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase');
const envPath = join(dir, '.env');
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

if (existsSync(envPath) && !args.includes('--force')) {
  console.error('Ya existe infra/supabase/.env. Usa --force solo si de verdad quieres regenerar todo.');
  process.exit(1);
}

const domain = arg('--domain');
const publicUrl = domain ? `https://${domain}` : 'http://localhost:8000';
const siteUrl = domain ? `https://${domain}` : 'http://localhost:4200';

const hex = (bytes) => randomBytes(bytes).toString('hex');
const b64url = (buf) => Buffer.from(buf).toString('base64url');
const jwtSecret = hex(32);
const now = Math.floor(Date.now() / 1000);
const exp = now + 10 * 365 * 24 * 3600;
const sign = (payload) => {
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac('sha256', jwtSecret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
};

const values = {
  COMPOSE_FILE: 'docker-compose.yml:docker-compose.gocam360.yml',
  POSTGRES_PASSWORD: hex(24),
  JWT_SECRET: jwtSecret,
  ANON_KEY: sign({ role: 'anon', iss: 'supabase', iat: now, exp }),
  SERVICE_ROLE_KEY: sign({ role: 'service_role', iss: 'supabase', iat: now, exp }),
  DASHBOARD_USERNAME: 'gocam360',
  DASHBOARD_PASSWORD: hex(16),
  SECRET_KEY_BASE: hex(48),
  REALTIME_DB_ENC_KEY: hex(8),
  VAULT_ENC_KEY: hex(16),
  PG_META_CRYPTO_KEY: hex(16),
  LOGFLARE_PUBLIC_ACCESS_TOKEN: hex(24),
  LOGFLARE_PRIVATE_ACCESS_TOKEN: hex(24),
  S3_PROTOCOL_ACCESS_KEY_ID: hex(16),
  S3_PROTOCOL_ACCESS_KEY_SECRET: hex(32),
  SUPABASE_PUBLIC_URL: publicUrl,
  API_EXTERNAL_URL: `${publicUrl}/auth/v1`,
  POOLER_TENANT_ID: 'gocam360',
  STUDIO_DEFAULT_ORGANIZATION: 'gocam360',
  STUDIO_DEFAULT_PROJECT: 'gocam360',
  OPENAI_API_KEY: '',
  SITE_URL: siteUrl,
  ADDITIONAL_REDIRECT_URLS: `${siteUrl}/**`,
  ENABLE_ANONYMOUS_USERS: 'true',
  ENABLE_PHONE_SIGNUP: 'false',
  ENABLE_PHONE_AUTOCONFIRM: 'false',
  PROXY_DOMAIN: domain ?? 'localhost',
  ...(arg('--email') ? { CERTBOT_EMAIL: arg('--email') } : {}),
  // Caddy es la entrada pública; el gateway queda interno en 127.0.0.1:8100.
  API_GW_HTTP_PORT: '8100',
};

let text = readFileSync(join(dir, '.env.example'), 'utf8').replace(/\r\n/g, '\n');
for (const [key, value] of Object.entries(values)) {
  const re = new RegExp(`^${key}=.*$`, 'm');
  text = re.test(text) ? text.replace(re, `${key}=${value}`) : `${text}\n${key}=${value}`;
}

text += `
############
# gocam360 (docker-compose.gocam360.yml)
############
COMPOSE_PATH_SEPARATOR=:
# Caddy (infra/caddy): única entrada. PC → http://localhost:8000 (Caddyfile.local);
# VPS → 80/443 con HTTPS automático para PROXY_DOMAIN (Caddyfile).
# CADDY_BIND 127.0.0.1 = solo esta máquina; 0.0.0.0 permite probar desde el celular.
CADDYFILE=${domain ? 'Caddyfile' : 'Caddyfile.local'}
CADDY_BIND=${domain ? '0.0.0.0' : '127.0.0.1'}
CADDY_HTTP_PORT=${domain ? 80 : 8000}
CADDY_LISTEN_HTTP=${domain ? 80 : 8000}
CADDY_HTTPS_PORT=${domain ? 443 : 8443}
# Servicio de imágenes (infra/media)
MEDIA_MEMORY_LIMIT=2g
MEDIA_CACHE_MAX_AGE_DAYS=30

# Respaldos (infra/backup). Hora local de TZ. Ver infra/README.md → "Respaldos".
BACKUP_TZ=America/La_Paz
BACKUP_CRON=30 3 * * *
BACKUP_KEEP_DAILY=7
BACKUP_KEEP_WEEKLY=4
BACKUP_KEEP_MONTHLY=3
# Copia fuera del servidor con rclone, p. ej. b2cifrado:gocam360 (vacío = solo local).
RCLONE_REMOTE=
# true = también las fotos (incremental) al destino de rclone.
BACKUP_STORAGE_FILES=false
DISK_ALERT_PERCENT=80
# Opcional: webhook para avisos (Slack, Discord, ntfy…). Si no, solo la campana del panel.
ALERT_WEBHOOK_URL=
# Puertos del host para Postgres (la PC ya puede tener otro Postgres en 5432).
DB_HOST_PORT=54322
POOLER_HOST_PORT_TRANSACTION=54329
AUTH_RATE_LIMIT_ANONYMOUS=500

# Secreto que comparten pg_net (Vault) y las Edge Functions internas.
INTERNAL_FN_SECRET=${hex(32)}

# Cloudinary (mientras siga en uso). Completar a mano desde la consola de Cloudinary.
CLOUDINARY_CLOUD_NAME=dvw5h3ccw
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

# WhatsApp Cloud API (opcional; vacío = aviso manual)
WHATSAPP_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_DEFAULT_COUNTRY=591
`;

writeFileSync(envPath, text.replace(/\n/g, '\n'), { encoding: 'utf8' });
console.log(`Listo: infra/supabase/.env (${domain ? `VPS ${domain}` : 'local'}).`);
console.log('Falta completar a mano CLOUDINARY_API_KEY y CLOUDINARY_API_SECRET si quieres subir fotos.');
