import { Component, input } from '@angular/core';
import { IconComponent, IconName } from '../icon/icon.component';

/**
 * Estado vacío: dos copias en papel que se abren en abanico y el ícono de la
 * sección al frente. Proyecta las acciones (botones) con <ng-content>.
 *
 *   <app-empty-state icon="events" title="Aún no hay eventos" description="...">
 *     <button ...>Crear evento</button>
 *   </app-empty-state>
 */
@Component({
  selector: 'app-empty-state',
  imports: [IconComponent],
  host: { class: 'block' },
  template: `
    <div class="flex flex-col items-center justify-center text-center gap-4" [class]="compact() ? 'py-8 px-4' : 'py-14 px-6'">
      <div class="relative" [class]="compact() ? 'w-16 h-16' : 'w-24 h-24'" aria-hidden="true">
        <div class="empty-print empty-print-back absolute inset-0 rounded-xl border border-border bg-muted"></div>
        <div class="empty-print empty-print-mid absolute inset-0 rounded-xl border border-border bg-card"></div>
        <div class="empty-print empty-print-front absolute inset-0 rounded-xl border border-border bg-card shadow-lg flex items-center justify-center">
          <div class="absolute inset-1.5 rounded-lg bg-[color-mix(in_oklab,var(--color-brand)_10%,transparent)]"></div>
          <app-icon [name]="icon()" [class]="(compact() ? 'w-6 h-6' : 'w-9 h-9') + ' relative text-brand'" />
        </div>
      </div>
      <div class="space-y-1.5 max-w-sm">
        <h3 class="font-display font-bold text-foreground" [class]="compact() ? 'text-sm' : 'text-base'">{{ title() }}</h3>
        @if (description()) {
          <p class="text-xs text-muted-foreground leading-relaxed">{{ description() }}</p>
        }
      </div>
      <div class="flex flex-wrap items-center justify-center gap-2 empty:hidden">
        <ng-content />
      </div>
    </div>
  `,
})
export class EmptyStateComponent {
  readonly icon = input<IconName>('image');
  readonly title = input.required<string>();
  readonly description = input<string>('');
  readonly compact = input(false);
}
