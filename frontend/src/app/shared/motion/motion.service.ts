import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import Lenis from 'lenis';

/**
 * Motor de movimiento compartido:
 * - Scroll suave con Lenis (solo donde se pide, p. ej. la landing).
 * - Un único requestAnimationFrame por cuadro para todos los efectos ligados
 *   al scroll o al mouse (parallax, progreso de secciones).
 * - Respeta prefers-reduced-motion.
 */
@Injectable({ providedIn: 'root' })
export class MotionService {
  readonly reduced = signal(
    typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );

  private readonly _frames = new Set<FrameFn>();
  private _scheduled = false;
  private _lenis: Lenis | null = null;
  private _lenisRaf = 0;
  private _listening = false;

  /**
   * Registra una función que corre en cada cuadro con scroll/resize. Devuelve la función para quitarla.
   * Rendimiento: la función solo debe LEER (medir); si necesita escribir en el DOM, devuelve otra
   * función con la escritura. Todas las lecturas del cuadro van antes que todas las escrituras,
   * así el navegador calcula el layout una sola vez por cuadro.
   */
  onFrame(fn: FrameFn, destroyRef?: DestroyRef): () => void {
    this._frames.add(fn);
    this.listen();
    this.schedule();
    const off = () => this._frames.delete(fn);
    destroyRef?.onDestroy(off);
    return off;
  }

  /** Activa el scroll suave mientras viva el componente que lo pide. */
  enableSmoothScroll(destroyRef: DestroyRef): void {
    if (this.reduced() || this._lenis || typeof window === 'undefined') return;
    this._lenis = new Lenis({ lerp: 0.09, smoothWheel: true, wheelMultiplier: 0.9 });
    const loop = (t: number) => {
      this._lenis?.raf(t);
      this._lenisRaf = requestAnimationFrame(loop);
    };
    this._lenisRaf = requestAnimationFrame(loop);
    destroyRef.onDestroy(() => {
      cancelAnimationFrame(this._lenisRaf);
      this._lenis?.destroy();
      this._lenis = null;
    });
  }

  /** Desplaza a un ancla con el scroll suave si está activo. */
  scrollTo(target: string | HTMLElement): void {
    if (this._lenis) {
      this._lenis.scrollTo(target, { offset: -20, duration: 1.4 });
    } else {
      const el = typeof target === 'string' ? document.querySelector(target) : target;
      el?.scrollIntoView({ behavior: this.reduced() ? 'auto' : 'smooth' });
    }
  }

  private listen(): void {
    if (this._listening || typeof window === 'undefined') return;
    this._listening = true;
    const kick = () => this.schedule();
    window.addEventListener('scroll', kick, { passive: true });
    window.addEventListener('resize', kick, { passive: true });
  }

  /** Pide un cuadro aunque no haya scroll (p. ej. cuando una sección vuelve a la pantalla). */
  requestFrame(): void {
    this.schedule();
  }

  private schedule(): void {
    if (this._scheduled || typeof window === 'undefined') return;
    this._scheduled = true;
    requestAnimationFrame(() => {
      this._scheduled = false;
      const writes: (() => void)[] = [];
      this._frames.forEach((fn) => {
        const write = fn();
        if (write) writes.push(write);
      });
      writes.forEach((w) => w());
    });
  }
}

/** Lectura del cuadro; puede devolver la escritura que se aplica después de todas las lecturas. */
export type FrameFn = () => void | (() => void);
