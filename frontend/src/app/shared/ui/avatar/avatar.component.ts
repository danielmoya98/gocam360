import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';

/** Foto de la cuenta o, si no tiene (o no carga), una silueta. El tamaño lo pone quien lo usa con clases. */
@Component({
  selector: 'app-avatar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block rounded-full overflow-hidden shrink-0 bg-muted text-muted-foreground' },
  template: `
    @if (visibleSrc(); as url) {
      <img [src]="url" [alt]="name()" class="w-full h-full object-cover" (error)="failedSrc.set(url)" />
    } @else {
      <svg viewBox="0 0 40 40" fill="currentColor" class="w-full h-full" role="img" [attr.aria-label]="name() || 'Sin foto'">
        <circle cx="20" cy="15.5" r="7" />
        <path d="M20 25c-8 0-13.5 4.6-13.5 11.5V40h27v-3.5C33.5 29.6 28 25 20 25Z" />
      </svg>
    }
  `,
})
export class AvatarComponent {
  readonly src = input<string | null | undefined>(null);
  readonly name = input('');
  protected readonly failedSrc = signal<string | null>(null);
  protected readonly visibleSrc = computed(() => (this.src() && this.src() !== this.failedSrc() ? this.src() : null));
}
