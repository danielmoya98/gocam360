import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { ToastService } from '../../shared/services/toast.service';
import { BackupFile, ServerService, ServerSettings, formatBytes } from '../../core/services/server.service';

/** Lo que se edita en el formulario (el destino externo va separado en servicio + carpeta). */
interface BackupForm {
  enabled: boolean;
  time: string;
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
  offsite: boolean;
  remote: string;
  folder: string;
  includeFiles: boolean;
}

const KIND_LABEL: Record<string, string> = { daily: 'Diario', weekly: 'Semanal', monthly: 'Mensual' };

/**
 * Respaldos del servidor propio: cuándo se hacen, cuántos se guardan y a dónde se copian.
 * Escribe en public.server_settings; el servicio `backup` lo lee cada minuto (config-sync.sh).
 */
@Component({
  selector: 'app-backup-settings',
  standalone: true,
  imports: [FormsModule, DatePipe, IconComponent],
  template: `
    <section class="p-5 rounded-xl border border-border/80 bg-popover-solid text-popover-foreground space-y-5" aria-labelledby="backup-title">
      <header class="border-b border-border/60 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <app-icon name="history" class="w-4 h-4 text-brand" />
          <div>
            <h3 id="backup-title" class="text-sm font-bold text-foreground">Respaldos</h3>
            <p class="text-[11px] text-muted-foreground">Copia de la base de datos: eventos, invitados, pedidos y cuentas.</p>
          </div>
        </div>
        <div class="flex items-center gap-2">
          @if (status(); as st) {
            <span class="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[11px] font-semibold whitespace-nowrap" [class]="st.cls">
              <span class="w-1.5 h-1.5 rounded-full bg-current" [class.animate-pulse]="st.pulse"></span>{{ st.text }}
            </span>
          }
          <button type="button" (click)="backupNow()" [disabled]="!settings() || requesting() || running()"
            class="h-8 px-3 rounded-lg border border-border hover:bg-muted text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap">
            <app-icon name="refresh" class="w-3.5 h-3.5" [class.animate-spin]="running() || requesting()" />
            {{ running() ? 'Respaldando…' : 'Respaldar ahora' }}
          </button>
        </div>
      </header>

      @if (loadError()) {
        <p class="text-xs text-rose-400">{{ loadError() }}</p>
      } @else if (!settings()) {
        <div class="h-40 rounded-lg bg-muted/30 animate-pulse motion-reduce:animate-none" aria-busy="true" aria-label="Cargando respaldos"></div>
      } @else {
        <form class="space-y-5 text-xs" (ngSubmit)="save()">
          <!-- Cuándo -->
          <fieldset class="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-4 items-start">
            <legend class="sr-only">Cuándo se respalda</legend>
            <label class="flex items-start gap-3 cursor-pointer">
              <input type="checkbox" name="enabled" class="mt-0.5 w-4 h-4 accent-[var(--brand)]" [(ngModel)]="model.enabled" />
              <span>
                <span class="block font-bold text-foreground">Respaldo automático cada día</span>
                <span class="block text-[11px] text-muted-foreground">Si lo apagas, solo se respalda cuando pulses "Respaldar ahora".</span>
              </span>
            </label>
            <label class="space-y-1 block">
              <span class="font-bold text-foreground block">Hora</span>
              <input type="time" name="time" required [(ngModel)]="model.time" [disabled]="!model.enabled"
                class="h-9 px-2.5 rounded-lg border border-border bg-card text-foreground tabular-nums disabled:opacity-50" />
              <span class="block text-[10px] text-muted-foreground">Hora del servidor ({{ timezone() }}). Elige una hora sin eventos.</span>
            </label>
          </fieldset>

          <!-- Cuántos -->
          <fieldset class="space-y-2">
            <legend class="font-bold text-foreground">Cuántas copias se guardan</legend>
            <div class="grid grid-cols-3 gap-3">
              <label class="space-y-1 block">
                <span class="text-[11px] text-muted-foreground block">Últimos días</span>
                <input type="number" name="keepDaily" min="1" max="60" required [(ngModel)]="model.keepDaily"
                  class="w-full h-9 px-2.5 rounded-lg border border-border bg-card text-foreground tabular-nums" />
              </label>
              <label class="space-y-1 block">
                <span class="text-[11px] text-muted-foreground block">Semanas (domingos)</span>
                <input type="number" name="keepWeekly" min="0" max="52" required [(ngModel)]="model.keepWeekly"
                  class="w-full h-9 px-2.5 rounded-lg border border-border bg-card text-foreground tabular-nums" />
              </label>
              <label class="space-y-1 block">
                <span class="text-[11px] text-muted-foreground block">Meses (día 1)</span>
                <input type="number" name="keepMonthly" min="0" max="36" required [(ngModel)]="model.keepMonthly"
                  class="w-full h-9 px-2.5 rounded-lg border border-border bg-card text-foreground tabular-nums" />
              </label>
            </div>
            <p class="text-[10px] text-muted-foreground">
              Con estos valores puedes volver hasta {{ reach() }} atrás. Cada copia pesa ≈ {{ avgSize() }}.
            </p>
          </fieldset>

          <!-- Dónde -->
          <fieldset class="space-y-3 p-4 rounded-xl bg-muted/30 border border-border/60">
            <legend class="sr-only">Dónde se guarda</legend>
            <label class="flex items-start gap-3 cursor-pointer">
              <input type="checkbox" name="offsite" class="mt-0.5 w-4 h-4 accent-[var(--brand)]" [(ngModel)]="model.offsite" />
              <span>
                <span class="block font-bold text-foreground">Guardar también fuera del servidor</span>
                <span class="block text-[11px] text-muted-foreground">
                  Siempre queda una copia en el disco del VPS. Si el VPS se pierde, solo te salva la copia de afuera (Google Drive, Backblaze, otro servidor…).
                </span>
              </span>
            </label>

            @if (model.offsite) {
              @if (remotes().length === 0) {
                <div class="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200 space-y-1">
                  <p class="font-semibold">Todavía no hay ningún destino conectado.</p>
                  <p>Se conecta una sola vez en el VPS (pide permiso a tu cuenta de Drive, B2, etc.):</p>
                  <code class="block font-mono text-[10px] bg-black/30 rounded px-2 py-1">docker exec -it gocam360-backup rclone config</code>
                  <p>Al volver aquí aparecerá en la lista.</p>
                </div>
              } @else {
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label class="space-y-1 block">
                    <span class="font-bold text-foreground block">Destino</span>
                    <select name="remote" required [(ngModel)]="model.remote"
                      class="w-full h-9 px-2.5 rounded-lg border border-border bg-card text-foreground">
                      @for (r of remotes(); track r) {
                        <option [value]="r">{{ r }}</option>
                      }
                    </select>
                  </label>
                  <label class="space-y-1 block">
                    <span class="font-bold text-foreground block">Carpeta</span>
                    <input type="text" name="folder" maxlength="150" [(ngModel)]="model.folder"
                      placeholder="gocam360-respaldos"
                      class="w-full h-9 px-2.5 rounded-lg border border-border bg-card text-foreground" />
                  </label>
                </div>
                <label class="flex items-start gap-3 cursor-pointer">
                  <input type="checkbox" name="includeFiles" class="mt-0.5 w-4 h-4 accent-[var(--brand)]" [(ngModel)]="model.includeFiles" />
                  <span>
                    <span class="block font-semibold text-foreground">Copiar también fotos y marcos</span>
                    <span class="block text-[11px] text-muted-foreground">Solo se suben los archivos nuevos. Ocupa más espacio en el destino.</span>
                  </span>
                </label>
              }
            }
          </fieldset>

          <div class="flex justify-end">
            <button type="submit" [disabled]="saving()"
              class="h-9 px-4 rounded-lg bg-brand text-white font-semibold text-xs hover:brightness-110 transition disabled:opacity-50 cursor-pointer">
              {{ saving() ? 'Guardando…' : 'Guardar respaldos' }}
            </button>
          </div>
        </form>

        <!-- Copias guardadas -->
        <div class="space-y-2">
          <h4 class="text-xs font-bold text-foreground">Copias en el servidor</h4>
          @if (files().length === 0) {
            <p class="text-[11px] text-muted-foreground">Todavía no hay copias. Pulsa "Respaldar ahora" para hacer la primera.</p>
          } @else {
            <ul class="divide-y divide-border/50 rounded-lg border border-border/60 text-[11px]">
              @for (f of files(); track f.name) {
                <li class="flex items-center justify-between gap-3 px-3 py-2">
                  <span class="flex items-center gap-2 min-w-0">
                    <span class="px-1.5 py-0.5 rounded bg-muted text-[10px] font-semibold">{{ kindLabel(f) }}</span>
                    <span class="truncate text-foreground">{{ f.at | date: 'EEE d MMM, HH:mm' }}</span>
                  </span>
                  <span class="tabular-nums text-muted-foreground">{{ size(f.bytes) }}</span>
                </li>
              }
            </ul>
          }
          <p class="text-[10px] text-muted-foreground">
            Para volver a una copia, en el VPS: <code class="font-mono">node infra/scripts/restore.mjs ultimo --yes</code>
            (o el nombre de la copia en lugar de <code class="font-mono">ultimo</code>). La restauración reemplaza los datos actuales.
          </p>
        </div>
      }
    </section>
  `,
})
export class BackupSettingsComponent {
  private readonly _server = inject(ServerService);
  private readonly _toast = inject(ToastService);

  protected readonly settings = signal<ServerSettings | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly requesting = signal(false);

  protected model: BackupForm = {
    enabled: true, time: '03:30', keepDaily: 7, keepWeekly: 4, keepMonthly: 3,
    offsite: false, remote: '', folder: 'gocam360-respaldos', includeFiles: false,
  };

  protected readonly running = computed(() => !!this.settings()?.backup_status?.running);
  protected readonly remotes = computed(() => this.settings()?.backup_status?.remotes ?? []);
  protected readonly timezone = computed(() => this.settings()?.backup_status?.timezone ?? 'zona del servidor');
  protected readonly files = computed(() => (this.settings()?.backup_status?.files ?? []).slice(0, 10));

  protected readonly avgSize = computed(() => {
    const f = this.files();
    return f.length ? formatBytes(f.reduce((s, x) => s + x.bytes, 0) / f.length) : '—';
  });

  protected readonly status = computed(() => {
    const s = this.settings();
    if (!s) return null;
    const st = s.backup_status ?? {};
    if (st.running) return { text: 'Respaldando…', cls: 'border-brand/40 bg-brand/10 text-brand', pulse: true };
    if (st.last?.status === 'error') return { text: 'El último respaldo falló', cls: 'border-rose-500/40 bg-rose-500/10 text-rose-400', pulse: true };
    if (st.last?.at) {
      const hours = (Date.now() - new Date(st.last.at).getTime()) / 3_600_000;
      const ago = hours < 1 ? `hace ${Math.max(1, Math.round(hours * 60))} min` : hours < 48 ? `hace ${Math.round(hours)} h` : `hace ${Math.round(hours / 24)} días`;
      const late = s.backup_enabled && hours > 26;
      return {
        text: `Último respaldo ${ago}`,
        cls: late ? 'border-amber-500/40 bg-amber-500/10 text-amber-400' : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400',
        pulse: late,
      };
    }
    return { text: 'Sin respaldos todavía', cls: 'border-amber-500/40 bg-amber-500/10 text-amber-400', pulse: false };
  });

  private _poll: ReturnType<typeof setInterval> | null = null;

  constructor() {
    void this.load();
    inject(DestroyRef).onDestroy(() => this.stopPolling());
  }

  protected reach(): string {
    const { keepDaily, keepWeekly, keepMonthly } = this.model;
    if (keepMonthly > 0) return `${keepMonthly} ${keepMonthly === 1 ? 'mes' : 'meses'}`;
    if (keepWeekly > 0) return `${keepWeekly} ${keepWeekly === 1 ? 'semana' : 'semanas'}`;
    return `${keepDaily} ${keepDaily === 1 ? 'día' : 'días'}`;
  }

  protected kindLabel(f: BackupFile): string {
    return KIND_LABEL[f.kind] ?? f.kind;
  }

  protected size(bytes: number): string {
    return formatBytes(bytes);
  }

  private async load(): Promise<void> {
    try {
      this.apply(await this._server.settings());
      this.loadError.set(null);
    } catch (e) {
      this.loadError.set(`No se pudo leer la configuración de respaldos: ${(e as Error).message}`);
    }
  }

  /** Copia la fila al formulario, salvo que solo estemos refrescando el estado. */
  private apply(s: ServerSettings, statusOnly = false): void {
    this.settings.set(s);
    if (statusOnly) return;
    const [remote, ...rest] = (s.backup_offsite_remote ?? '').split(':');
    const remotes = s.backup_status?.remotes ?? [];
    this.model = {
      enabled: s.backup_enabled,
      time: s.backup_time,
      keepDaily: s.backup_keep_daily,
      keepWeekly: s.backup_keep_weekly,
      keepMonthly: s.backup_keep_monthly,
      offsite: s.backup_offsite_enabled,
      remote: remote ? `${remote}:` : (remotes[0] ?? ''),
      folder: remote ? rest.join(':') : 'gocam360-respaldos',
      includeFiles: s.backup_include_files,
    };
  }

  protected async save(): Promise<void> {
    const m = this.model;
    if (!/^\d{2}:\d{2}$/.test(m.time)) {
      this._toast.error('Hora no válida', 'Usa el formato HH:MM.');
      return;
    }
    if (m.offsite && this.remotes().length > 0 && !m.remote) {
      this._toast.error('Falta el destino', 'Elige a dónde se copian los respaldos.');
      return;
    }
    const folder = m.folder.trim().replace(/^\/+/, '');
    if (!/^[A-Za-z0-9_./-]*$/.test(folder)) {
      this._toast.error('Carpeta no válida', 'Usa solo letras, números, guiones, puntos y barras.');
      return;
    }
    this.saving.set(true);
    try {
      const remoteName = m.remote.replace(/:$/, '');
      const saved = await this._server.update({
        backup_enabled: m.enabled,
        backup_time: m.time,
        backup_keep_daily: m.keepDaily,
        backup_keep_weekly: m.keepWeekly,
        backup_keep_monthly: m.keepMonthly,
        backup_offsite_enabled: m.offsite && !!remoteName,
        backup_offsite_remote: remoteName ? `${remoteName}:${folder}` : null,
        backup_include_files: m.includeFiles,
      });
      this.apply(saved);
      this._toast.success('Respaldos guardados', 'El servidor aplica los cambios en menos de un minuto.');
    } catch (e) {
      this._toast.error('No se pudo guardar', (e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }

  protected async backupNow(): Promise<void> {
    this.requesting.set(true);
    try {
      this.apply(await this._server.requestBackup(), true);
      this._toast.info('Respaldo pedido', 'Empieza en menos de un minuto. Puedes seguir usando el panel.');
      this.startPolling();
    } catch (e) {
      this._toast.error('No se pudo pedir el respaldo', (e as Error).message);
      this.requesting.set(false);
    }
  }

  /** Sigue el estado hasta que el respaldo pedido termine (máx. 15 min). */
  private startPolling(): void {
    this.stopPolling();
    const requestedAt = Date.now();
    let sawRunning = false;
    this._poll = setInterval(async () => {
      try {
        const s = await this._server.settings();
        this.apply(s, true);
        const st = s.backup_status ?? {};
        if (st.running) sawRunning = true;
        const finished = st.last?.at && new Date(st.last.at).getTime() >= requestedAt - 5_000;
        if ((!st.running && (sawRunning || finished)) || Date.now() - requestedAt > 15 * 60_000) {
          this.stopPolling();
          this.requesting.set(false);
          if (st.last?.status === 'error') this._toast.error('El respaldo falló', st.last.message ?? 'Revisa los registros del servicio de respaldos.');
          else if (finished) this._toast.success('Respaldo listo', `Copia guardada (${st.last?.size ?? ''}).`);
        }
      } catch {
        /* reintenta en la próxima vuelta */
      }
    }, 5_000);
  }

  private stopPolling(): void {
    if (this._poll) clearInterval(this._poll);
    this._poll = null;
  }
}
