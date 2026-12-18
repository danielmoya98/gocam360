import { Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from '../icon/icon.component';

/**
 * Encabezado único de las páginas del panel: título grande, una línea de explicación
 * y las acciones a la derecha (`<div actions>`). La acción principal usa `.btn-primary`.
 */
@Component({
  selector: 'app-page-header',
  standalone: true,
  imports: [RouterLink, IconComponent],
  templateUrl: './page-header.component.html',
  styleUrl: './page-header.component.css',
})
export class PageHeaderComponent {
  @Input({ required: true }) title!: string;
  @Input() subtitle?: string;
  @Input() badgeText?: string;
  /** Verde/ámbar/rojo solo para estados reales; `primary`/`muted` para conteos. */
  @Input() badgeVariant: 'emerald' | 'amber' | 'rose' | 'primary' | 'muted' = 'muted';
  @Input() backLinkUrl?: string;
  @Input() backLinkLabel = 'Volver';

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
