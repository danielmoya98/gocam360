import { DestroyRef, Directive, ElementRef, inject, input } from '@angular/core';
import { MotionService } from './motion.service';

/**
 * Sigue el puntero sobre el elemento y publica:
 *  - `--mx`, `--my`: posición normalizada de -1 a 1 (suavizada) para inclinaciones 3D.
 *  - `--px`, `--py`: posición en píxeles para luces que siguen al cursor.
 * Sin efecto en pantallas táctiles ni con movimiento reducido.
 */
@Directive({ selector: '[appPointerTilt]' })
export class PointerTiltDirective {
  /**
   * Selector de los hijos que usan `--mx/--my`. Rendimiento: cambiar una variable en el
   * elemento raíz recalcula el estilo de todos sus descendientes; escribirla solo donde
   * se usa evita ese trabajo. Sin selector, se escribe en el elemento (y también `--px/--py`).
   */
  readonly tiltTarget = input<string | null>(null);

  constructor() {
    const el = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    const motion = inject(MotionService);
    if (motion.reduced() || typeof window === 'undefined' || !window.matchMedia('(hover: hover)').matches) return;

    let targets: HTMLElement[] | null = null;
    const getTargets = () => {
      const sel = this.tiltTarget();
      if (!targets || targets.some((t) => !t.isConnected)) {
        targets = sel ? Array.from(el.querySelectorAll<HTMLElement>(sel)) : [el];
      }
      return targets;
    };
    // El tamaño del elemento se mide al entrar (no en cada movimiento del mouse)
    let rect: DOMRect | null = null;

    let tx = 0, ty = 0, x = 0, y = 0, raf = 0;
    const step = () => {
      x += (tx - x) * 0.08;
      y += (ty - y) * 0.08;
      const mx = x.toFixed(4), my = y.toFixed(4);
      for (const t of getTargets()) {
        t.style.setProperty('--mx', mx);
        t.style.setProperty('--my', my);
      }
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.001 ? requestAnimationFrame(step) : 0;
    };
    const move = (e: PointerEvent) => {
      rect ??= el.getBoundingClientRect();
      tx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ty = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      if (!this.tiltTarget()) {
        el.style.setProperty('--px', `${e.clientX - rect.left}px`);
        el.style.setProperty('--py', `${e.clientY - rect.top}px`);
      }
      if (!raf) raf = requestAnimationFrame(step);
    };
    const enter = () => (rect = null);
    el.addEventListener('pointerenter', enter, { passive: true });
    window.addEventListener('scroll', enter, { passive: true });
    window.addEventListener('resize', enter, { passive: true });
    inject(DestroyRef).onDestroy(() => {
      el.removeEventListener('pointerenter', enter);
      window.removeEventListener('scroll', enter);
      window.removeEventListener('resize', enter);
    });
    const leave = () => {
      tx = 0;
      ty = 0;
      if (!raf) raf = requestAnimationFrame(step);
    };
    el.addEventListener('pointermove', move, { passive: true });
    el.addEventListener('pointerleave', leave, { passive: true });
    inject(DestroyRef).onDestroy(() => {
      cancelAnimationFrame(raf);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
    });
  }
}
