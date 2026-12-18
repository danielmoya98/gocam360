import { Component, DestroyRef, Input, inject, signal } from '@angular/core';
import { IconComponent, IconName } from '../icon/icon.component';

/**
 * Tarjeta de número del panel. Un solo estilo: ícono en color de marca, número neutro.
 * El badge lleva color solo si es un estado real (verde/ámbar/rojo). `loading` muestra
 * un esqueleto en lugar de un "0" engañoso.
 */
@Component({
  selector: 'app-kpi-card',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './kpi-card.component.html',
  styleUrl: './kpi-card.component.css',
})
export class KpiCardComponent {
  @Input({ required: true }) label!: string;
  /** Al cambiar un número, se anima del valor anterior al nuevo (sin animación con reduce-motion). */
  @Input({ required: true }) set value(v: string | number) {
    this.animateTo(v);
  }
  protected readonly shown = signal<string | number>('');
  private _raf = 0;
  private readonly _destroyRef = inject(DestroyRef);

  constructor() {
    this._destroyRef.onDestroy(() => cancelAnimationFrame(this._raf));
  }

  private animateTo(target: string | number): void {
    cancelAnimationFrame(this._raf);
    const from = this.shown();
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof target !== 'number' || typeof from !== 'number' || from === target || reduce) {
      this.shown.set(target);
      return;
    }
    const start = performance.now();
    const duration = 600;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      this.shown.set(t < 1 ? Math.round(from + (target - from) * eased) : target);
      if (t < 1) this._raf = requestAnimationFrame(step);
    };
    this._raf = requestAnimationFrame(step);
  }
  @Input() description?: string;
  @Input() icon?: IconName;
  /** @deprecated Ignorado: el ícono siempre usa el color de la marca. */
  @Input() iconColorClass = '';
  @Input() badgeText?: string;
  @Input() badgeVariant: 'emerald' | 'amber' | 'rose' | 'primary' | 'muted' = 'muted';
  /** @deprecated Ignorado: el número siempre es neutro. */
  @Input() valueColorClass = '';
  @Input() isLive = false;
  @Input() loading = false;

  protected badgeClass(): string {
    switch (this.badgeVariant) {
      case 'emerald':
        return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25';
      case 'amber':
        return 'bg-amber-500/10 text-amber-400 border-amber-500/25';
      case 'rose':
        return 'bg-rose-500/10 text-rose-400 border-rose-500/25';
      case 'primary':
        return 'bg-brand/10 text-brand border-brand/25';
      default:
        return 'bg-muted text-muted-foreground border-border';
    }
  }
}
