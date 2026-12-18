// Caché en disco de los renders. Estructura: {CACHE_DIR}/{ruta del original sin extensión}/{variante}
// (así purgar un evento es borrar {CACHE_DIR}/events/{id}).
import { createHash } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { config } from './config.mjs';

const root = resolve(config.cacheDir);

export const hash = (...parts) => createHash('sha1').update(parts.map(String).join('|')).digest('hex').slice(0, 12);

/** Ruta absoluta de caché, sin salir de CACHE_DIR. */
export function cachePath(...segments) {
  const p = resolve(root, ...segments);
  if (!p.startsWith(root + '/') && p !== root) throw new Error('Ruta de caché inválida');
  return p;
}

export async function cachedFile(path) {
  try {
    const s = await stat(path);
    if (!s.isFile() || s.size === 0) return null;
    const now = new Date();
    utimes(path, now, s.mtime).catch(() => {}); // marca el último uso (para la limpieza)
    return s;
  } catch {
    return null;
  }
}

/** Escritura atómica: nunca se sirve un archivo a medio escribir. */
export async function writeCache(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

export async function purgeCache(prefix) {
  await rm(cachePath(prefix), { recursive: true, force: true });
}

/** Mismo trabajo pedido varias veces a la vez → una sola ejecución. */
const inflight = new Map();
export function once(key, fn) {
  if (!inflight.has(key)) {
    inflight.set(
      key,
      Promise.resolve()
        .then(fn)
        .finally(() => inflight.delete(key)),
    );
  }
  return inflight.get(key);
}
export const isRunning = (key) => inflight.has(key);

/** Borra archivos sin uso hace más de N días. */
export async function sweep(maxAgeDays = config.cacheMaxAgeDays) {
  const limit = Date.now() - maxAgeDays * 86400_000;
  let removed = 0;
  async function walk(dir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else {
        const s = await stat(p).catch(() => null);
        if (s && Math.max(s.atimeMs, s.mtimeMs) < limit) {
          await rm(p, { force: true });
          removed++;
        }
      }
    }
  }
  await walk(root);
  return removed;
}

export const relCache = (p) => relative(root, p);
