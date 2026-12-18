import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FrameItemDto, FramesService } from '../../../core/services/frames.service';
import { checkFrameFile, FrameCheck, FRAME_SPECS, FrameKind } from '../../../shared/models/frame-check';
import { ToastService } from '../../../shared/services/toast.service';
import { EmptyStateComponent } from '../../../shared/ui/empty-state/empty-state.component';
import { IconComponent } from '../../../shared/ui/icon/icon.component';

/** Tipo de un marco ya guardado (las tiras se guardan con orientación vertical). */
export function frameKindOf(f: Pick<FrameItemDto, 'layout' | 'orientation'>): FrameKind {
  if (f.layout === 'STRIP') return 'STRIP';
  return f.orientation === 'LANDSCAPE' ? 'LANDSCAPE' : 'PORTRAIT';
}

interface PendingUpload {
  file: File;
  name: string;
  check: FrameCheck;
}

/**
 * Pestaña "Marcos" de la página del evento. El dueño sube aquí los marcos de
 * Canva (se validan antes de subir y se ven sobre una foto de ejemplo) y ve qué
 * falta: sin marco de una orientación, los invitados no pueden imprimir esas fotos.
 * El operador solo los ve.
 */
@Component({
  selector: 'app-event-frames-tab',
  standalone: true,
  imports: [FormsModule, RouterLink, EmptyStateComponent, IconComponent],
  template: `
    <div class="space-y-5">
      <!-- Qué necesita el evento -->
      <section class="grid gap-3 sm:grid-cols-3" aria-label="Marcos necesarios">
        @for (need of needs(); track need.kind) {
          <div class="rounded-xl border p-4 flex items-start gap-3"
            [class]="need.count ? 'border-border bg-card' : 'border-amber-500/40 bg-amber-500/5'">
            <span class="w-9 h-9 rounded-lg grid place-items-center shrink-0"
              [class]="need.count ? 'bg-emerald-500/10 text-emerald-400' : 'bg-amber-500/10 text-amber-400'">
              <app-icon [name]="need.count ? 'check' : 'alert'" class="w-4.5 h-4.5" />
            </span>
            <div class="min-w-0">
              <p class="text-sm font-bold text-foreground">{{ need.label }}</p>
              <p class="text-xs text-muted-foreground">
                @if (need.count) {
                  {{ need.count }} {{ need.count === 1 ? 'marco' : 'marcos' }}
                } @else {
                  {{ need.missing }}
                }
              </p>
            </div>
          </div>
        }
      </section>

      @if (canEdit()) {
        <div class="flex flex-wrap items-center gap-2">
          <input #fileInput type="file" accept="image/png" class="hidden" (change)="onFile($event)" />
          <button type="button" class="ui-btn-primary" (click)="fileInput.click()" [disabled]="busy()">
            <app-icon name="upload" class="w-3.5 h-3.5" />
            <span>Subir marco de Canva</span>
          </button>
          @if (libraryAvailable().length) {
            <button type="button" class="ui-btn-secondary" (click)="showLibrary.set(!showLibrary())" [attr.aria-expanded]="showLibrary()">
              <app-icon name="grid" class="w-3.5 h-3.5" />
              <span>Usar uno de la biblioteca</span>
            </button>
          }
          <a routerLink="/dashboard/guia-marcos" class="ui-btn-secondary">
            <app-icon name="help" class="w-3.5 h-3.5" />
            <span>Cómo diseñarlos en Canva</span>
          </a>
        </div>
      } @else {
        <p class="text-sm text-muted-foreground">Los marcos de este evento los sube el dueño. Si falta alguno, avísale.</p>
      }

      <!-- Revisión antes de subir -->
      @if (pending(); as p) {
        <section class="rounded-xl border border-border bg-card p-5 grid gap-5 md:grid-cols-[minmax(0,15rem)_1fr]" aria-label="Revisar marco antes de subir">
          <div class="flex items-center justify-center rounded-lg bg-muted/40 p-3 min-h-48">
            @if (p.check.preview) {
              <img [src]="p.check.preview" alt="Vista previa del marco sobre una foto de ejemplo" class="max-h-80 w-auto rounded shadow-lg" />
            } @else {
              <app-icon name="image" class="w-8 h-8 text-muted-foreground" />
            }
          </div>
          <div class="space-y-4 min-w-0">
            <div>
              <h3 class="font-display text-lg font-bold text-foreground">Revisa el marco</h3>
              <p class="text-sm text-muted-foreground">
                {{ p.check.kind ? specLabel(p.check.kind) : 'Formato no reconocido' }} · {{ p.check.width }} × {{ p.check.height }} px
                @if (p.check.kind === 'STRIP' && p.check.slots.length) { · {{ p.check.slots.length }} fotos }
              </p>
            </div>

            @if (p.check.errors.length) {
              <ul class="space-y-2" role="alert">
                @for (e of p.check.errors; track e.text) {
                  <li class="text-sm text-rose-400 flex gap-2">
                    <app-icon name="x" class="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{{ e.text }} <a [routerLink]="'/dashboard/guia-marcos'" [fragment]="e.guide" class="underline underline-offset-2">Ver cómo</a></span>
                  </li>
                }
              </ul>
            }
            @if (p.check.warnings.length) {
              <ul class="space-y-2">
                @for (w of p.check.warnings; track w.text) {
                  <li class="text-sm text-amber-400 flex gap-2">
                    <app-icon name="alert" class="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{{ w.text }} <a [routerLink]="'/dashboard/guia-marcos'" [fragment]="w.guide" class="underline underline-offset-2">Ver cómo</a></span>
                  </li>
                }
              </ul>
            }
            @if (!p.check.errors.length) {
              <p class="text-sm text-muted-foreground">Las siluetas son una foto de ejemplo: lo que se ve tapado, también lo estará en la impresión.</p>
              <label class="block space-y-1.5 max-w-sm">
                <span class="text-xs font-semibold text-foreground">Nombre del marco</span>
                <input type="text" [(ngModel)]="p.name" maxlength="80"
                  class="w-full h-10 px-3 rounded-lg border border-border bg-background text-sm" />
              </label>
            }
            <div class="flex flex-wrap gap-2">
              <button type="button" class="ui-btn-primary" (click)="confirmUpload()" [disabled]="busy() || p.check.errors.length > 0 || !p.name.trim()">
                <app-icon [name]="busy() ? 'refresh' : 'upload'" class="w-3.5 h-3.5" [class.animate-spin]="busy()" />
                <span>{{ busy() ? 'Subiendo…' : 'Subir al evento' }}</span>
              </button>
              <button type="button" class="ui-btn-secondary" (click)="pending.set(null)" [disabled]="busy()">Cancelar</button>
            </div>
          </div>
        </section>
      }

      <!-- Biblioteca -->
      @if (showLibrary() && canEdit()) {
        <section class="rounded-xl border border-border bg-card p-4 space-y-3" aria-label="Biblioteca de marcos">
          <h3 class="text-sm font-bold text-foreground">Biblioteca: marcos de otros eventos</h3>
          <div class="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-8 gap-3">
            @for (f of libraryAvailable(); track f.id) {
              <button type="button" (click)="addFromLibrary(f)" [disabled]="busy()" [attr.aria-label]="'Agregar ' + f.name"
                class="group text-left space-y-1 cursor-pointer disabled:opacity-50">
                <span class="block rounded-lg border border-border bg-muted/40 overflow-hidden"
                  [class]="kindAspect(f)">
                  <img [src]="f.previewImage" alt="" class="w-full h-full object-contain" loading="lazy" />
                </span>
                <span class="block text-[11px] text-muted-foreground truncate group-hover:text-foreground">{{ f.name }}</span>
              </button>
            }
          </div>
        </section>
      }

      <!-- Marcos del evento -->
      @if (loading()) {
        <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          @for (i of [1, 2, 3, 4]; track i) {
            <div class="aspect-[2/3] rounded-xl bg-muted animate-pulse motion-reduce:animate-none"></div>
          }
        </div>
      } @else if (!frames().length) {
        <div class="surface">
          <app-empty-state icon="image" title="Este evento no tiene marcos"
            description="Sin marcos los invitados pueden guardar fotos en el álbum, pero no imprimirlas." />
        </div>
      } @else {
        @for (group of groups(); track group.kind) {
          @if (group.frames.length) {
            <section class="space-y-2" [attr.aria-label]="group.label">
              <h3 class="text-sm font-bold text-foreground">{{ group.label }}</h3>
              <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                @for (f of group.frames; track f.id) {
                  <figure class="rounded-xl border border-border bg-card p-2 space-y-2">
                    <div class="rounded-lg bg-muted/40 overflow-hidden" [class]="kindAspect(f)">
                      <img [src]="f.previewImage" [alt]="f.name" class="w-full h-full object-contain" loading="lazy" />
                    </div>
                    <figcaption class="flex items-center gap-1.5">
                      <span class="flex-1 min-w-0 text-xs font-semibold text-foreground truncate">{{ f.name }}</span>
                      @if (f.slots?.length) {
                        <span class="text-[10px] text-muted-foreground tabular-nums shrink-0">{{ f.slots!.length }} fotos</span>
                      }
                      @if (canEdit()) {
                        <button type="button" (click)="remove(f)" [disabled]="busy()" [attr.aria-label]="'Quitar ' + f.name + ' del evento'"
                          class="w-7 h-7 rounded-md grid place-items-center text-muted-foreground hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer">
                          <app-icon name="trash" class="w-3.5 h-3.5" />
                        </button>
                      }
                    </figcaption>
                  </figure>
                }
              </div>
            </section>
          }
        }
      }
    </div>
  `,
})
export class EventFramesTabComponent {
  private readonly _frames = inject(FramesService);
  private readonly _toast = inject(ToastService);

  readonly eventId = input.required<string>();
  readonly stripsEnabled = input(false);
  readonly canEdit = input(false);
  /** Avisa a la página cuántos marcos de cada tipo hay (para el aviso del encabezado). */
  readonly changed = output<FrameItemDto[]>();

  protected readonly frames = signal<FrameItemDto[]>([]);
  protected readonly library = signal<FrameItemDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly pending = signal<PendingUpload | null>(null);
  protected readonly showLibrary = signal(false);

  protected readonly groups = computed(() =>
    (['PORTRAIT', 'LANDSCAPE', 'STRIP'] as FrameKind[]).map((kind) => ({
      kind,
      label: kind === 'PORTRAIT' ? 'Verticales' : kind === 'LANDSCAPE' ? 'Horizontales' : 'Tiras de fotos',
      frames: this.frames().filter((f) => frameKindOf(f) === kind),
    }))
  );

  protected readonly needs = computed(() => {
    const count = (k: FrameKind) => this.frames().filter((f) => frameKindOf(f) === k).length;
    const list = [
      { kind: 'PORTRAIT', label: 'Fotos verticales', count: count('PORTRAIT'), missing: 'Falta: las fotos verticales no se podrán imprimir' },
      { kind: 'LANDSCAPE', label: 'Fotos horizontales', count: count('LANDSCAPE'), missing: 'Falta: las fotos horizontales no se podrán imprimir' },
    ];
    if (this.stripsEnabled()) {
      list.push({ kind: 'STRIP', label: 'Tiras de fotos', count: count('STRIP'), missing: 'Falta: los invitados no verán la opción de tira' });
    }
    return list;
  });

  protected readonly libraryAvailable = computed(() => {
    const assigned = new Set(this.frames().map((f) => f.id));
    return this.library().filter((f) => !assigned.has(f.id) && (this.stripsEnabled() || f.layout !== 'STRIP'));
  });

  constructor() {
    queueMicrotask(() => void this.load());
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const [frames, library] = await Promise.all([
        firstValueFrom(this._frames.findByEvent(this.eventId())),
        this.canEdit() ? firstValueFrom(this._frames.findAll(true, true)).catch(() => []) : Promise.resolve([]),
      ]);
      this.frames.set(frames);
      this.library.set(library);
      this.changed.emit(frames);
    } catch (e: any) {
      this._toast.error('No se pudieron cargar los marcos', e?.message || 'Intenta de nuevo.');
    } finally {
      this.loading.set(false);
    }
  }

  protected specLabel(kind: FrameKind): string {
    return FRAME_SPECS[kind].label;
  }

  protected kindAspect(f: FrameItemDto): string {
    const k = frameKindOf(f);
    return k === 'LANDSCAPE' ? 'aspect-[3/2]' : k === 'STRIP' ? 'aspect-[1/3] max-h-56 mx-auto' : 'aspect-[2/3]';
  }

  protected async onFile(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const check = await checkFrameFile(file);
    this.pending.set({ file, check, name: file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim().slice(0, 80) });
  }

  protected async confirmUpload(): Promise<void> {
    const p = this.pending();
    if (!p || p.check.errors.length || !p.check.kind) return;
    const kind = p.check.kind;
    if (kind === 'STRIP' && !this.stripsEnabled()) {
      this._toast.info('Tiras desactivadas', 'El marco se guarda, pero los invitados verán tiras solo si activas "Ofrecer tiras de fotos" en el evento.');
    }
    this.busy.set(true);
    try {
      const created = await firstValueFrom(
        this._frames.createFrame({
          name: p.name.trim(),
          fileOrBase64: p.file,
          orientation: kind === 'LANDSCAPE' ? 'LANDSCAPE' : 'PORTRAIT',
          layout: kind === 'STRIP' ? 'STRIP' : 'SINGLE',
          slots: kind === 'STRIP' ? p.check.slots : null,
          active: true,
        })
      );
      await this.saveAssignment([...this.frames(), created]);
      this.pending.set(null);
      this._toast.success('Marco subido', `"${created.name}" ya está disponible para los invitados.`);
    } catch (e: any) {
      this._toast.error('No se pudo subir el marco', e?.message || 'Intenta de nuevo.');
    } finally {
      this.busy.set(false);
    }
  }

  protected async addFromLibrary(f: FrameItemDto): Promise<void> {
    this.busy.set(true);
    try {
      await this.saveAssignment([...this.frames(), f]);
      this._toast.success('Marco agregado', `"${f.name}" ya está en el evento.`);
    } catch (e: any) {
      this._toast.error('No se pudo agregar', e?.message || 'Intenta de nuevo.');
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(f: FrameItemDto): Promise<void> {
    if (!confirm(`¿Quitar "${f.name}" de este evento? Sigue en la biblioteca.`)) return;
    this.busy.set(true);
    try {
      await this.saveAssignment(this.frames().filter((x) => x.id !== f.id));
      this._toast.success('Marco quitado', `"${f.name}" ya no aparece a los invitados.`);
    } catch (e: any) {
      this._toast.error('No se pudo quitar', e?.message || 'Intenta de nuevo.');
    } finally {
      this.busy.set(false);
    }
  }

  private async saveAssignment(list: FrameItemDto[]): Promise<void> {
    await firstValueFrom(this._frames.assignFramesToEvent(this.eventId(), list.map((f) => f.id)));
    this.frames.set(list);
    this.changed.emit(list);
  }
}
