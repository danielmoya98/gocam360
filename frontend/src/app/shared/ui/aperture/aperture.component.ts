import { Component, input } from '@angular/core';

/**
 * Diafragma de cámara de seis hojas: indicador de carga (`spinning`) o
 * adorno en reposo. Toma el color de la marca blanca.
 */
@Component({
  selector: 'app-aperture',
  host: {
    class: 'inline-flex shrink-0',
    role: 'img',
    '[attr.aria-label]': 'spinning() ? "Cargando" : null',
    '[attr.aria-hidden]': 'spinning() ? null : "true"',
  },
  template: `
    <svg viewBox="0 0 48 48" [attr.width]="size()" [attr.height]="size()" [class]="spinning() ? 'aperture-spin' : 'aperture-idle'">
      <circle cx="24" cy="24" r="22" fill="none" stroke="currentColor" stroke-opacity="0.18" stroke-width="2" />
      @for (blade of blades; track blade.angle) {
        <path
          [attr.transform]="'rotate(' + blade.angle + ' 24 24)'"
          d="M24 4.5 L33.2 20.4 L24 24 Z"
          fill="var(--color-brand)"
          [attr.fill-opacity]="blade.opacity"
        />
      }
      <circle cx="24" cy="24" r="6" class="fill-background" />
    </svg>
  `,
})
export class ApertureComponent {
  readonly size = input(40);
  readonly spinning = input(false);

  protected readonly blades = [0, 60, 120, 180, 240, 300].map((angle) => ({
    angle,
    opacity: 0.35 + (angle / 300) * 0.65,
  }));
}
