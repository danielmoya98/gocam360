// Lectura de archivos y datos. Solo se descargan URLs de este Storage o de
// Cloudinary (fotos y marcos antiguos): nunca una URL arbitraria (SSRF).
import { config, STORAGE_MARKER } from './config.mjs';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Ruta dentro del bucket `media` si la URL es de este Storage. */
export function storagePathFromUrl(url) {
  if (!url || !url.includes(STORAGE_MARKER)) return null;
  return decodeURIComponent(url.split(STORAGE_MARKER)[1].split('?')[0]) || null;
}

export function internalStorageUrl(path) {
  return `${config.storageUrl}/object/public/media/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** Descarga un archivo del bucket `media`. */
export async function fetchStorageObject(path) {
  const res = await fetch(internalStorageUrl(path));
  if (res.status === 404 || res.status === 400) throw new HttpError(404, 'Archivo no encontrado');
  if (!res.ok) throw new HttpError(502, `Storage respondió HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Descarga una imagen referenciada en la base (foto, marco, fondo o logo). */
export async function fetchMediaUrl(url) {
  const path = storagePathFromUrl(url);
  if (path) return fetchStorageObject(path);
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new HttpError(422, 'URL de imagen inválida');
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com') {
    throw new HttpError(422, 'Origen de imagen no permitido');
  }
  const res = await fetch(parsed, { redirect: 'error' });
  if (!res.ok) throw new HttpError(502, `Cloudinary respondió HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** GET a PostgREST con la service key (ignora RLS: solo lecturas ya acotadas por id). */
export async function rest(pathAndQuery) {
  const res = await fetch(`${config.restUrl}/${pathAndQuery}`, {
    headers: { apikey: config.serviceKey, Authorization: `Bearer ${config.serviceKey}`, Accept: 'application/json' },
  });
  if (!res.ok) throw new HttpError(502, `Base de datos respondió HTTP ${res.status}`);
  return res.json();
}
