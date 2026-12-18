import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { EventsService, EventItemResponseDto } from '../services/events.service';
import { PrintsService } from '../../prints/services/prints.service';
import { PrintRequestItemDto, PrintStatus } from '../../../shared/models/print.model';
import { ModerationService, ModerationPhotoDto } from '../../moderation/services/moderation.service';
import { CloudinaryService } from '../../../core/services/cloudinary.service';
import { ToastService } from '../../../shared/services/toast.service';
import { PageHeaderComponent } from '../../../shared/ui/page-header/page-header.component';
import { KpiCardComponent } from '../../../shared/ui/kpi-card/kpi-card.component';
import { EmptyStateComponent } from '../../../shared/ui/empty-state/empty-state.component';
import { IconComponent } from '../../../shared/ui/icon/icon.component';
import { qrDataUrl } from '../../../shared/utils/qr';
import { AuthService } from '../../../entities/session/auth.service';
import { FrameItemDto } from '../../../core/services/frames.service';
import { EventFramesTabComponent, frameKindOf } from './event-frames-tab.component';
import { loadPhases } from '../../../shared/utils/load-phases';

type DetailTab = 'photos' | 'prints' | 'frames' | 'qr' | 'wall';

const STATUS_LABEL: Record<string, { text: string; variant: 'emerald' | 'amber' | 'rose' | 'muted' }> = {
  ACTIVE: { text: 'En curso', variant: 'emerald' },
  DRAFT: { text: 'Borrador', variant: 'muted' },
  FINISHED: { text: 'Terminado', variant: 'muted' },
  EXPIRED: { text: 'Vencido', variant: 'rose' },
};

const PRINT_LABEL: Record<PrintStatus, string> = {
  PENDING: 'En espera',
  PRINTING: 'Imprimiendo',
  PRINTED: 'Impresa',
  CANCELLED: 'Cancelada',
};

/**
 * Página propia de un evento: fotos, impresiones, QR y muro en vivo en un solo lugar,
 * en vez de abrir cada cosa en un panel lateral. Ruta: /dashboard/events/:id
 */
@Component({
  selector: 'app-event-detail-page',
  standalone: true,
  imports: [DatePipe, RouterLink, PageHeaderComponent, KpiCardComponent, EmptyStateComponent, IconComponent, EventFramesTabComponent],
  templateUrl: './event-detail.page.html',
})
export class EventDetailPage {
  private readonly _route = inject(ActivatedRoute);
  private readonly _events = inject(EventsService);
  private readonly _prints = inject(PrintsService);
  private readonly _moderation = inject(ModerationService);
  private readonly _cloudinary = inject(CloudinaryService);
  private readonly _toast = inject(ToastService);
  protected readonly isSuperAdmin = inject(AuthService).isSuperAdmin;

  protected readonly tabs: { id: DetailTab; label: string }[] = [
    { id: 'photos', label: 'Fotos' },
    { id: 'prints', label: 'Impresiones' },
    { id: 'frames', label: 'Marcos' },
    { id: 'qr', label: 'QR y enlaces' },
    { id: 'wall', label: 'Muro en vivo' },
  ];

  protected readonly event = signal<EventItemResponseDto | null>(null);
  protected readonly photos = signal<ModerationPhotoDto[]>([]);
  protected readonly prints = signal<PrintRequestItemDto[]>([]);
  protected readonly isLoading = signal(true);
  protected readonly phase = loadPhases(this.isLoading);
  protected readonly notFound = signal(false);
  protected readonly tab = signal<DetailTab>('photos');
  protected readonly viewing = signal<ModerationPhotoDto | null>(null);
  /** Marcos del evento (null = aún no cargados) para avisar si falta alguno. */
  protected readonly eventFrames = signal<FrameItemDto[] | null>(null);
  protected readonly missingFrames = computed(() => {
    const frames = this.eventFrames();
    const ev = this.event();
    if (!frames || !ev) return [];
    const has = (k: string) => frames.some((f) => frameKindOf(f) === k);
    const out: string[] = [];
    if (!has('PORTRAIT')) out.push('vertical');
    if (!has('LANDSCAPE')) out.push('horizontal');
    if (ev.stripsEnabled && !has('STRIP')) out.push('de tira');
    return out;
  });

  protected readonly status = computed(() => STATUS_LABEL[this.event()?.status ?? ''] ?? STATUS_LABEL['DRAFT']);
  protected readonly pendingPrints = computed(
    () => this.prints().filter((p) => p.status === 'PENDING' || p.status === 'PRINTING').length,
  );
  protected readonly printedCount = computed(() => this.prints().filter((p) => p.status === 'PRINTED').length);

  protected readonly joinUrl = computed(() => {
    const ev = this.event();
    return ev ? `${window.location.origin}/guest/event-join?code=${ev.accessCode || ev.uniqueCode}` : '';
  });
  protected readonly galleryUrl = computed(() => {
    const ev = this.event();
    return ev ? `${window.location.origin}/gallery/${ev.galleryToken || ev.qrToken || ev.id}` : '';
  });
  protected readonly wallUrl = computed(() => {
    const ev = this.event();
    return ev ? `${window.location.origin}/live-wall/${ev.qrToken || ev.id}` : '';
  });
  protected readonly joinQr = computed(() => (this.joinUrl() ? qrDataUrl(this.joinUrl()) : ''));
  protected readonly galleryQr = computed(() => (this.galleryUrl() ? qrDataUrl(this.galleryUrl()) : ''));

  constructor() {
    const tab = this._route.snapshot.queryParamMap.get('tab') as DetailTab | null;
    if (tab && this.tabs.some((t) => t.id === tab)) this.tab.set(tab);
    const id = this._route.snapshot.paramMap.get('id');
    if (id) void this.load(id);
    else this.notFound.set(true);
    inject(DestroyRef).onDestroy(() => this.viewing.set(null));
  }

  protected async load(id = this.event()?.id): Promise<void> {
    if (!id) return;
    this.isLoading.set(true);
    try {
      const ev = await firstValueFrom(this._events.findOne(id));
      this.event.set(ev);
      const [photos, prints] = await Promise.all([
        this._moderation.loadPhotos(id, 'APPROVED').catch(() => []),
        firstValueFrom(this._prints.findAll(id, true)).catch(() => []),
      ]);
      this.photos.set(photos);
      this.prints.set(prints);
      this.eventFrames.set((ev.eventFrames || []).map((ef: any) => ef.frame).filter(Boolean).map((f: any) => ({
        ...f,
        layout: f.layout === 'STRIP' ? 'STRIP' : 'SINGLE',
      })));
    } catch {
      this.notFound.set(true);
    } finally {
      this.isLoading.set(false);
    }
  }

  protected printThumb(p: PrintRequestItemDto): string {
    const path = p.photo?.thumbnailPath || p.photo?.storagePath;
    return path ? this._cloudinary.getOptimizedUrl(path, { width: 160, height: 160, crop: 'fill' }) : '';
  }

  protected printLabel(s: PrintStatus): string {
    return PRINT_LABEL[s] ?? s;
  }

  protected printClass(s: PrintStatus): string {
    switch (s) {
      case 'PENDING':
        return 'bg-amber-500/10 text-amber-400 border-amber-500/25';
      case 'PRINTING':
        return 'bg-brand/10 text-brand border-brand/25';
      case 'PRINTED':
        return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25';
      default:
        return 'bg-muted text-muted-foreground border-border';
    }
  }

  protected async copy(text: string, what: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this._toast.success('Copiado', what);
    } catch {
      this._toast.error('No se pudo copiar', 'Selecciona el enlace y cópialo a mano.');
    }
  }

  protected open(url: string): void {
    window.open(url, '_blank', 'noopener');
  }
}
