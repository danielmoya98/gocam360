import { DestroyRef, Directive, ElementRef, inject, input } from '@angular/core';

export type RevealVariant = 'up' | 'down' | 'left' | 'right' | 'scale' | 'blur' | 'tilt' | 'none';

/**
 * Aparición al entrar en pantalla y salida al dejarla (en ambos sentidos del scroll).
 * Marca el elemento con data-in="true|false"; la animación vive en CSS (.reveal[data-reveal=…]).
 * "none" solo marca data-in, para que el componente anime a su manera.
 *
 *   <h2 appReveal="up" [revealDelay]="120">…</h2>
 */
@Directive({
  selector: '[appReveal]',
  host: {
    class: 'reveal',
    '[attr.data-reveal]': 'appReveal() || "up"',
    '[style.--reveal-delay]': 'revealDelay() + "ms"',
  },
})
export class RevealDirective {
  readonly appReveal = input<RevealVariant | ''>('up');
  readonly revealDelay = input(0);
  /** Si es true, solo anima la entrada (no se oculta al salir). */
  readonly revealOnce = input(false);

  constructor() {
    const el = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    el.dataset['in'] = 'false';
    if (typeof IntersectionObserver === 'undefined') {
      el.dataset['in'] = 'true';
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          el.dataset['in'] = 'true';
          if (this.revealOnce()) io.disconnect();
        } else if (!this.revealOnce()) {
          el.dataset['in'] = 'false';
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -6% 0px' }
    );
    queueMicrotask(() => io.observe(el));
    inject(DestroyRef).onDestroy(() => io.disconnect());
  }
}
