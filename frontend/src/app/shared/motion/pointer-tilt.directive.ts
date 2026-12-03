import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';
import { MotionService } from './motion.service';

/**
 * Sigue el puntero sobre el elemento y publica:
 *  - `--mx`, `--my`: posición normalizada de -1 a 1 (suavizada) para inclinaciones 3D.
 *  - `--px`, `--py`: posición en píxeles para luces que siguen al cursor.
 * Sin efecto en pantallas táctiles ni con movimiento reducido.
 */
@Directive({ selector: '[appPointerTilt]' })
export class PointerTiltDirective {
  constructor() {
    const el = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    const motion = inject(MotionService);
    if (motion.reduced() || typeof window === 'undefined' || !window.matchMedia('(hover: hover)').matches) return;

    let tx = 0, ty = 0, x = 0, y = 0, raf = 0;
    const step = () => {
      x += (tx - x) * 0.08;
      y += (ty - y) * 0.08;
      el.style.setProperty('--mx', x.toFixed(4));
      el.style.setProperty('--my', y.toFixed(4));
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.001 ? requestAnimationFrame(step) : 0;
    };
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width) * 2 - 1;
      ty = ((e.clientY - r.top) / r.height) * 2 - 1;
      el.style.setProperty('--px', `${e.clientX - r.left}px`);
      el.style.setProperty('--py', `${e.clientY - r.top}px`);
      if (!raf) raf = requestAnimationFrame(step);
    };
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
