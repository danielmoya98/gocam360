import { detectStripSlots, StripSlot } from './photo-strip';

/**
 * Validación de un marco antes de subirlo (diseñado en Canva por el dueño).
 * Cada problema enlaza a la sección de la guía que lo resuelve
 * (/dashboard/guia-marcos#<guide>).
 */
export type FrameKind = 'PORTRAIT' | 'LANDSCAPE' | 'STRIP';

export interface FrameSpec {
  kind: FrameKind;
  label: string;
  w: number;
  h: number;
}

/** Tamaños de impresión a 300 dpi (los mismos que usa el servicio media). */
export const FRAME_SPECS: Record<FrameKind, FrameSpec> = {
  PORTRAIT: { kind: 'PORTRAIT', label: 'Vertical 10x15', w: 1240, h: 1844 },
  LANDSCAPE: { kind: 'LANDSCAPE', label: 'Horizontal 15x10', w: 1844, h: 1240 },
  STRIP: { kind: 'STRIP', label: 'Tira 5x15', w: 620, h: 1844 },
};

export type FrameGuideSection = 'formatos' | 'ventana' | 'exportar' | 'tiras' | 'zona-segura';

export interface FrameIssue {
  text: string;
  guide: FrameGuideSection;
}

export interface FrameCheck {
  kind: FrameKind | null;
  width: number;
  height: number;
  /** Porcentaje del marco que es transparente (la ventana de la foto) */
  transparentPct: number;
  slots: StripSlot[];
  errors: FrameIssue[];
  warnings: FrameIssue[];
  /** Vista previa del marco sobre una foto de ejemplo (data URL) */
  preview: string;
}

const RATIO_TOLERANCE = 0.045;

/** Tipo de marco por proporción (con margen para el redondeo de Canva). */
export function frameKindFor(width: number, height: number): FrameKind | null {
  const r = width / height;
  for (const spec of Object.values(FRAME_SPECS)) {
    const target = spec.w / spec.h;
    if (Math.abs(r - target) / target <= RATIO_TOLERANCE) return spec.kind;
  }
  return null;
}

export async function checkFrameFile(file: File): Promise<FrameCheck> {
  const errors: FrameIssue[] = [];
  const warnings: FrameIssue[] = [];

  const isPng = file.type === 'image/png' || /\.png$/i.test(file.name);
  if (!isPng) {
    errors.push({ text: 'El archivo no es PNG. En Canva: Compartir → Descargar → Tipo de archivo PNG.', guide: 'exportar' });
  }

  const img = await decode(file).catch(() => null);
  if (!img) {
    return {
      kind: null, width: 0, height: 0, transparentPct: 0, slots: [], warnings, preview: '',
      errors: [...errors, { text: 'No pudimos abrir la imagen. Vuelve a descargarla desde Canva como PNG.', guide: 'exportar' }],
    };
  }

  const { width, height } = img;
  const kind = frameKindFor(width, height);
  if (!kind) {
    errors.push({
      text: `Mide ${width} × ${height} px: no es 10x15 vertical (1240 × 1844), horizontal (1844 × 1240) ni tira 5x15 (620 × 1844).`,
      guide: 'formatos',
    });
  } else {
    const spec = FRAME_SPECS[kind];
    const scale = width / spec.w;
    if (scale < 0.5) {
      errors.push({ text: `Resolución muy baja (${width} × ${height} px): se imprimiría borroso. Usa ${spec.w} × ${spec.h} px.`, guide: 'formatos' });
    } else if (scale < 0.8) {
      warnings.push({ text: `Resolución algo baja (${width} × ${height} px). Lo ideal es ${spec.w} × ${spec.h} px.`, guide: 'formatos' });
    }
  }

  const transparentPct = transparency(img);
  if (transparentPct < 0.5) {
    errors.push({
      text: 'No tiene partes transparentes: taparía la foto entera. En Canva, marca "Fondo transparente" al descargar y deja la ventana sin fondo.',
      guide: 'ventana',
    });
  } else if (transparentPct > 97) {
    warnings.push({ text: 'Casi todo es transparente: revisa que sea el marco correcto.', guide: 'ventana' });
  } else if (kind !== 'STRIP' && transparentPct < 25) {
    warnings.push({ text: `La ventana para la foto ocupa solo el ${Math.round(transparentPct)} % del marco: la foto se verá chica.`, guide: 'ventana' });
  }

  let slots: StripSlot[] = [];
  if (kind === 'STRIP' && transparentPct >= 0.5) {
    slots = detectStripSlots(img);
    if (slots.length < 2 || slots.length > 6) {
      const n = slots.length;
      const found = n === 1 ? 'una sola zona transparente' : `${n} zonas transparentes`;
      const hint =
        n < 2
          ? ' Fuera de las ventanas no debe quedar nada transparente: rellena el fondo y las separaciones entre fotos.'
          : ' Junta o elimina las ventanas que sobran.';
      errors.push({
        text: `Encontramos ${found}; una tira lleva entre 2 y 6 ventanas separadas entre sí.${hint}`,
        guide: 'tiras',
      });
    }
  }

  const preview = kind ? renderPreview(img, kind, slots) : '';
  img.close();
  return { kind, width, height, transparentPct, slots, errors, warnings, preview };
}

function decode(file: File): Promise<ImageBitmap> {
  return createImageBitmap(file);
}

/** % de píxeles con alfa < 50 % (muestreo a 240 px de ancho). */
function transparency(img: ImageBitmap): number {
  const W = 240;
  const H = Math.max(1, Math.round((W * img.height) / img.width));
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 100;
  ctx.drawImage(img, 0, 0, W, H);
  const data = ctx.getImageData(0, 0, W, H).data;
  let clear = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 128) clear++;
  return (clear / (W * H)) * 100;
}

/** Marco sobre una foto de ejemplo, a 480 px de alto: así se ve qué queda tapado. */
function renderPreview(img: ImageBitmap, kind: FrameKind, slots: StripSlot[]): string {
  const H = 480;
  const W = Math.round((H * img.width) / img.height);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const areas = kind === 'STRIP' && slots.length ? slots.map((s) => ({ x: s.x * W, y: s.y * H, w: s.w * W, h: s.h * H })) : [{ x: 0, y: 0, w: W, h: H }];
  areas.forEach((a, i) => samplePhoto(ctx, a, i));
  ctx.drawImage(img, 0, 0, W, H);
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** Foto de ejemplo dibujada (sin red): cielo de fiesta con dos siluetas. */
export function samplePhoto(ctx: CanvasRenderingContext2D, a: { x: number; y: number; w: number; h: number }, i: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(a.x, a.y, a.w, a.h);
  ctx.clip();
  const hues = [[28, 330], [200, 265], [330, 20], [160, 220], [45, 300], [265, 190]][i % 6];
  const g = ctx.createLinearGradient(a.x, a.y, a.x, a.y + a.h);
  g.addColorStop(0, `hsl(${hues[0]} 85% 62%)`);
  g.addColorStop(1, `hsl(${hues[1]} 55% 22%)`);
  ctx.fillStyle = g;
  ctx.fillRect(a.x, a.y, a.w, a.h);
  ctx.fillStyle = 'rgba(20, 12, 40, 0.9)';
  const u = Math.min(a.w, a.h);
  for (const [dx, s] of [[-0.16, 1], [0.14, 0.92]] as const) {
    const cx = a.x + a.w / 2 + dx * a.w;
    const base = a.y + a.h;
    const head = u * 0.13 * s;
    ctx.beginPath();
    ctx.arc(cx, base - u * 0.62 * s, head, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, base, u * 0.2 * s, u * 0.45 * s, 0, Math.PI, 0);
    ctx.fill();
  }
  ctx.restore();
}
