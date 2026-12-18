// gocam360 media: versión de impresión 10x15 y tiras de fotos.
// Detrás de Caddy en el mismo dominio que Supabase: /media/v1/…
//   GET  /media/v1/health
//   GET  /media/v1/print/{photoId}.jpg        JPG 10x15 a 300 dpi con marco y texto (tiras: dos lado a lado)
//   GET  /media/v1/strip/{photoId}.jpg?w=     tira de fotos 2x6" (620×1844)
//   POST /media/v1/internal/purge             { prefix } borra la caché (cabecera x-internal-secret)
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import sharp from 'sharp';
import { purgeCache, sweep } from './cache.mjs';
import { config, UUID } from './config.mjs';
import { printFile } from './print.mjs';
import { stripFile } from './strip.mjs';
import { HttpError } from './sources.mjs';

sharp.concurrency(config.imageConcurrency);
sharp.cache({ memory: 64, files: 0 });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'range',
  'Access-Control-Expose-Headers': 'content-length, content-range',
};

function sendJson(res, status, body) {
  res.writeHead(status, { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** Sirve un archivo de la caché, con soporte de Range. */
async function sendFile(req, res, file, type, cacheControl) {
  const { size, mtime } = await stat(file);
  const etag = `"${size.toString(16)}-${mtime.getTime().toString(16)}"`;
  const headers = { ...CORS, 'Content-Type': type, 'Cache-Control': cacheControl, ETag: etag, 'Accept-Ranges': 'bytes' };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(end, size - 1);
    if (start > end) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': size });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

function isInternal(req) {
  const got = Buffer.from(String(req.headers['x-internal-secret'] || ''));
  const want = Buffer.from(config.internalSecret);
  return want.length > 0 && got.length === want.length && timingSafeEqual(got, want);
}

async function readBody(req, limit = 4096) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new HttpError(413, 'Cuerpo demasiado grande');
  }
  try {
    return JSON.parse(body || '{}');
  } catch {
    throw new HttpError(400, 'JSON inválido');
  }
}

const PURGE_PREFIX = new RegExp(`^events/${UUID}(/photos/${UUID})?$`);

async function handle(req, res) {
  const url = new URL(req.url, 'http://media');
  const path = decodeURIComponent(url.pathname);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS);
    return res.end();
  }

  if (path === '/media/v1/health') return sendJson(res, 200, { ok: true });

  if (req.method === 'POST' && path === '/media/v1/internal/purge') {
    if (!isInternal(req)) throw new HttpError(403, 'No autorizado');
    const { prefix } = await readBody(req);
    if (!PURGE_PREFIX.test(String(prefix || ''))) throw new HttpError(400, 'Prefijo inválido');
    await purgeCache(prefix);
    return sendJson(res, 200, { purged: prefix });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Método no permitido');

  let m;
  if ((m = /^\/media\/v1\/print\/([0-9a-f-]+)\.jpg$/.exec(path))) {
    const file = await printFile(m[1]);
    // El resultado cambia si el operador cambia el marco o el texto: siempre revalidar.
    return sendFile(req, res, file, 'image/jpeg', 'no-cache');
  }
  if ((m = /^\/media\/v1\/strip\/([0-9a-f-]+)\.jpg$/.exec(path))) {
    const file = await stripFile(m[1], url.searchParams);
    // Si el operador cambia el marco del evento cambia la tira: revalidar.
    return sendFile(req, res, file, 'image/jpeg', 'no-cache');
  }
  throw new HttpError(404, 'No encontrado');
}

const server = createServer((req, res) => {
  handle(req, res).catch((err) => {
    const status = err instanceof HttpError ? err.status : 500;
    if (status >= 500) console.error(`[${req.method} ${req.url}]`, err);
    if (!res.headersSent) sendJson(res, status, { error: status >= 500 ? 'Error interno del servicio de imágenes' : err.message });
    else res.end();
  });
});
server.requestTimeout = 120_000;
server.listen(config.port, () => console.log(`gocam360 media escuchando en :${config.port}`));

// Limpieza diaria de la caché (archivos sin uso).
setInterval(() => sweep().then((n) => n && console.log(`[cache] ${n} archivos viejos borrados`)), 86400_000).unref();
