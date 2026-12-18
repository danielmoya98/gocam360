// Tiras de fotos: GET /media/v1/strip/{photoId}.jpg[?w=]
// Una tira de 2x6" a 300 dpi (620×1844 = media hoja 10x15) con 2 a 6 fotos en
// los huecos del marco del evento (frames.slots) o en el diseño por defecto.
// Para imprimir se ponen dos tiras iguales lado a lado en 10x15 (1240×1844):
// la impresora (DNP, corte de 2") la corta al medio.
// El diseño por defecto debe coincidir con frontend shared/models/photo-strip.ts.
import sharp from 'sharp';
import { cachePath, cachedFile, hash, once, writeCache } from './cache.mjs';
import { snapSize, UUID } from './config.mjs';
import { fetchMediaUrl, HttpError, rest } from './sources.mjs';

export const STRIP = { w: 620, h: 1844 };
const PHOTO_ID = new RegExp(`^${UUID}$`);
const FOOTER = 250;
const PAD = 34;
const GAP = 22;
const STRIP_VERSION = 2;

export const STRIP_SELECT =
  'id,event_id,strip_parts,status,' +
  'frame:frames(overlay_image,slots,layout),event:events(name,event_date,primary_color,status)';

/** Huecos del diseño sin marco (fracciones del lienzo), de arriba a abajo. */
export function defaultSlots(n) {
  const slotW = STRIP.w - PAD * 2;
  const slotH = (STRIP.h - PAD - FOOTER - GAP * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => ({
    x: PAD / STRIP.w,
    y: (PAD + i * (slotH + GAP)) / STRIP.h,
    w: slotW / STRIP.w,
    h: slotH / STRIP.h,
  }));
}

export async function loadStripPhoto(photoId) {
  if (!PHOTO_ID.test(photoId)) throw new HttpError(400, 'Id de foto inválido');
  const rows = await rest(`photos?id=eq.${photoId}&select=${encodeURIComponent(STRIP_SELECT)}`);
  const photo = rows[0];
  if (!photo || !Array.isArray(photo.strip_parts)) throw new HttpError(404, 'Tira no encontrada');
  if (photo.status === 'REJECTED') throw new HttpError(422, 'La foto fue rechazada');
  if (!photo.event || photo.event.status === 'EXPIRED') throw new HttpError(410, 'El evento ya no está disponible');
  return photo;
}

/** Clave de caché: cambia si cambia el marco, sus huecos o los datos del pie. */
export function stripKey(photo) {
  const ev = photo.event;
  const frame = photo.frame?.layout === 'STRIP' ? photo.frame : null;
  return hash(
    `strip-v${STRIP_VERSION}`,
    ...photo.strip_parts,
    frame?.overlay_image ?? '',
    JSON.stringify(frame?.slots ?? null),
    ev.name ?? '',
    ev.event_date ?? '',
    ev.primary_color ?? '',
  );
}

/** JPG de la tira, a 620 px de ancho o reducido a `?w=`. */
export async function stripFile(photoId, query) {
  const photo = await loadStripPhoto(photoId);
  const w = query.get('w') ? Math.min(snapSize(query.get('w')), STRIP.w) : null;
  const file = cachePath(`events/${photo.event_id}/strips`, `${photo.id}-${stripKey(photo)}-${w ?? 'full'}.jpg`);
  if (await cachedFile(file)) return file;
  return once(file, async () => {
    let jpg = await renderStrip(photo);
    if (w) jpg = await sharp(jpg).resize({ width: w }).jpeg({ quality: 85 }).toBuffer();
    await writeCache(file, jpg);
    return file;
  });
}

/** Tira completa en 620×1844. */
export async function renderStrip(photo) {
  const frame = photo.frame?.layout === 'STRIP' ? photo.frame : null;
  const slots = frame?.slots ?? defaultSlots(photo.strip_parts.length);
  if (slots.length !== photo.strip_parts.length) throw new HttpError(422, 'La tira no coincide con su marco');

  const layers = await Promise.all(
    photo.strip_parts.map(async (url, i) => {
      const s = slots[i];
      const left = Math.round(s.x * STRIP.w);
      const top = Math.round(s.y * STRIP.h);
      const width = Math.max(1, Math.min(STRIP.w - left, Math.round(s.w * STRIP.w)));
      const height = Math.max(1, Math.min(STRIP.h - top, Math.round(s.h * STRIP.h)));
      const input = await sharp(await fetchMediaUrl(url))
        .rotate()
        .resize(width, height, { fit: 'cover', position: sharp.strategy.attention })
        .jpeg({ quality: 95 })
        .toBuffer();
      return { input, left, top };
    }),
  );

  if (frame?.overlay_image) {
    const overlay = await sharp(await fetchMediaUrl(frame.overlay_image)).resize(STRIP.w, STRIP.h, { fit: 'fill' }).png().toBuffer();
    layers.push({ input: overlay, left: 0, top: 0 });
  } else {
    layers.push({ input: footerSvg(photo.event), left: 0, top: 0 });
  }

  return sharp({ create: { width: STRIP.w, height: STRIP.h, channels: 3, background: '#FFFFFF' } })
    .composite(layers)
    .withMetadata({ density: 300 })
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

/** 10x15 vertical con dos tiras iguales (la impresora corta al medio). */
export async function renderStripPrint(photo) {
  const strip = await renderStrip(photo);
  return sharp({ create: { width: STRIP.w * 2, height: STRIP.h, channels: 3, background: '#FFFFFF' } })
    .composite([
      { input: strip, left: 0, top: 0 },
      { input: strip, left: STRIP.w, top: 0 },
    ])
    .withMetadata({ density: 300 })
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

const xml = (s) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Pie del diseño sin marco: nombre del evento y fecha, con una línea del color del evento. */
function footerSvg(ev) {
  const color = /^#[0-9a-f]{6}$/i.test(ev.primary_color || '') ? ev.primary_color : '#6C5CFF';
  const name = (ev.name || '').trim().slice(0, 60);
  // Ancho útil ~520 px; DejaVu Sans Bold mide ~0.66 em por carácter
  const size = Math.max(22, Math.min(46, Math.floor(520 / (Math.max(name.length, 1) * 0.66))));
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(ev.event_date || '');
  const date = d ? `${Number(d[3])} de ${MONTHS[Number(d[2]) - 1]} de ${d[1]}` : '';
  const top = STRIP.h - FOOTER;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${STRIP.w}" height="${STRIP.h}">
      <rect x="${STRIP.w / 2 - 40}" y="${top + 52}" width="80" height="5" rx="2.5" fill="${color}"/>
      <text x="50%" y="${top + 128}" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-weight="bold"
        font-size="${size}" fill="#15121F">${xml(name)}</text>
      <text x="50%" y="${top + 176}" text-anchor="middle" font-family="DejaVu Sans, sans-serif"
        font-size="26" fill="#5F5A75">${xml(date)}</text>
    </svg>`,
  );
}
