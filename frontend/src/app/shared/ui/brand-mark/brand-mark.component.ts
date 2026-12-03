import { Component, computed, inject, input } from '@angular/core';
import { BrandingService } from '../../../core/services/branding.service';

/**
 * Logo de la marca blanca: la imagen configurada o, si no hay, la inicial
 * sobre el color de la marca.
 */
@Component({
  selector: 'app-brand-mark',
  standalone: true,
  template: `
    @if (brand().logoUrl) {
      <img [src]="brand().logoUrl" [alt]="brand().name" [class]="box() + ' object-contain bg-white p-1'" />
    } @else {
      <div [class]="box() + ' text-white font-black flex items-center justify-center tracking-tighter shadow-md'"
        [style.background]="'linear-gradient(135deg, ' + brand().primaryColor + ', ' + brand().primaryColor + 'cc)'">
        {{ initial() }}
      </div>
    }
  `,
})
export class BrandMarkComponent {
  private readonly _branding = inject(BrandingService);

  readonly size = input<'sm' | 'md' | 'lg' | 'xl'>('md');

  protected readonly brand = this._branding.brand;
  protected readonly initial = this._branding.initial;
  protected readonly box = computed(
    () =>
      ({
        sm: 'w-8 h-8 rounded-xl text-sm',
        md: 'w-9 h-9 rounded-xl text-base',
        lg: 'w-16 h-16 rounded-2xl text-3xl',
        xl: 'w-20 h-20 rounded-3xl text-4xl',
      })[this.size()]
  );
}
