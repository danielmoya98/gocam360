/**
 * Tiras de fotos (2x6", 620×1844 a 300 dpi = media hoja 10x15).
 * En el servidor propio la tira final la arma el servicio media (infra/media/src/strip.mjs)
 * y aquí solo hay una vista previa en canvas. En la nube (Cloudinary) no existe ese servicio:
 * la tira final sale de aquí (`renderStripFinal`). El diseño sin marco debe coincidir con strip.mjs.
 */

export interface StripSlot {
  /** Fracciones del lienzo (0..1) */
  x: number;
  y: number;
  w: number;
  h: number;
}

export const STRIP_SIZE = { w: 620, h: 1844 } as const;
const PAD = 34;
const GAP = 22;
const FOOTER = 250;

/** Huecos del diseño sin marco (3 o 4 fotos), igual que defaultSlots() en strip.mjs. */
export function defaultStripSlots(n: number): StripSlot[] {
  const slotW = STRIP_SIZE.w - PAD * 2;
  const slotH = (STRIP_SIZE.h - PAD - FOOTER - GAP * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => ({
    x: PAD / STRIP_SIZE.w,
    y: (PAD + i * (slotH + GAP)) / STRIP_SIZE.h,
    w: slotW / STRIP_SIZE.w,
    h: slotH / STRIP_SIZE.h,
  }));
}

/** ¿Tiene forma de tira (alto ≥ 2,4 veces el ancho)? */
export function looksLikeStrip(width: number, height: number): boolean {
  return height >= width * 2.4;
}

/**
 * Detecta los huecos transparentes de un marco PNG (las ventanas donde van las fotos).
 * Reduce la imagen, marca los píxeles casi transparentes y agrupa las zonas conectadas;
 * se quedan las que ocupan al menos el 2 % del lienzo, de arriba a abajo.
 */
export function detectStripSlots(img: HTMLImageElement | ImageBitmap): StripSlot[] {
  const W = 155;
  const H = Math.round((W * img.height) / img.width);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.drawImage(img, 0, 0, W, H);
  const alpha = ctx.getImageData(0, 0, W, H).data;

  const seen = new Uint8Array(W * H);
  const holes: StripSlot[] = [];
  const stack: number[] = [];
  for (let start = 0; start < W * H; start++) {
    if (seen[start] || alpha[start * 4 + 3] > 24) continue;
    let minX = W, minY = H, maxX = 0, maxY = 0, count = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % W;
      const y = (p - x) / W;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (const n of [p - 1, p + 1, p - W, p + W]) {
        if (n < 0 || n >= W * H || seen[n]) continue;
        if ((n === p - 1 && x === 0) || (n === p + 1 && x === W - 1)) continue;
        if (alpha[n * 4 + 3] > 24) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    if (count < W * H * 0.02) continue;
    holes.push({
      x: round4(minX / W),
      y: round4(minY / H),
      w: round4((maxX - minX + 1) / W),
      h: round4((maxY - minY + 1) / H),
    });
  }
  return holes.sort((a, b) => a.y - b.y || a.x - b.x).slice(0, 6);
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

interface StripRenderOptions {
  photos: (string | null)[];
  slots: StripSlot[];
  overlayUrl?: string | null;
  eventName?: string;
  dateText?: string;
  accent?: string;
  width?: number;
}

/** Vista previa de la tira (si una imagen no carga, deja su hueco vacío). */
export function renderStripPreview(opts: StripRenderOptions): Promise<string> {
  return renderStrip(opts, false);
}

/** Tira terminada en 620×1844 (nube). Falla si no carga alguna foto o el marco. */
export function renderStripFinal(opts: Omit<StripRenderOptions, 'width'>): Promise<string> {
  return renderStrip({ ...opts, width: STRIP_SIZE.w }, true);
}

async function renderStrip(opts: StripRenderOptions, final: boolean): Promise<string> {
  const scale = (opts.width ?? 310) / STRIP_SIZE.w;
  const W = Math.round(STRIP_SIZE.w * scale);
  const H = Math.round(STRIP_SIZE.h * scale);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  const load = (src: string) => (final ? loadImage(src) : loadImage(src).catch(() => null));
  const images = await Promise.all(opts.photos.map((src) => (src ? load(src) : null)));
  if (final && images.filter(Boolean).length !== opts.slots.length) throw new Error('Faltan fotos para armar la tira');
  opts.slots.forEach((s, i) => {
    const x = s.x * W, y = s.y * H, w = s.w * W, h = s.h * H;
    const img = images[i];
    if (!img) {
      ctx.fillStyle = '#E9E7F0';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#9A95AE';
      ctx.font = `600 ${Math.round(28 * scale * 1.6)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), x + w / 2, y + h / 2);
      return;
    }
    // Recorte "cover" centrado (el servidor propio además prioriza las caras)
    const r = Math.max(w / img.width, h / img.height);
    const sw = w / r, sh = h / r;
    ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
  });

  if (opts.overlayUrl) {
    const overlay = await load(opts.overlayUrl);
    if (overlay) ctx.drawImage(overlay, 0, 0, W, H);
  } else {
    const top = H - FOOTER * scale;
    ctx.fillStyle = opts.accent ?? '#6C5CFF';
    ctx.fillRect(W / 2 - 40 * scale, top + 52 * scale, 80 * scale, 5 * scale);
    const name = (opts.eventName ?? '').slice(0, 60);
    const size = Math.max(22, Math.min(46, Math.floor(520 / (Math.max(name.length, 1) * 0.66))));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#15121F';
    ctx.font = `700 ${size * scale}px sans-serif`;
    ctx.fillText(name, W / 2, top + 128 * scale);
    ctx.fillStyle = '#5F5A75';
    ctx.font = `400 ${26 * scale}px sans-serif`;
    ctx.fillText(opts.dateText ?? '', W / 2, top + 176 * scale);
  }
  return canvas.toDataURL('image/jpeg', final ? 0.95 : 0.85);
}

export async function loadImage(src: string): Promise<HTMLImageElement> {
  // Una URL remota se baja con fetchFresh (ver abajo) y se usa como blob: así el
  // canvas no queda "contaminado" aunque la imagen ya esté en caché sin CORS.
  let url = src;
  let objectUrl: string | null = null;
  if (!/^(data|blob):/.test(src)) {
    objectUrl = URL.createObjectURL(await (await fetchFresh(src)).blob());
    url = objectUrl;
  }
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('No se pudo cargar la imagen'));
      img.src = url;
    });
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

/**
 * fetch de una imagen pública sin pasar por la caché del navegador. Storage solo
 * manda Access-Control-Allow-Origin cuando la petición trae Origin y no responde
 * `Vary: Origin`: si la página ya mostró esa foto en un <img>, el fetch reutiliza
 * esa copia sin permiso CORS y el navegador lo bloquea ("Failed to fetch").
 */
export async function fetchFresh(url: string): Promise<Response> {
  const res = await fetch(url, { cache: 'no-store', mode: 'cors' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}
