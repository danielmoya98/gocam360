import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ContainerMetrics,
  ServerHealth,
  ServerService,
  formatBytes,
  formatDuration,
} from '../../../core/services/server.service';

type Level = 'ok' | 'warn' | 'bad';

/** Qué es cada servicio del stack, en palabras del negocio. */
const SERVICES: Record<string, { name: string; what: string; core: boolean }> = {
  caddy: { name: 'Entrada web', what: 'Recibe las visitas con HTTPS y las reparte.', core: true },
  db: { name: 'Base de datos', what: 'Eventos, invitados, pedidos de impresión y cuentas.', core: true },
  auth: { name: 'Inicio de sesión', what: 'Cuentas del panel y sesiones de los invitados.', core: true },
  rest: { name: 'API de datos', what: 'Por aquí el panel y la app del invitado leen y guardan.', core: true },
  realtime: { name: 'Tiempo real', what: 'Muro en vivo y cola de impresión sin recargar.', core: true },
  storage: { name: 'Archivos', what: 'Fotos, marcos y logos.', core: true },
  media: { name: 'Impresión', what: 'Arma las impresiones 10x15 y las tiras de fotos.', core: true },
  imgproxy: { name: 'Miniaturas', what: 'Versiones livianas de las fotos para que carguen rápido.', core: true },
  functions: { name: 'Funciones', what: 'WhatsApp, ZIP del álbum, limpieza y enlaces de contraseña.', core: true },
  'api-gw': { name: 'Puerta de la API', what: 'Controla quién entra a la API.', core: true },
  kong: { name: 'Puerta de la API', what: 'Controla quién entra a la API.', core: true },
  supavisor: { name: 'Conexiones a la base', what: 'Reparte las conexiones a la base de datos.', core: true },
  backup: { name: 'Respaldos', what: 'Copia diaria de la base de datos.', core: true },
  monitor: { name: 'Monitor', what: 'Toma estas medidas cada minuto.', core: false },
  meta: { name: 'Administración de la base', what: 'Lo usa Studio.', core: false },
  studio: { name: 'Studio', what: 'Consola técnica de la base (solo soporte).', core: false },
};

@Component({
  selector: 'app-server-health',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    @if (showServer()) {
      <section class="rounded-xl border border-border bg-card p-5 space-y-5" aria-labelledby="server-title">
        <header class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 id="server-title" class="font-display text-base font-bold">Servidor</h3>
            <p class="text-xs text-muted-foreground">
              @if (h()?.takenAt) {
                Cómo está el VPS ahora · medido hace {{ age() }}
              } @else {
                Estado del VPS donde corre el sistema
              }
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            @if (backupChip(); as b) {
              <a routerLink="/dashboard/settings" fragment="respaldos"
                class="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[11px] font-semibold"
                [class]="chip(b.level)">
                <span class="w-1.5 h-1.5 rounded-full bg-current"></span>{{ b.text }}
              </a>
            }
            <span class="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[11px] font-semibold" [class]="chip(overall().level)">
              <span class="w-1.5 h-1.5 rounded-full bg-current" [class.animate-pulse]="overall().level !== 'ok'"></span>{{ overall().text }}
            </span>
          </div>
        </header>

        @if (error()) {
          <p class="text-xs text-rose-400">{{ error() }}</p>
        } @else if (!h()) {
          <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3" aria-busy="true" aria-label="Cargando estado del servidor">
            @for (i of [1, 2, 3, 4]; track i) {
              <div class="h-32 rounded-lg border border-border/70 bg-muted/30 animate-pulse motion-reduce:animate-none"></div>
            }
          </div>
        } @else if (!h()!.host) {
          <div class="rounded-lg border border-dashed border-border p-6 text-center space-y-1">
            <p class="text-sm font-semibold">Todavía no hay medidas</p>
            <p class="text-xs text-muted-foreground">El servicio <strong>monitor</strong> manda una medida por minuto. Si no aparece nada en 2 minutos, revisa que esté encendido: <code class="font-mono">docker compose ps monitor</code></p>
          </div>
        } @else {
          @let host = h()!.host!;
          <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <!-- Procesador -->
            <article class="rounded-lg border border-border/70 p-4 space-y-2">
              <div class="flex items-center justify-between">
                <h4 class="text-xs font-semibold text-muted-foreground">Procesador</h4>
                <span class="text-[11px] text-muted-foreground">{{ host.cores }} núcleos</span>
              </div>
              <p class="font-display text-2xl font-bold tabular-nums" [class]="text(level(host.cpuPercent, 70, 90))">{{ host.cpuPercent }} %</p>
              <svg viewBox="0 0 100 24" class="w-full h-6 text-brand" preserveAspectRatio="none" aria-hidden="true">
                <polyline [attr.points]="spark('cpu')" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" />
              </svg>
              <p class="text-[11px] text-muted-foreground leading-snug">Qué tan ocupado está. Lo normal es menos de 70 %; sube al aplicar efectos e imprimir.</p>
            </article>

            <!-- Memoria -->
            <article class="rounded-lg border border-border/70 p-4 space-y-2">
              <div class="flex items-center justify-between">
                <h4 class="text-xs font-semibold text-muted-foreground">Memoria (RAM)</h4>
                <span class="text-[11px] text-muted-foreground">{{ bytes(host.memUsed) }} de {{ bytes(host.memTotal) }}</span>
              </div>
              <p class="font-display text-2xl font-bold tabular-nums" [class]="text(level(host.memUsedPercent, 80, 90))">{{ host.memUsedPercent }} %</p>
              <svg viewBox="0 0 100 24" class="w-full h-6 text-brand" preserveAspectRatio="none" aria-hidden="true">
                <polyline [attr.points]="spark('mem')" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" />
              </svg>
              <p class="text-[11px] text-muted-foreground leading-snug">Lo que usan los programas encendidos. Arriba de 90 % todo se pone lento.</p>
            </article>

            <!-- Disco -->
            <article class="rounded-lg border border-border/70 p-4 space-y-2">
              <div class="flex items-center justify-between">
                <h4 class="text-xs font-semibold text-muted-foreground">Disco</h4>
                <span class="text-[11px] text-muted-foreground">libres {{ bytes(host.diskFree) }}</span>
              </div>
              <p class="font-display text-2xl font-bold tabular-nums" [class]="text(level(host.diskUsedPercent, 70, 85))">{{ host.diskUsedPercent }} %</p>
              <div class="h-1.5 rounded-full bg-muted overflow-hidden" aria-hidden="true">
                <div class="h-full rounded-full" [class]="bar(level(host.diskUsedPercent, 70, 85))" [style.width.%]="host.diskUsedPercent"></div>
              </div>
              <p class="text-[11px] text-muted-foreground leading-snug">{{ bytes(host.diskUsed) }} de {{ bytes(host.diskTotal) }}: fotos, respaldos y el sistema.</p>
            </article>

            <!-- Encendido -->
            <article class="rounded-lg border border-border/70 p-4 space-y-2">
              <div class="flex items-center justify-between">
                <h4 class="text-xs font-semibold text-muted-foreground">Encendido hace</h4>
                <span class="text-[11px] text-muted-foreground" title="Carga promedio de 1, 5 y 15 minutos">carga {{ host.load1 }}</span>
              </div>
              <p class="font-display text-2xl font-bold tabular-nums">{{ duration(host.uptimeSeconds) }}</p>
              <p class="text-[11px] text-muted-foreground leading-snug">Tiempo desde el último reinicio del servidor. "Carga" cerca o por encima de {{ host.cores }} significa que hay trabajo en cola.</p>
            </article>
          </div>

          <!-- Base de datos -->
          @let db = h()!.database;
          <article class="rounded-lg border border-border/70 p-4 grid gap-4 md:grid-cols-[1fr_2fr]">
            <div class="space-y-1">
              <h4 class="text-xs font-semibold text-muted-foreground">Base de datos</h4>
              <p class="font-display text-2xl font-bold tabular-nums">{{ bytes(db.sizeBytes) }}</p>
              <p class="text-[11px] text-muted-foreground">Datos de eventos, invitados y pedidos (las fotos van aparte, en Almacenamiento).</p>
            </div>
            <div class="space-y-2">
              <div class="flex items-baseline justify-between gap-2">
                <h4 class="text-xs font-semibold text-muted-foreground">Conexiones a la base de datos</h4>
                <span class="text-xs tabular-nums"><strong>{{ db.connectionsTotal }}</strong> de {{ db.connectionsMax }} posibles</span>
              </div>
              <div class="h-2 rounded-full bg-muted overflow-hidden flex" aria-hidden="true">
                <div class="h-full bg-brand" [style.width.%]="pct(db.connectionsActive, db.connectionsMax)"></div>
                <div class="h-full bg-brand/40" [style.width.%]="pct(db.connectionsIdle, db.connectionsMax)"></div>
              </div>
              <p class="text-[11px] text-muted-foreground leading-snug">
                Son los "canales" que los servicios mantienen abiertos con la base.
                <strong class="text-foreground">{{ db.connectionsActive }} trabajando</strong> ahora y
                <strong class="text-foreground">{{ db.connectionsIdle }} en espera</strong>, listas para usarse.
                Es normal tener varias abiertas aunque nadie esté usando el panel; solo preocupa si el total se acerca al máximo.
              </p>
            </div>
          </article>

          <!-- Servicios -->
          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <h4 class="text-xs font-semibold text-muted-foreground">Servicios ({{ okCount() }} de {{ coreServices().length }} funcionando)</h4>
              <button type="button" class="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer" (click)="showAll.update(v => !v)">
                {{ showAll() ? 'Ver solo los principales' : 'Ver todos' }}
              </button>
            </div>
            <div class="overflow-x-auto rounded-lg border border-border/70">
              <table class="w-full text-xs">
                <thead class="text-[11px] text-muted-foreground bg-muted/40">
                  <tr>
                    <th scope="col" class="text-left font-medium px-3 py-2">Servicio</th>
                    <th scope="col" class="text-left font-medium px-3 py-2">Estado</th>
                    <th scope="col" class="text-right font-medium px-3 py-2">RAM</th>
                    <th scope="col" class="text-right font-medium px-3 py-2">CPU</th>
                    <th scope="col" class="text-right font-medium px-3 py-2 hidden md:table-cell">Encendido</th>
                  </tr>
                </thead>
                <tbody>
                  @for (c of visibleServices(); track c.service) {
                    <tr class="border-t border-border/50">
                      <td class="px-3 py-2">
                        <p class="font-semibold text-foreground">{{ info(c).name }}</p>
                        <p class="text-[11px] text-muted-foreground">{{ info(c).what }}</p>
                      </td>
                      <td class="px-3 py-2">
                        <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap" [class]="chip(state(c).level)">
                          <span class="w-1.5 h-1.5 rounded-full bg-current"></span>{{ state(c).text }}
                        </span>
                        @if ((c.restarts ?? 0) > 0) {
                          <p class="text-[10px] text-amber-400 mt-0.5">{{ c.restarts }} reinicio(s)</p>
                        }
                      </td>
                      <td class="px-3 py-2 text-right tabular-nums">{{ c.memBytes != null ? bytes(c.memBytes, 0) : '—' }}</td>
                      <td class="px-3 py-2 text-right tabular-nums">{{ c.cpuPercent != null ? c.cpuPercent + ' %' : '—' }}</td>
                      <td class="px-3 py-2 text-right tabular-nums text-muted-foreground hidden md:table-cell">{{ since(c.startedAt) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        }
      </section>
    }

    @if (showStorage() && h(); as health) {
      <section class="rounded-xl border border-border bg-card p-5 space-y-4" aria-labelledby="storage-title">
        <header>
          <h3 id="storage-title" class="font-display text-base font-bold">Almacenamiento</h3>
          <p class="text-xs text-muted-foreground">Las fotos se guardan en el disco del servidor. Las galerías vencidas se borran solas cada noche a las 04:00.</p>
        </header>
        <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
          <article class="rounded-lg border border-border/70 p-4 space-y-1">
            <h4 class="text-xs font-semibold text-muted-foreground">Fotos y marcos</h4>
            <p class="font-display text-2xl font-bold tabular-nums">{{ bytes(health.storage.bytes) }}</p>
            <p class="text-[11px] text-muted-foreground">{{ health.storage.files }} archivos</p>
          </article>
          <article class="rounded-lg border border-border/70 p-4 space-y-1">
            <h4 class="text-xs font-semibold text-muted-foreground">Respaldos en el servidor</h4>
            <p class="font-display text-2xl font-bold tabular-nums">{{ bytes(health.host?.backupsBytes) }}</p>
            <p class="text-[11px] text-muted-foreground">{{ health.backup.status.files?.length ?? 0 }} copias de la base de datos</p>
          </article>
          <article class="rounded-lg border border-border/70 p-4 space-y-1">
            <h4 class="text-xs font-semibold text-muted-foreground">Espacio libre en disco</h4>
            <p class="font-display text-2xl font-bold tabular-nums">{{ bytes(health.host?.diskFree) }}</p>
            <p class="text-[11px] text-muted-foreground">≈ {{ photosLeft() }} fotos más (a 1,5 MB cada una)</p>
          </article>
        </div>
        @if (health.storage.topEvents.length) {
          <div class="space-y-2">
            <h4 class="text-xs font-semibold text-muted-foreground">Eventos que más ocupan</h4>
            <ul class="space-y-1.5">
              @for (e of health.storage.topEvents; track e.eventId) {
                <li class="grid grid-cols-[1fr_auto] items-center gap-3 text-xs">
                  <div class="min-w-0">
                    <div class="flex items-center justify-between gap-2">
                      <span class="truncate font-medium">{{ e.name ?? 'Evento borrado' }}</span>
                      <span class="tabular-nums text-muted-foreground shrink-0">{{ e.files }} archivos</span>
                    </div>
                    <div class="h-1.5 mt-1 rounded-full bg-muted overflow-hidden" aria-hidden="true">
                      <div class="h-full rounded-full bg-brand" [style.width.%]="pct(e.bytes, health.storage.topEvents[0].bytes)"></div>
                    </div>
                  </div>
                  <span class="tabular-nums font-semibold w-20 text-right">{{ bytes(e.bytes) }}</span>
                </li>
              }
            </ul>
          </div>
        }
      </section>
    }
  `,
})
export class ServerHealthComponent implements OnInit {
  private readonly _server = inject(ServerService);
  private readonly _destroyRef = inject(DestroyRef);

  readonly showServer = input(true);
  readonly showStorage = input(true);

  protected readonly h = signal<ServerHealth | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly showAll = signal(false);
  private readonly _now = signal(Date.now());

  protected readonly bytes = formatBytes;
  protected readonly duration = formatDuration;

  ngOnInit(): void {
    void this.load();
    const timer = setInterval(() => {
      this._now.set(Date.now());
      if (document.visibilityState === 'visible') void this.load();
    }, 30_000);
    this._destroyRef.onDestroy(() => clearInterval(timer));
  }

  async load(): Promise<void> {
    try {
      this.h.set(await this._server.health());
      this.error.set(null);
    } catch (e) {
      this.error.set(`No se pudo leer el estado del servidor: ${(e as Error).message}`);
    }
  }

  protected readonly age = computed(() => {
    const h = this.h();
    if (!h?.takenAt) return '—';
    return formatDuration((this._now() - new Date(h.takenAt).getTime()) / 1000);
  });

  protected readonly coreServices = computed(() =>
    (this.h()?.containers ?? []).filter((c) => SERVICES[c.service]?.core ?? false),
  );
  protected readonly okCount = computed(() => this.coreServices().filter((c) => this.state(c).level === 'ok').length);
  protected readonly visibleServices = computed(() => {
    const list = this.showAll() ? (this.h()?.containers ?? []) : this.coreServices();
    const rank = { bad: 0, warn: 1, ok: 2 };
    return [...list].sort((a, b) => rank[this.state(a).level] - rank[this.state(b).level] || this.info(a).name.localeCompare(this.info(b).name));
  });

  protected readonly overall = computed((): { level: Level; text: string } => {
    const h = this.h();
    if (!h) return { level: 'warn', text: 'Cargando…' };
    if (!h.host || (h.monitorAgeSeconds ?? 9999) > 180) return { level: 'warn', text: 'Sin medidas recientes' };
    const down = this.coreServices().filter((c) => this.state(c).level === 'bad');
    if (down.length) return { level: 'bad', text: down.length === 1 ? `${this.info(down[0]).name} con problemas` : `${down.length} servicios con problemas` };
    const host = h.host;
    if (host.memUsedPercent >= 90 || host.diskUsedPercent >= 85 || host.cpuPercent >= 90) return { level: 'warn', text: 'Revisar recursos' };
    return { level: 'ok', text: 'Todo en orden' };
  });

  protected readonly backupChip = computed((): { level: Level; text: string } | null => {
    const b = this.h()?.backup;
    if (!b) return null;
    if (!b.enabled) return { level: 'warn', text: 'Respaldos apagados' };
    if (b.status.running) return { level: 'ok', text: 'Respaldo en curso…' };
    const last = b.status.last;
    if (!last?.at) return { level: 'warn', text: 'Sin respaldos todavía' };
    if (last.status === 'error') return { level: 'bad', text: 'Último respaldo falló' };
    const hours = (this._now() - new Date(last.at).getTime()) / 3_600_000;
    if (hours > 26) return { level: 'bad', text: `Respaldo atrasado (${Math.round(hours)} h)` };
    return { level: 'ok', text: `Respaldo hace ${formatDuration(hours * 3600)}` };
  });

  protected readonly photosLeft = computed(() => {
    const free = this.h()?.host?.diskFree ?? 0;
    return Math.floor(free / (1.5 * 1024 * 1024)).toLocaleString('es');
  });

  protected info(c: ContainerMetrics): { name: string; what: string } {
    return SERVICES[c.service] ?? { name: c.service, what: '' };
  }

  protected state(c: ContainerMetrics): { level: Level; text: string } {
    if (c.state === 'restarting') return { level: 'bad', text: 'Reiniciándose' };
    if (c.state !== 'running') return { level: 'bad', text: 'Detenido' };
    if (c.health === 'unhealthy') return { level: 'bad', text: 'Con errores' };
    if (c.health === 'starting') return { level: 'warn', text: 'Arrancando' };
    return { level: 'ok', text: 'Funcionando' };
  }

  protected since(startedAt: string | null | undefined): string {
    if (!startedAt) return '—';
    return formatDuration((this._now() - new Date(startedAt).getTime()) / 1000);
  }

  protected level(v: number, warn: number, bad: number): Level {
    return v >= bad ? 'bad' : v >= warn ? 'warn' : 'ok';
  }
  protected text(l: Level): string {
    return { ok: 'text-foreground', warn: 'text-amber-400', bad: 'text-rose-400' }[l];
  }
  protected bar(l: Level): string {
    return { ok: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-rose-500' }[l];
  }
  protected chip(l: Level): string {
    return {
      ok: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
      warn: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
      bad: 'border-rose-500/30 bg-rose-500/10 text-rose-400',
    }[l];
  }
  protected pct(a: number, b: number): number {
    return b > 0 ? Math.min(100, Math.round((a / b) * 1000) / 10) : 0;
  }

  /** Puntos de la línea de las últimas 24 h (0–100 %). */
  protected spark(key: 'cpu' | 'mem'): string {
    const pts = this.h()?.history ?? [];
    if (pts.length < 2) return '0,23 100,23';
    return pts
      .map((p, i) => `${((i / (pts.length - 1)) * 100).toFixed(1)},${(23 - (Math.min(100, p[key] ?? 0) / 100) * 22).toFixed(1)}`)
      .join(' ');
  }
}
