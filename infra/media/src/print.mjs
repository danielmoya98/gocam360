// Versión para imprimir en 10x15 a 300 dpi (1844×1240), igual que
// CloudinaryService.buildPrintUrl / print-agent buildPrintUrl:
//   1. recorte llenando el papel, priorizando la zona de interés (caras);
//   2. marco del evento encima, estirado al papel;
//   3. texto del evento (nombres, fecha) con contorno.
// Los datos (marco, texto) se leen de la base por el id de la foto:
// el panel y el agente de impresión piden la misma URL y obtienen lo mismo.
// Pendiente: fondo temático con quitar fondo (requiere un modelo, p. ej. rembg).
import sharp from 'sharp';
import { cachePath, cachedFile, hash, once, writeCache } from './cache.mjs';
import { PRINT, UUID } from './config.mjs';
import { fetchMediaUrl, HttpError, rest } from './sources.mjs';
import { loadStripPhoto, renderStripPrint, stripKey } from './strip.mjs';

const PHOTO_ID = new RegExp(`^${UUID}$`);
const SELECT =
  'id,event_id,storage_path,original_path,width,height,status,strip_parts,' +
  'frame:frames(overlay_image),event:events(status,print_caption,caption_color,caption_position)';

/** Devuelve la ruta del JPG en caché (lo genera si hace falta). */
export async function printFile(photoId) {
  if (!PHOTO_ID.test(photoId)) throw new HttpError(400, 'Id de foto inválido');
  const rows = await rest(`photos?id=eq.${photoId}&select=${encodeURIComponent(SELECT)}`);
  const photo = rows[0];
  if (!photo) throw new HttpError(404, 'Foto no encontrada');
  if (photo.status === 'REJECTED') throw new HttpError(422, 'La foto fue rechazada');
  if (!photo.event || photo.event.status === 'EXPIRED') throw new HttpError(410, 'El evento ya no está disponible');

  // Tira de fotos: dos tiras iguales en 10x15 vertical (la impresora corta al medio).
  if (Array.isArray(photo.strip_parts)) {
    const strip = await loadStripPhoto(photo.id);
    const file = cachePath(`events/${photo.event_id}/prints`, `${photo.id}-strip2-${stripKey(strip)}.jpg`);
    if (await cachedFile(file)) return file;
    return once(file, async () => {
      await writeCache(file, await renderStripPrint(strip));
      return file;
    });
  }

  const source = photo.original_path || photo.storage_path;
  const frame = photo.frame?.overlay_image || null;
  const ev = photo.event;
  const caption = (ev.print_caption || '').trim();
  const key = hash('print-v2', source, frame, caption, ev.caption_color, ev.caption_position);

  const folder = `events/${photo.event_id}/prints`;
  const file = cachePath(folder, `${photo.id}-${key}.jpg`);
  if (await cachedFile(file)) return file;

  return once(file, async () => {
    const jpg = await render({ source, frame, caption, color: ev.caption_color, position: ev.caption_position, photo });
    await writeCache(file, jpg);
    return file;
  });
}

async function render({ source, frame, caption, color, position, photo }) {
  const original = await fetchMediaUrl(source);
  const meta = await sharp(original).rotate().metadata();
  const w0 = meta.autoOrient?.width ?? meta.width;
  const h0 = meta.autoOrient?.height ?? meta.height;
  const landscape = (w0 || photo.width || 0) > (h0 || photo.height || 0);
  const [w, h] = landscape ? [PRINT.longSide, PRINT.shortSide] : [PRINT.shortSide, PRINT.longSide];

  const img = await sharp(original)
    .rotate()
    .resize(w, h, { fit: 'cover', position: sharp.strategy.attention })
    .jpeg({ quality: 95 })
    .toBuffer();

  const layers = [];
  if (frame) {
    const overlay = await sharp(await fetchMediaUrl(frame)).resize(w, h, { fit: 'fill' }).png().toBuffer();
    layers.push({ input: overlay, top: 0, left: 0 });
  }
  if (caption) layers.push({ input: captionSvg(caption, { w, h, color, position, landscape }), top: 0, left: 0 });

  return sharp(img)
    .composite(layers)
    .withMetadata({ density: 300 })
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

const xml = (s) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);

/** Texto centrado con contorno, como l_text de Cloudinary (Arial bold + stroke). */
function captionSvg(text, { w, h, color, position, landscape }) {
  const size = landscape ? 60 : 70;
  const fill = /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#FFFFFF';
  const y = position === 'TOP' ? 90 + size : h - 90;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <text x="50%" y="${y}" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-weight="bold"
        font-size="${size}" fill="${fill}" stroke="rgba(0,0,0,0.6)" stroke-width="6" paint-order="stroke"
        stroke-linejoin="round">${xml(text.slice(0, 120))}</text>
    </svg>`,
  );
}

