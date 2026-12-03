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
 */
@Directive({ selector: '[appScrollProgress]' })
export class ScrollProgressDirective {
  readonly appScrollProgress = input<'pass' | 'enter' | 'sticky' | 'exit'>('pass');
  /** Emite el avance solo cuando cambia de forma apreciable (para estados discretos). */
  readonly progress = output<number>();

  private _last = -1;

  constructor() {
    const el = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    const motion = inject(MotionService);

    motion.onFrame(() => {
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight || 1;
      let p: number;
      switch (this.appScrollProgress()) {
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
      const mode = this.appScrollProgress();
      if (motion.reduced() && mode !== 'sticky') p = mode === 'exit' ? 0 : 1;
      el.style.setProperty('--p', p.toFixed(4));
      if (Math.abs(p - this._last) > 0.002) {
        this._last = p;
        this.progress.emit(p);
      }
    }, inject(DestroyRef));
  }
}
