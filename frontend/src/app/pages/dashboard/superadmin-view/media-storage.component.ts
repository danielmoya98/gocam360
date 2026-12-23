import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MediaUsage, formatBytes } from '../../../core/services/server.service';

/**
 * "Almacenamiento" del inicio en modo nube: lo que ocupan las imágenes en el
 * servicio donde se guardan. En el servidor propio lo muestra ServerHealthComponent.
 */
@Component({
  selector: 'app-media-storage',
  imports: [DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="rounded-xl border border-border bg-card p-5 space-y-4" aria-labelledby="media-storage-title">
      <header>
        <h3 id="media-storage-title" class="font-display text-base font-bold">Almacenamiento</h3>
        <p class="text-xs text-muted-foreground">Las fotos se guardan en la nube. Las galerías vencidas se borran solas cada noche a las 04:00.</p>
      </header>
      @if (usage(); as u) {
        <div class="grid grid-cols-1 gap-3" [class.md:grid-cols-2]="u.planUsedPercent !== null">
          <article class="rounded-lg border border-border/70 p-4 space-y-1">
            <h4 class="text-xs font-semibold text-muted-foreground">Fotos, marcos y portadas</h4>
            <p class="font-display text-2xl font-bold tabular-nums">{{ u.truncated ? 'Más de ' : '' }}{{ bytes(u.bytes) }}</p>
            <p class="text-[11px] text-muted-foreground">{{ u.files }} {{ u.files === 1 ? 'archivo' : 'archivos' }}</p>
          </article>
          @if (u.planUsedPercent !== null) {
            <article class="rounded-lg border border-border/70 p-4 space-y-2">
              <h4 class="text-xs font-semibold text-muted-foreground">Uso del plan de imágenes</h4>
              <p class="font-display text-2xl font-bold tabular-nums" [class.text-amber-400]="u.planUsedPercent >= 80">{{ u.planUsedPercent | number: '1.0-1' }} %</p>
              <div class="h-1.5 rounded-full bg-muted overflow-hidden" aria-hidden="true">
                <div class="h-full rounded-full bg-brand" [style.width.%]="min(100, u.planUsedPercent)"></div>
              </div>
              <p class="text-[11px] text-muted-foreground">Cuenta el espacio, las descargas y el procesado de las fotos.</p>
            </article>
          }
        </div>
        @if (u.topEvents.length) {
          <div class="space-y-2">
            <h4 class="text-xs font-semibold text-muted-foreground">Eventos que más ocupan</h4>
            <ul class="space-y-1.5">
              @for (e of u.topEvents; track e.eventId) {
                <li class="flex items-center justify-between gap-3 text-xs">
                  <span class="truncate font-medium">{{ e.name ?? 'Evento borrado' }}</span>
                  <span class="tabular-nums text-muted-foreground shrink-0">{{ e.files }} {{ e.files === 1 ? 'archivo' : 'archivos' }} · <strong class="text-foreground">{{ bytes(e.bytes) }}</strong></span>
                </li>
              }
            </ul>
          </div>
        }
      } @else if (failed()) {
        <p class="text-xs text-muted-foreground" role="status">No se pudo leer el espacio usado. Pulsa "Actualizar datos" para reintentar.</p>
      } @else {
        <div class="h-24 rounded-lg border border-border/70 bg-muted/30 animate-pulse motion-reduce:animate-none" aria-busy="true" aria-label="Cargando espacio usado"></div>
      }
    </section>
  `,
})
export class MediaStorageComponent {
  readonly usage = input<MediaUsage | null>(null);
  readonly failed = input(false);
  protected readonly bytes = formatBytes;
  protected readonly min = Math.min;
}
