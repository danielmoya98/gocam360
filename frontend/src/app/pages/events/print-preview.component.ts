import { Component, ElementRef, effect, input, viewChild } from '@angular/core';
import { samplePhoto } from '../../shared/models/frame-check';

/**
 * Vista aproximada de una impresión 10x15 (vertical u horizontal) con una foto de
 * ejemplo, el fondo temático, el marco de esa orientación y el texto del evento.
 * Usa las mismas proporciones que CloudinaryService.buildPrintUrl / infra/media print.
 */
@Component({
  selector: 'app-print-preview',
  template: `
    <figure class="space-y-1.5">
      <div class="rounded-md overflow-hidden border border-border bg-muted shadow-sm"
        [class]="orientation() === 'LANDSCAPE' ? 'aspect-[3/2]' : 'aspect-[2/3]'">
        <canvas #canvas class="block w-full h-full" role="img"
          [attr.aria-label]="'Vista previa de la impresión ' + (orientation() === 'LANDSCAPE' ? 'horizontal' : 'vertical')"></canvas>
      </div>
      <figcaption class="text-[10px] text-muted-foreground text-center">
        {{ orientation() === 'LANDSCAPE' ? 'Horizontal' : 'Vertical' }}{{ frameUrl() ? '' : ' · sin marco' }}
      </figcaption>
    </figure>
  `,
})
export class PrintPreviewComponent {
  readonly orientation = input<'PORTRAIT' | 'LANDSCAPE'>('PORTRAIT');
  readonly frameUrl = input<string | null>(null);
  readonly backgroundUrl = input<string | null>(null);
  readonly caption = input<string>('');
  readonly captionColor = input<string>('#FFFFFF');
  readonly captionPosition = input<'TOP' | 'BOTTOM'>('BOTTOM');

  private readonly _canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private _run = 0;

  constructor() {
    effect(() => {
      const args = {
        landscape: this.orientation() === 'LANDSCAPE',
        frame: this.frameUrl(),
        bg: this.backgroundUrl(),
        text: this.caption().trim(),
        color: this.captionColor() || '#FFFFFF',
        top: this.captionPosition() === 'TOP',
      };
      void this.draw(this._canvas().nativeElement, args, ++this._run);
    });
  }

  private async draw(
    canvas: HTMLCanvasElement,
    a: { landscape: boolean; frame: string | null; bg: string | null; text: string; color: string; top: boolean },
    run: number,
  ): Promise<void> {
    // 1844 × 1240 a escala 1/5: nítido en el drawer y barato de redibujar.
    const W = a.landscape ? 369 : 248;
    const H = a.landscape ? 248 : 369;
    const [bg, frame] = await Promise.all([load(a.bg), load(a.frame)]);
    if (run !== this._run) return; // llegó otro cambio mientras cargaban las imágenes
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    samplePhoto(ctx, { x: 0, y: 0, w: W, h: H }, a.landscape ? 1 : 0);
    if (bg) {
      // Fondo temático: la impresión real reemplaza el fondo de la foto y deja a las personas.
      cover(ctx, bg, W, H);
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      silhouettesOnly(ctx, W, H);
      ctx.restore();
    }
    if (frame) ctx.drawImage(frame, 0, 0, W, H);

    if (a.text) {
      // Mismas proporciones que la impresión: 70 px (vertical) / 60 px (horizontal) y 90 px del borde.
      const size = Math.round((a.landscape ? 60 / 1240 : 70 / 1844) * H);
      const offset = (90 / (a.landscape ? 1240 : 1844)) * H;
      ctx.font = `bold ${size}px Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = a.top ? 'top' : 'bottom';
      const y = a.top ? offset : H - offset;
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(1.5, size * 0.12);
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.strokeText(a.text, W / 2, y, W * 0.92);
      ctx.fillStyle = a.color;
      ctx.fillText(a.text, W / 2, y, W * 0.92);
    }
  }
}

function load(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  const img = new Image();
  img.src = url;
  return img.decode().then(() => img, () => null);
}

function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, W: number, H: number): void {
  const s = Math.max(W / img.naturalWidth, H / img.naturalHeight);
  const w = img.naturalWidth * s;
  const h = img.naturalHeight * s;
  ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
}

/** Las dos siluetas de la foto de ejemplo, sin su cielo (para poner el fondo temático detrás). */
function silhouettesOnly(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  ctx.fillStyle = 'rgba(20, 12, 40, 0.9)';
  const u = Math.min(W, H);
  for (const [dx, s] of [[-0.16, 1], [0.14, 0.92]] as const) {
    const cx = W / 2 + dx * W;
    const head = u * 0.13 * s;
    ctx.beginPath();
    ctx.arc(cx, H - u * 0.62 * s, head, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, H, u * 0.2 * s, u * 0.45 * s, 0, Math.PI, 0);
    ctx.fill();
  }
}
