import { Component, computed, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ToastService } from '../../shared/services/toast.service';
import { CloudinaryService } from '../../core/services/cloudinary.service';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { PageHeaderComponent } from '../../shared/ui/page-header/page-header.component';
import { KpiCardComponent } from '../../shared/ui/kpi-card/kpi-card.component';
import { ViewSwitcherComponent } from '../../shared/ui/view-switcher/view-switcher.component';
import { TablePaginationComponent } from '../../shared/ui/table-pagination/table-pagination.component';
import { EventsService, EventItemResponseDto } from '../events/services/events.service';
import { PrintsService, PrintRequestItemDto, PrintStatus } from './services/prints.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state/empty-state.component';
import { RealtimeChannel } from '@supabase/supabase-js';
import { loadPhases } from '../../shared/utils/load-phases';

@Component({
  selector: 'app-prints-page',
  standalone: true,
  imports: [
    EmptyStateComponent,
    IconComponent,
    DatePipe,
    PageHeaderComponent,
    KpiCardComponent,
    ViewSwitcherComponent,
    TablePaginationComponent,
  ],
  templateUrl: './prints.page.html',
  styleUrl: './prints.page.css',
})
export class PrintsPage implements OnInit, OnDestroy {
  private readonly _eventsService = inject(EventsService);
  private readonly _printsService = inject(PrintsService);
  private readonly _toastService = inject(ToastService);
  private readonly _cloudinary = inject(CloudinaryService);

  private realtimeSubscription?: RealtimeChannel;

  protected readonly isLoading = signal(true);
  protected readonly phase = loadPhases(this.isLoading);
  protected readonly viewMode = signal<'cards' | 'table'>('cards');
  protected readonly activeStatusTab = signal<'TODAS' | 'PENDING' | 'PRINTING' | 'PRINTED'>('TODAS');
  protected readonly selectedEventId = signal<string>('ALL');

  protected readonly currentPage = signal(1);
  protected readonly pageSize = signal(10);

  protected readonly eventsList = signal<EventItemResponseDto[]>([]);
  protected readonly printRequests = signal<PrintRequestItemDto[]>([]);

  protected readonly previewState = signal<{ isOpen: boolean; url: string; fileName?: string; loading?: boolean; blob?: Blob }>({
    isOpen: false,
    url: '',
  });

  // Estado Modal Descarga ZIP & Compartir con Anfitrión
  protected readonly isZipModalOpen = signal(false);
  protected readonly zipEventId = signal<string>('');
  protected readonly isGeneratingZip = signal(false);
  protected readonly zipProgressText = signal('');

  protected readonly selectedZipEvent = computed(() => {
    const id = this.zipEventId();
    return this.eventsList().find((e) => e.id === id) || null;
  });

  protected readonly selectedZipEventGalleryUrl = computed(() => {
    const ev = this.selectedZipEvent();
    if (!ev) return '';
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://gocam360.com';
    const token = ev.galleryToken || ev.uniqueCode || ev.accessCode || '';
    return `${origin}/gallery/${token}`;
  });

  protected readonly isSoundEnabled = signal(true);

  ngOnInit(): void {
    this.loadAllData();
    this.setupRealtimeSubscription();
  }

  ngOnDestroy(): void {
    if (this.realtimeSubscription) {
      this.realtimeSubscription.unsubscribe();
    }
  }

  private playDingSound(): void {
    if (!this.isSoundEnabled()) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.08);

      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start();
      osc.stop(ctx.currentTime + 0.5);
    } catch {
      // Ignorar restricciones de audio del navegador
    }
  }

  toggleSound(): void {
    this.isSoundEnabled.update((val) => !val);
    if (this.isSoundEnabled()) {
      this.playDingSound();
      this._toastService.info('Alertas Sonoras Activadas', 'Se emitirá un sonido al recibir nuevas impresiones.');
    } else {
      this._toastService.info('Alertas Sonoras Silenciadas', 'Se pausó el sonido de notificación.');
    }
  }

  setupRealtimeSubscription(): void {
    this.realtimeSubscription = this._printsService.subscribeToPrints((isNew) => {
      // Los cambios de estado también llegan por Realtime: solo se avisa de los pedidos nuevos.
      if (isNew) {
        this.playDingSound();
        this._toastService.info('Nueva Solicitud', 'Un invitado pidió imprimir su foto.');
      }
      this.loadAllData(false);
    });
  }

  loadAllData(notify = false): void {
    if (this.printRequests().length && !notify) {
      // Aviso en vivo: se refresca sin mostrar la carga ni tocar lo que ya se ve.
    } else if (this._eventsService.events() && this._printsService.prints() && !notify) {
      this.eventsList.set(this._eventsService.events()!);
      this.printRequests.set(this._printsService.prints()!);
      this.isLoading.set(false);
    } else {
      this.isLoading.set(true);
    }

    // Siempre se pide a la base: con la copia guardada, un pedido nuevo sonaba pero no salía en la lista.
    this._eventsService.findAll(true).subscribe({
      next: (events) => {
        this.eventsList.set(events);

        const targetEventId = this.selectedEventId() !== 'ALL' ? this.selectedEventId() : undefined;
        this._printsService.findAll(targetEventId, true).subscribe({
          next: (prints) => {
            this.printRequests.set(prints);
            this.isLoading.set(false);
            if (notify) {
              this._toastService.info('Cola actualizada', 'Ya ves los pedidos más recientes.');
            }
          },
          error: () => {
            this.isLoading.set(false);
            if (notify) {
              this._toastService.error('Error', 'No se pudo recuperar la cola de impresiones');
            }
          },
        });
      },
      error: () => {
        this.isLoading.set(false);
        if (notify) {
          this._toastService.error('Error', 'No se pudieron recuperar los eventos');
        }
      },
    });
  }

  onEventChange(e: Event): void {
    const select = e.target as HTMLSelectElement;
    this.selectedEventId.set(select.value);
    this.loadAllData(true);
  }

  getEventName(eventId: string): string {
    const ev = this.eventsList().find((e) => e.id === eventId);
    return ev ? (ev.title || ev.name) : 'Evento';
  }

  protected readonly totalPhotosCount = computed(() =>
    this.eventsList().reduce((acc, ev) => acc + (ev.totalPhotos || 0), 0)
  );

  protected readonly totalRequestsCount = computed(() => this.printRequests().length);
  protected readonly pendingRequestsCount = computed(() => this.printRequests().filter((r) => r.status === 'PENDING').length);
  protected readonly printingRequestsCount = computed(() => this.printRequests().filter((r) => r.status === 'PRINTING').length);
  protected readonly deliveredRequestsCount = computed(() => this.printRequests().filter((r) => r.status === 'PRINTED').length);

  protected readonly filteredPrintItems = computed(() => {
    let list = this.printRequests();
    const tab = this.activeStatusTab();
    const eventId = this.selectedEventId();

    if (eventId !== 'ALL') {
      list = list.filter((r) => r.eventId === eventId || (r.photo as any)?.eventId === eventId);
    }
    if (tab !== 'TODAS') {
      list = list.filter((r) => r.status === tab);
    }
    return list;
  });

  protected readonly totalPages = computed(() =>
    Math.ceil(this.filteredPrintItems().length / this.pageSize()) || 1
  );

  protected readonly paginatedPrintItems = computed(() => {
    const startIndex = (this.currentPage() - 1) * this.pageSize();
    return this.filteredPrintItems().slice(startIndex, startIndex + this.pageSize());
  });

  changeStatus(id: string, status: PrintStatus): void {
    this._printsService.updateStatus(id, status).subscribe({
      next: (updatedItem) => {
        this.printRequests.update((list) =>
          list.map((r) => (r.id === id ? updatedItem : r))
        );
        if (status === 'PRINTING') {
          this._toastService.success('Impresión Enviada', 'La foto ya está en la impresora.');
        } else if (status === 'PRINTED') {
          this._toastService.success('Foto Impresa', 'La fotografía fue marcada como impresa.');
        } else if (status === 'CANCELLED') {
          this._toastService.error('Solicitud Rechazada', 'La orden de impresión fue rechazada.');
        }
      },
      error: () => {
        this._toastService.error('Error', 'No se pudo actualizar el estado de impresión');
      },
    });
  }

  notifyGuestWhatsApp(item: PrintRequestItemDto): void {
    const guest = item.photo?.guest;
    if (!guest || !guest.phone) {
      this._toastService.info('Sin teléfono', 'El invitado no registró número de WhatsApp.');
      return;
    }
    const eventName = item.eventTitle || this.getEventName(item.eventId) || 'el evento';
    const message = `¡Hola ${guest.name}! 🎉 Tu fotografía del evento *${eventName}* ya está impresa y lista para retirar en la mesa de fotos. 📸✨`;
    const cleanPhone = guest.phone.replace(/\D/g, '');
    window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`, '_blank');
    this._toastService.success('WhatsApp Abierto', `Mensaje listo para enviar a ${guest.name}`);
  }

  /**
   * Abre la vista previa con la versión de impresión (10x15, 300 dpi, marco aplicado).
   */
  async openPrintPreview(item: PrintRequestItemDto): Promise<void> {
    const url = item.photo.renderedPath || item.photo.storagePath;
    const guest = (item.photo.guest?.name || 'invitado').replace(/[^a-z0-9]+/gi, '_');
    const fileName = `10x15_${guest}_${item.id.substring(0, 6)}.jpg`;
    this.revokePreviewBlob();
    this.previewState.set({ isOpen: true, url: '', fileName, loading: true });
    try {
      // Con fondo temático Cloudinary tarda unos segundos (responde 423 mientras procesa).
      const blob = await this._cloudinary.fetchWhenReady(url);
      if (!this.previewState().isOpen || this.previewState().fileName !== fileName) return;
      this.previewState.set({ isOpen: true, url: URL.createObjectURL(blob), fileName, blob });
    } catch (err: any) {
      this.previewState.set({ isOpen: false, url: '' });
      this._toastService.error('Vista previa', err?.message || 'No se pudo generar la versión de impresión. Revisa que el marco del evento siga subido.');
    }
  }

  /**
   * Descarga el JPG listo para la impresora DNP/Fuji (ya descargado en la vista previa).
   */
  downloadPrintFile(): void {
    const { url, fileName } = this.previewState();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'foto_10x15.jpg';
    a.click();
  }

  openPreviewModal(url: string): void {
    this.revokePreviewBlob();
    this.previewState.set({ isOpen: true, url });
  }

  closePreviewModal(): void {
    this.revokePreviewBlob();
    this.previewState.set({ isOpen: false, url: '' });
  }

  private revokePreviewBlob(): void {
    const { url, blob } = this.previewState();
    if (blob && url.startsWith('blob:')) URL.revokeObjectURL(url);
  }

  // Abrir Modal de Descarga de Fotos ZIP y Compartir con Anfitrión
  openZipModal(): void {
    if (this.eventsList().length > 0) {
      const currentSelected = this.selectedEventId();
      this.zipEventId.set(currentSelected !== 'ALL' ? currentSelected : this.eventsList()[0].id);
    }
    this.isZipModalOpen.set(true);
  }

  closeZipModal(): void {
    if (this.isGeneratingZip()) return;
    this.isZipModalOpen.set(false);
  }

  // Descargar ZIP con todas las fotos del evento (generado en Cloudinary)
  async downloadEventZip(): Promise<void> {
    const ev = this.selectedZipEvent();
    if (!ev) {
      this._toastService.info('Selecciona un evento', 'Por favor elige un evento para descargar.');
      return;
    }

    this.isGeneratingZip.set(true);
    this.zipProgressText.set('Generando el ZIP en el servidor…');
    try {
      const archive = await this._cloudinary.downloadEventArchive({ eventId: ev.id });
      this._toastService.success(
        'ZIP Generado',
        `${archive.total} fotos del evento "${ev.title || ev.name}"${archive.parts.length > 1 ? ` en ${archive.parts.length} archivos` : ''}.`
      );
      this.closeZipModal();
    } catch (err: any) {
      this._toastService.error('Error al descargar', err?.message || 'No se pudieron descargar las fotos.');
    } finally {
      this.isGeneratingZip.set(false);
    }
  }

  copyHostLink(): void {
    const url = this.selectedZipEventGalleryUrl();
    if (!url) return;
    navigator.clipboard.writeText(url).then(() => {
      this._toastService.success('Enlace Copiado', 'Ya puedes pegarlo donde quieras.');
    });
  }

  shareHostWhatsApp(): void {
    const ev = this.selectedZipEvent();
    const url = this.selectedZipEventGalleryUrl();
    if (!ev || !url) return;

    const hostName = ev.hostName || 'Anfitrión';
    const message = `¡Hola ${hostName}! Te compartimos el enlace con todas las fotos de tu evento *${ev.title || ev.name}*: ${url}`;
    const waUrl = `https://wa.me/${ev.hostPhone ? ev.hostPhone.replace(/\D/g, '') : ''}?text=${encodeURIComponent(message)}`;
    window.open(waUrl, '_blank');
  }
}
