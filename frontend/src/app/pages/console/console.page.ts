import { Component, computed, DestroyRef, effect, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { RealtimeChannel } from '@supabase/supabase-js';
import { AuthService } from '../../entities/session/auth.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { CloudinaryService } from '../../core/services/cloudinary.service';
import { ToastService } from '../../shared/services/toast.service';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { BrandMarkComponent } from '../../shared/ui/brand-mark/brand-mark.component';
import { ApertureComponent } from '../../shared/ui/aperture/aperture.component';
import { EmptyStateComponent } from '../../shared/ui/empty-state/empty-state.component';
import { EventsService, EventItemResponseDto } from '../events/services/events.service';
import { PrintsService, PrintRequestItemDto, PrintStatus } from '../prints/services/prints.service';
import { ModerationPhotoDto, ModerationService } from '../moderation/services/moderation.service';
import { frameKindOf } from '../events/event-detail/event-frames-tab.component';
import { qrDataUrl } from '../../shared/utils/qr';

/** Un agente cuenta como conectado si mandó su latido hace menos de esto. */
const AGENT_ALIVE_MS = 60_000;

interface PrintAgentRow {
  agent_id: string;
  printer: string | null;
  mode: string | null;
  dry_run: boolean;
  last_error: string | null;
  started_at: string;
  last_seen: string;
}

type ProblemLevel = 'error' | 'warn' | 'info';
interface Problem {
  id: string;
  level: ProblemLevel;
  title: string;
  detail: string;
  action?: { label: string; run: () => void };
}

type QueueTab = 'cola' | 'impresas' | 'canceladas';

/**
 * Consola del operador: una sola pantalla para atender el evento asignado,
 * sin el panel. Estado de la estación (internet, agente de impresión, WhatsApp),
 * cola de impresión con acciones grandes, moderación, accesos rápidos y una
 * lista de problemas detectados con qué hacer en cada caso.
 */
@Component({
  selector: 'app-console-page',
  standalone: true,
  imports: [DatePipe, RouterLink, IconComponent, BrandMarkComponent, ApertureComponent, EmptyStateComponent],
  templateUrl: './console.page.html',
})
export class ConsolePage implements OnInit, OnDestroy {
  private readonly _auth = inject(AuthService);
  private readonly _supabase = inject(SupabaseService);
  private readonly _cloudinary = inject(CloudinaryService);
  private readonly _toast = inject(ToastService);
  private readonly _events = inject(EventsService);
  private readonly _prints = inject(PrintsService);
  private readonly _moderation = inject(ModerationService);
  private readonly _router = inject(Router);
  private readonly _route = inject(ActivatedRoute);

  protected readonly user = this._auth.currentUser;
  protected readonly isSuperAdmin = this._auth.isSuperAdmin;

  protected readonly loading = signal(true);
  protected readonly events = signal<EventItemResponseDto[]>([]);
  protected readonly eventId = signal<string | null>(null);
  protected readonly event = computed(() => this.events().find((e) => e.id === this.eventId()) ?? null);

  protected readonly prints = signal<PrintRequestItemDto[]>([]);
  protected readonly agents = signal<PrintAgentRow[]>([]);
  protected readonly pendingPhotos = signal<ModerationPhotoDto[]>([]);
  protected readonly online = signal(typeof navigator === 'undefined' ? true : navigator.onLine);
  protected readonly now = signal(Date.now());
  protected readonly queueTab = signal<QueueTab>('cola');
  protected readonly busyIds = signal<Set<string>>(new Set());
  protected readonly showQr = signal(false);
  protected readonly zipBusy = signal(false);
  protected readonly showHelp = signal(false);
  protected readonly checking = signal(false);
  protected readonly lastCheck = signal<number | null>(null);
  protected readonly firstName = computed(() => (this.user()?.name ?? '').trim().split(/\s+/)[0] ?? '');

  private printsChannel?: RealtimeChannel;
  private photosChannel?: RealtimeChannel;
  private timers: ReturnType<typeof setInterval>[] = [];
  private readonly onOnline = () => this.online.set(true);
  private readonly onOffline = () => this.online.set(false);

  constructor() {
    // Cambiar de evento: vuelve a cargar y a escuchar
    effect(() => {
      const id = this.eventId();
      if (!id) return;
      void this.loadEventData(id);
      this.listen(id);
    });
    inject(DestroyRef).onDestroy(() => this.unlisten());
  }

  // ------------------------------------------------------------------ datos

  ngOnInit(): void {
    window.addEventListener('online', this.onOnline);
    window.addEventListener('offline', this.onOffline);
    this.timers.push(setInterval(() => this.now.set(Date.now()), 5_000));
    this.timers.push(setInterval(() => this.eventId() && void this.loadAgents(this.eventId()!), 15_000));
    // Sin eventos: vuelve a mirar cada 30 s, así aparece solo cuando el dueño lo asigna.
    this.timers.push(setInterval(() => !this.eventId() && this.loadEvents(true), 30_000));
    this.loadEvents();
  }

  private loadEvents(silent = false): void {
    if (!silent) this.checking.set(true);
    this._events.findAll(true).subscribe({
      next: (list) => {
        const sorted = sortForToday(list);
        this.events.set(sorted);
        const wanted = this.eventId() ?? this._route.snapshot.queryParamMap.get('evento');
        const pick = sorted.find((e) => e.id === wanted) ?? sorted[0] ?? null;
        this.eventId.set(pick?.id ?? null);
        this.lastCheck.set(Date.now());
        this.loading.set(false);
        this.checking.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.checking.set(false);
        if (!silent) this._toast.error('Sin conexión', 'No se pudieron cargar tus eventos.');
      },
    });
  }

  ngOnDestroy(): void {
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('offline', this.onOffline);
    this.timers.forEach(clearInterval);
  }

  protected selectEvent(id: string): void {
    this.eventId.set(id);
    this._router.navigate([], { queryParams: { evento: id }, replaceUrl: true });
  }

  private async loadEventData(id: string): Promise<void> {
    await Promise.all([this.loadPrints(id), this.loadAgents(id), this.loadPending(id)]);
  }

  private loadPrints(id: string): Promise<void> {
    return new Promise((resolve) =>
      this._prints.findAll(id, true).subscribe({
        next: (list) => {
          if (this.eventId() === id) this.prints.set(list);
          resolve();
        },
        error: () => resolve(),
      })
    );
  }

  private async loadAgents(id: string): Promise<void> {
    const { data } = await this._supabase.from('print_agents').select('*').eq('event_id', id);
    if (this.eventId() === id) this.agents.set((data as PrintAgentRow[]) ?? []);
  }

  private async loadPending(id: string): Promise<void> {
    try {
      const list = await this._moderation.loadPhotos(id, 'PENDING_REVIEW');
      if (this.eventId() === id) this.pendingPhotos.set(list);
    } catch {
      /* sin moderación visible: la lista queda vacía */
    }
  }

  private listen(id: string): void {
    this.unlisten();
    this.printsChannel = this._prints.subscribeToPrints(() => void this.loadPrints(id), id);
    this.photosChannel = this._moderation.subscribe(id, () => void this.loadPending(id));
  }

  private unlisten(): void {
    if (this.printsChannel) this._supabase.removeChannel(this.printsChannel);
    if (this.photosChannel) this._supabase.removeChannel(this.photosChannel);
    this.printsChannel = this.photosChannel = undefined;
  }

  // ------------------------------------------------------------- derivados

  protected readonly liveAgent = computed(() => {
    const now = this.now();
    return (
      this.agents()
        .filter((a) => now - new Date(a.last_seen).getTime() < AGENT_ALIVE_MS)
        .sort((a, b) => b.last_seen.localeCompare(a.last_seen))[0] ?? null
    );
  });
  protected readonly lastAgent = computed(
    () => [...this.agents()].sort((a, b) => b.last_seen.localeCompare(a.last_seen))[0] ?? null
  );

  protected readonly queue = computed(() =>
    this.prints()
      .filter((p) => p.status === 'PENDING' || p.status === 'PRINTING')
      .sort((a, b) => String(a.requestedAt).localeCompare(String(b.requestedAt)))
  );
  protected readonly printed = computed(() => this.prints().filter((p) => p.status === 'PRINTED'));
  protected readonly cancelled = computed(() => this.prints().filter((p) => p.status === 'CANCELLED'));
  protected readonly failed = computed(() => this.queue().filter((p) => !!p.printError));
  protected readonly notifyFailed = computed(() =>
    this.printed().filter((p) => p.notifyStatus === 'FAILED')
  );
  protected readonly visibleList = computed(() => {
    switch (this.queueTab()) {
      case 'impresas':
        return this.printed();
      case 'canceladas':
        return this.cancelled();
      default:
        return this.queue();
    }
  });

  protected readonly missingFrames = computed(() => {
    const ev = this.event();
    if (!ev) return [];
    const frames = (ev.eventFrames ?? []).map((ef: any) => ef.frame).filter(Boolean);
    const has = (k: string) => frames.some((f: any) => frameKindOf(f) === k);
    const out: string[] = [];
    if (!has('PORTRAIT')) out.push('vertical');
    if (!has('LANDSCAPE')) out.push('horizontal');
    if (ev.stripsEnabled && !has('STRIP')) out.push('de tira');
    return out;
  });

  protected readonly joinUrl = computed(() => {
    const ev = this.event();
    return ev ? `${location.origin}/guest/event-join?code=${encodeURIComponent(ev.accessCode)}` : '';
  });
  protected readonly galleryUrl = computed(() => {
    const ev = this.event();
    return ev ? `${location.origin}/gallery/${ev.galleryToken}` : '';
  });
  protected readonly wallUrl = computed(() => {
    const ev = this.event();
    return ev ? `/live-wall/${ev.qrToken || ev.id}` : '';
  });
  protected readonly joinQr = computed(() => (this.joinUrl() ? qrDataUrl(this.joinUrl()) : ''));

  /** Problemas detectados ahora mismo, del más grave al más leve. */
  protected readonly problems = computed<Problem[]>(() => {
    const ev = this.event();
    if (!ev) return [];
    const out: Problem[] = [];
    if (!this.online()) {
      out.push({
        id: 'offline',
        level: 'error',
        title: 'Sin internet en este equipo',
        detail: 'Los pedidos nuevos no llegan. Revisa el wifi o comparte datos del celular; la pantalla se actualiza sola al volver.',
      });
    }
    if (ev.status !== 'ACTIVE') {
      out.push({
        id: 'status',
        level: 'error',
        title: ev.status === 'DRAFT' ? 'El evento está en borrador' : 'El evento ya no está activo',
        detail: 'Los invitados no pueden entrar ni subir fotos. Pide al dueño que lo marque como "Activo".',
      });
    }
    if (this.missingFrames().length) {
      out.push({
        id: 'frames',
        level: 'warn',
        title: `Falta marco ${this.missingFrames().join(', ')}`,
        detail: 'Las fotos de esa orientación se guardan en el álbum pero no se pueden imprimir. Avisa al dueño para que suba el marco.',
      });
    }
    const live = this.liveAgent();
    const last = this.lastAgent();
    if (!live) {
      out.push({
        id: 'agent',
        level: 'error',
        title: 'La impresora no está conectada',
        detail: last
          ? `El agente de impresión dejó de responder ${timeAgo(last.last_seen, this.now())}. En la laptop de la impresora, abre la carpeta print-agent y ejecuta "npm start". Revisa que la laptop tenga internet.`
          : 'No se ha conectado ningún agente de impresión a este evento. En la laptop de la impresora, abre la carpeta print-agent y ejecuta "npm start" con el código de este evento.',
      });
    } else {
      if (live.dry_run) {
        out.push({
          id: 'dry',
          level: 'warn',
          title: 'El agente está en modo prueba',
          detail: 'Marca los pedidos como impresos pero no manda nada a la impresora. Quita DRY_RUN=1 del archivo .env del agente y reinícialo.',
        });
      }
      if (live.last_error) {
        out.push({
          id: 'agent-error',
          level: 'warn',
          title: 'La impresora reportó un error',
          detail: `${live.last_error}. Revisa papel y cinta, que esté encendida y conectada por USB, y que el nombre de impresora del .env sea el correcto.`,
        });
      }
    }
    for (const p of this.failed()) {
      out.push({
        id: `fail-${p.id}`,
        level: 'warn',
        title: `No se pudo imprimir la foto de ${p.photo.guest.name}`,
        detail: p.printError || 'Error desconocido.',
        action: { label: 'Reintentar', run: () => this.setStatus(p, 'PRINTING') },
      });
    }
    const pend = this.pendingPhotos().length;
    if (pend) {
      out.push({
        id: 'moderation',
        level: 'info',
        title: `${pend} ${pend === 1 ? 'foto espera' : 'fotos esperan'} tu aprobación`,
        detail: 'No salen en el muro ni en el álbum hasta que las apruebes (más abajo).',
      });
    }
    const stuck = this.queue().filter(
      (p) => p.status === 'PENDING' && !p.printError && this.now() - new Date(p.requestedAt as string).getTime() > 5 * 60_000
    ).length;
    if (stuck && live?.mode !== 'auto') {
      out.push({
        id: 'stuck',
        level: 'info',
        title: `${stuck} ${stuck === 1 ? 'pedido lleva' : 'pedidos llevan'} más de 5 minutos esperando`,
        detail: 'El agente está en modo manual: pulsa "Imprimir" en cada pedido para mandarlo a la impresora.',
      });
    }
    if (this.notifyFailed().length) {
      out.push({
        id: 'whatsapp',
        level: 'info',
        title: 'Algunos avisos de WhatsApp no se enviaron',
        detail: 'Usa el botón "Avisar por WhatsApp" de cada foto impresa para mandarlo desde este equipo.',
        action: { label: 'Ver impresas', run: () => this.queueTab.set('impresas') },
      });
    }
    return out;
  });

  // ---------------------------------------------------------------- acciones

  protected isBusy(id: string): boolean {
    return this.busyIds().has(id);
  }

  protected setStatus(p: PrintRequestItemDto, status: PrintStatus): void {
    if (status === 'CANCELLED' && !confirm(`¿Cancelar la impresión de ${p.photo.guest.name}?`)) return;
    this.busyIds.update((s) => new Set(s).add(p.id));
    this._prints.updateStatus(p.id, status).subscribe({
      next: (updated) => {
        this.prints.update((list) => list.map((x) => (x.id === p.id ? updated : x)));
        this.busyIds.update((s) => {
          const n = new Set(s);
          n.delete(p.id);
          return n;
        });
      },
      error: (err) => {
        this.busyIds.update((s) => {
          const n = new Set(s);
          n.delete(p.id);
          return n;
        });
        this._toast.error('No se pudo cambiar', err?.message || 'Intenta de nuevo.');
      },
    });
  }

  protected openPrint(p: PrintRequestItemDto): void {
    window.open(p.photo.renderedPath || p.photo.storagePath, '_blank', 'noopener');
  }

  protected whatsappGuest(p: PrintRequestItemDto): void {
    const guest = p.photo.guest;
    if (!guest.phone) {
      this._toast.info('Sin teléfono', 'El invitado no registró su WhatsApp.');
      return;
    }
    const message = `¡Hola ${guest.name}! 🎉 Tu fotografía del evento *${this.event()?.name ?? ''}* ya está impresa y lista para retirar en la mesa de fotos.`;
    window.open(`https://wa.me/${guest.phone.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`, '_blank');
  }

  protected async moderate(photo: ModerationPhotoDto, status: 'APPROVED' | 'REJECTED'): Promise<void> {
    this.pendingPhotos.update((l) => l.filter((x) => x.id !== photo.id));
    try {
      await this._moderation.setStatus([photo.id], status);
    } catch (err: any) {
      this._toast.error('No se pudo moderar', err?.message || 'Intenta de nuevo.');
      void this.loadPending(photo.eventId);
    }
  }

  protected async approveAll(): Promise<void> {
    const ids = this.pendingPhotos().map((p) => p.id);
    if (!ids.length) return;
    this.pendingPhotos.set([]);
    try {
      await this._moderation.setStatus(ids, 'APPROVED');
      this._toast.success('Fotos aprobadas', `${ids.length} fotos ya están en el muro y el álbum.`);
    } catch (err: any) {
      this._toast.error('No se pudo moderar', err?.message || 'Intenta de nuevo.');
      if (this.eventId()) void this.loadPending(this.eventId()!);
    }
  }

  protected copy(text: string, what: string): void {
    navigator.clipboard.writeText(text).then(
      () => this._toast.success('Copiado', what),
      () => this._toast.info('Copia manual', text)
    );
  }

  protected shareWithHost(): void {
    const ev = this.event();
    if (!ev) return;
    const message = `¡Hola ${ev.hostName || ''}! Aquí están todas las fotos de *${ev.name}*: ${this.galleryUrl()}`;
    const phone = (ev.hostPhone || '').replace(/\D/g, '');
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank');
  }

  protected async downloadZip(): Promise<void> {
    const ev = this.event();
    if (!ev || this.zipBusy()) return;
    this.zipBusy.set(true);
    try {
      const archive = await this._cloudinary.downloadEventArchive({ eventId: ev.id });
      this._toast.success('Álbum descargado', `${archive.total} fotos${archive.parts.length > 1 ? ` en ${archive.parts.length} archivos` : ''}.`);
    } catch (err: any) {
      this._toast.error('No se pudo descargar', err?.message || 'Intenta de nuevo en unos minutos.');
    } finally {
      this.zipBusy.set(false);
    }
  }

  protected refresh(): void {
    const id = this.eventId();
    if (id) void this.loadEventData(id);
    else this.loadEvents();
  }

  protected logout(): void {
    this._auth.logout().subscribe({ complete: () => this._router.navigate(['/login']) });
  }

  protected readonly statusLabel: Record<string, string> = {
    DRAFT: 'Borrador',
    ACTIVE: 'Activo',
    FINISHED: 'Terminado',
    EXPIRED: 'Vencido',
  };

  protected ago(iso: string | Date | undefined): string {
    return iso ? timeAgo(String(iso), this.now()) : '';
  }
}

/** Eventos de hoy primero, luego los próximos, luego los pasados (más reciente primero). */
function sortForToday(list: EventItemResponseDto[]): EventItemResponseDto[] {
  const today = new Date().toISOString().slice(0, 10);
  const day = (e: EventItemResponseDto) => String(e.eventDate ?? '').slice(0, 10);
  const rank = (e: EventItemResponseDto) => {
    if (e.status === 'EXPIRED') return 4;
    if (day(e) === today) return e.status === 'ACTIVE' ? 0 : 1;
    if (day(e) > today) return 2;
    return 3;
  };
  return [...list].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    return rank(a) === 2 ? day(a).localeCompare(day(b)) : day(b).localeCompare(day(a));
  });
}

function timeAgo(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'hace un momento';
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}
