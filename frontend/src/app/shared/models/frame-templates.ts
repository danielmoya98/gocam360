import { FRAME_SPECS, FrameKind } from './frame-check';
import { defaultStripSlots } from './photo-strip';

/**
 * Plantillas guía para diseñar marcos en Canva: un PNG al tamaño exacto de
 * impresión con la zona segura y la(s) ventana(s) de la foto marcadas. El dueño
 * la sube a Canva como capa de referencia y la borra antes de descargar.
 */
export interface FrameTemplate {
  id: string;
  kind: FrameKind;
  label: string;
  windows: number;
}

export const FRAME_TEMPLATES: FrameTemplate[] = [
  { id: 'vertical', kind: 'PORTRAIT', label: 'Vertical 10x15', windows: 1 },
  { id: 'horizontal', kind: 'LANDSCAPE', label: 'Horizontal 15x10', windows: 1 },
  { id: 'tira-4', kind: 'STRIP', label: 'Tira 5x15 · 4 fotos', windows: 4 },
  { id: 'tira-3', kind: 'STRIP', label: 'Tira 5x15 · 3 fotos', windows: 3 },
];

/** Margen que la impresora puede recortar (≈ 3 mm a 300 dpi). */
export const SAFE_MARGIN = 35;

/**
 * Dibuja la plantilla. El PNG descargado es también un marco válido: fondo opaco
 * y ventanas 100 % transparentes (se puede subir tal cual para probar el evento).
 * Con `labels` se rotulan las ventanas (solo para la miniatura de la guía).
 */
export function renderFrameTemplate(t: FrameTemplate, labels = false): HTMLCanvasElement {
  const spec = FRAME_SPECS[t.kind];
  const { w: W, h: H } = spec;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Papel opaco: fuera de las ventanas no debe quedar nada transparente
  ctx.fillStyle = '#F6F5FB';
  ctx.fillRect(0, 0, W, H);

  // Zona de borde (puede recortarse): franja roja suave
  ctx.fillStyle = 'rgba(244, 63, 94, 0.28)';
  ctx.fillRect(0, 0, W, SAFE_MARGIN);
  ctx.fillRect(0, H - SAFE_MARGIN, W, SAFE_MARGIN);
  ctx.fillRect(0, SAFE_MARGIN, SAFE_MARGIN, H - 2 * SAFE_MARGIN);
  ctx.fillRect(W - SAFE_MARGIN, SAFE_MARGIN, SAFE_MARGIN, H - 2 * SAFE_MARGIN);

  // Ventanas: dónde se verá la foto
  const windows =
    t.kind === 'STRIP'
      ? defaultStripSlots(t.windows).map((s) => ({ x: s.x * W, y: s.y * H, w: s.w * W, h: s.h * H }))
      : [singleWindow(W, H, t.kind)];

  const unit = Math.min(W, H) / 1240;
  for (const [i, r] of windows.entries()) {
    // La ventana queda vacía; la línea punteada va por fuera para no taparla
    ctx.clearRect(r.x, r.y, r.w, r.h);
    const lw = Math.max(3, 5 * unit);
    ctx.setLineDash([22 * unit, 14 * unit]);
    ctx.lineWidth = lw;
    ctx.strokeStyle = 'rgba(61, 139, 255, 0.95)';
    ctx.strokeRect(r.x - lw / 2, r.y - lw / 2, r.w + lw, r.h + lw);
    ctx.setLineDash([]);
    if (!labels) continue;

    ctx.fillStyle = 'rgba(61, 139, 255, 0.16)';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.fillStyle = 'rgba(30, 64, 175, 0.95)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const big = Math.round((t.kind === 'STRIP' ? 34 : 60) * Math.max(unit, 0.5));
    const small = Math.round(big * 0.55);
    ctx.font = `700 ${big}px system-ui, sans-serif`;
    ctx.fillText(t.kind === 'STRIP' ? `FOTO ${i + 1}` : 'VENTANA DE LA FOTO', r.x + r.w / 2, r.y + r.h / 2 - small);
    ctx.font = `500 ${small}px system-ui, sans-serif`;
    ctx.fillText('Déjala vacía (transparente)', r.x + r.w / 2, r.y + r.h / 2 + small * 0.9);
  }

  // Rótulo del borde
  ctx.fillStyle = 'rgba(159, 18, 57, 0.95)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.round(20 * Math.max(unit, 0.6))}px system-ui, sans-serif`;
  ctx.fillText(`${spec.label} · ${W} × ${H} px · borde rojo: sin textos ni logos`, W / 2, SAFE_MARGIN / 2);

  if (t.kind === 'STRIP') {
    const last = windows[windows.length - 1];
    const footTop = last.y + last.h;
    ctx.fillStyle = 'rgba(16, 185, 129, 0.9)';
    ctx.font = `600 ${Math.round(26 * Math.max(unit, 0.6))}px system-ui, sans-serif`;
    ctx.fillText('Pie: nombres, fecha, logo', W / 2, footTop + (H - SAFE_MARGIN - footTop) / 2);
  }
  return canvas;
}

/** Ventana sugerida para un marco 10x15: deja una banda abajo para nombres/fecha. */
function singleWindow(W: number, H: number, kind: FrameKind) {
  const side = kind === 'LANDSCAPE' ? 70 : 70;
  const top = 70;
  const bottom = kind === 'LANDSCAPE' ? 230 : 300;
  return { x: side, y: top, w: W - side * 2, h: H - top - bottom };
}

export function downloadFrameTemplate(t: FrameTemplate): void {
  renderFrameTemplate(t).toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plantilla-marco-${t.id}-${FRAME_SPECS[t.kind].w}x${FRAME_SPECS[t.kind].h}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }, 'image/png');
}

/** Miniatura de la plantilla (para mostrarla en la guía). */
export function frameTemplatePreview(t: FrameTemplate, height = 220): string {
  const src = renderFrameTemplate(t, true);
  const c = document.createElement('canvas');
  c.height = height;
  c.width = Math.round((height * src.width) / src.height);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
