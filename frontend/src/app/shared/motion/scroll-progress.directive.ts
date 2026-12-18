import { DestroyRef, Directive, ElementRef, inject, input, output } from '@angular/core';
import { MotionService } from './motion.service';

/**
 * Publica el avance del scroll sobre el elemento como variable CSS `--p` (0 → 1)
 * para animar con transform sin tocar Angular en cada cuadro.
 *
 * Modos:
 *  - `pass`   : desde que asoma por abajo hasta que sale por arriba (parallax).
 *  - `enter`  : desde que asoma por abajo hasta que su borde superior llega al 35 % de la pantalla.
 *  - `sticky` : avance dentro de una sección alta con un hijo `position: sticky`.
 *  - `exit`   : desde arriba de la página hasta que el elemento sale por arriba (salida del hero).
 *
 * Rendimiento:
 *  - Solo mide mientras el elemento está cerca de la pantalla (IntersectionObserver).
 *  - Mide en la fase de lectura del cuadro y escribe después (MotionService), una vez por cambio.
 *  - `progressTarget`: escribe `--p` en un hijo (selector) para no recalcular toda la sección.
 *  - `progressSteps`: emite `(progress)` solo al cambiar de paso (cada emisión revisa la vista).
 */
@Directive({ selector: '[appScrollProgress]' })
export class ScrollProgressDirective {
  readonly appScrollProgress = input<'pass' | 'enter' | 'sticky' | 'exit'>('pass');
  /** Selector de un hijo donde escribir `--p` (por defecto, el propio elemento). */
  readonly progressTarget = input<string | null>(null);
  /** Con N > 0, `(progress)` se emite solo cuando cambia el paso (0..N-1). */
  readonly progressSteps = input(0);
  /** Emite el avance solo cuando cambia de forma apreciable (para estados discretos). */
  readonly progress = output<number>();

  private _lastEmitted = -1;
  private _lastStep = -1;
  private _lastWritten = '';
  private _near = true;
  private _target: HTMLElement | null = null;

  constructor() {
    const el = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    const motion = inject(MotionService);
    const destroyRef = inject(DestroyRef);

    if (typeof IntersectionObserver !== 'undefined') {
      const io = new IntersectionObserver(
        ([entry]) => {
          this._near = entry.isIntersecting;
          if (this._near) motion.requestFrame();
        },
        { rootMargin: '50% 0px 50% 0px' }
      );
      queueMicrotask(() => io.observe(el));
      destroyRef.onDestroy(() => io.disconnect());
    }

    motion.onFrame(() => {
      if (!this._near) return;
      // --- Lectura ---
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight || 1;
      const mode = this.appScrollProgress();
      let p: number;
      switch (mode) {
        case 'enter':
          p = (vh - r.top) / (vh * 0.65);
          break;
        case 'sticky':
          p = -r.top / Math.max(1, r.height - vh);
          break;
        case 'exit':
          p = -r.top / Math.max(1, r.height);
          break;
        default:
          p = (vh - r.top) / (vh + r.height);
      }
      p = Math.min(1, Math.max(0, p));
      // Con movimiento reducido los efectos quedan en su estado final; 'sticky' sigue midiendo (elige el paso activo).
      if (motion.reduced() && mode !== 'sticky') p = mode === 'exit' ? 0 : 1;
      const value = p.toFixed(4);

      // --- Escritura (después de todas las lecturas del cuadro) ---
      return () => {
        if (value !== this._lastWritten) {
          this._lastWritten = value;
          this.target(el).style.setProperty('--p', value);
        }
        const steps = this.progressSteps();
        if (steps > 0) {
          const step = Math.min(steps - 1, Math.floor(p * steps * 0.999));
          if (step !== this._lastStep) {
            this._lastStep = step;
            this.progress.emit(p);
          }
        } else if (Math.abs(p - this._lastEmitted) > 0.002) {
          this._lastEmitted = p;
          this.progress.emit(p);
        }
      };
    }, destroyRef);
  }

  private target(el: HTMLElement): HTMLElement {
    const sel = this.progressTarget();
    if (!sel) return el;
    if (!this._target || !this._target.isConnected) this._target = el.querySelector<HTMLElement>(sel) ?? el;
    return this._target;
  }
}
