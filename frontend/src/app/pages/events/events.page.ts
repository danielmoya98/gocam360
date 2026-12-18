import { RoleLabelPipe } from '../../shared/pipes/role-label.pipe';
import { Component, DestroyRef, HostListener, computed, inject, signal, OnInit } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { form, FormField, submit, required, maxLength } from '@angular/forms/signals';
import { HlmInputDirective } from '../../shared/ui/input/hlm-input.directive';
import { DrawerComponent } from '../../shared/ui/drawer/drawer.component';
import { ConfirmDialogComponent } from '../../shared/ui/confirm-dialog/confirm-dialog.component';
import { PageHeaderComponent } from '../../shared/ui/page-header/page-header.component';
import { KpiCardComponent } from '../../shared/ui/kpi-card/kpi-card.component';
import { SearchInputComponent } from '../../shared/ui/search-input/search-input.component';
import { ViewSwitcherComponent } from '../../shared/ui/view-switcher/view-switcher.component';
import { TablePaginationComponent } from '../../shared/ui/table-pagination/table-pagination.component';
import { ErrorBoundaryComponent } from '../../shared/ui/error-boundary/error-boundary.component';
import { ToastService } from '../../shared/services/toast.service';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { PrintPhotoItem, PrintQueueModalComponent } from './print-queue-modal.component';
import { EventQrModalComponent } from './event-qr-modal.component';
import { EventReportModalComponent } from './event-report-modal.component';
import { EventsService, EventItemResponseDto, CreateEventDto, UpdateEventDto, EventStatus } from './services/events.service';
import { UsersService, AdminUserResponseDto } from '../users/services/users.service';
import { PreferencesService } from '../../shared/services/preferences.service';
import { PrintsService } from '../prints/services/prints.service';
import { FramesService, FrameItemDto, FrameOrientation } from '../../core/services/frames.service';
import { CloudinaryService } from '../../core/services/cloudinary.service';
import { OWN_SERVER } from '../../core/services/storage-media.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state/empty-state.component';
import { AuthService } from '../../entities/session/auth.service';
import { FrameIssue, checkFrameFile } from '../../shared/models/frame-check';
import { PhoneInputComponent } from '../../shared/ui/phone-input/phone-input.component';
import { PrintPreviewComponent } from './print-preview.component';
import { loadPhases } from '../../shared/utils/load-phases';

/** Medidas recomendadas para la marca del evento (portada 16:9, logo cuadrado). */
const BRAND_IMAGE_SPECS = {
  cover: { w: 1920, h: 1080, label: '1920 × 1080 px (16:9)' },
  logo: { w: 512, h: 512, label: '512 × 512 px (1:1)' },
} as const;

/** Estado del evento en palabras y con su color (solo Activo lleva color de estado). */
export const EVENT_STATUS_UI: Record<string, { label: string; dot: string; chip: string }> = {
  DRAFT: { label: 'Borrador', dot: 'bg-muted-foreground/60', chip: 'bg-muted text-muted-foreground border-border' },
  ACTIVE: { label: 'Activo', dot: 'bg-emerald-500 animate-pulse', chip: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' },
  FINISHED: { label: 'Finalizado', dot: 'bg-slate-400', chip: 'bg-muted text-muted-foreground border-border' },
  EXPIRED: { label: 'Vencido', dot: 'bg-slate-500', chip: 'bg-muted text-muted-foreground/80 border-border' },
};

export interface DisplayEventFrame {
  id: string;
  name: string;
  previewUrl: string;
  orientation: FrameOrientation;
  /** Tira de fotos: cuántas fotos lleva (null = marco de una foto) */
  stripSlots?: number | null;
  isCustom?: boolean;
}

@Component({
  selector: 'app-events-page',
  standalone: true,
  imports: [
    RouterLink,
    RoleLabelPipe,
    EmptyStateComponent,
    FormField,
    HlmInputDirective,
    DrawerComponent,
    ConfirmDialogComponent,
    PrintQueueModalComponent,
    EventQrModalComponent,
    EventReportModalComponent,
    PageHeaderComponent,
    KpiCardComponent,
    SearchInputComponent,
    ViewSwitcherComponent,
    TablePaginationComponent,
    ErrorBoundaryComponent,
    IconComponent,
    PhoneInputComponent,
    PrintPreviewComponent,
    DatePipe
  ],
  templateUrl: './events.page.html',
  styleUrl: './events.page.css',
})
export class EventsPage implements OnInit {
  /** Las tiras de fotos las arma el servicio media: en la nube no se ofrecen. */
  protected readonly ownServer = OWN_SERVER;
  private readonly _eventsService = inject(EventsService);
  private readonly _usersService = inject(UsersService);
  private readonly _printsService = inject(PrintsService);
  private readonly _framesService = inject(FramesService);
  private readonly _cloudinary = inject(CloudinaryService);
  protected readonly _auth = inject(AuthService);
  private readonly _toastService = inject(ToastService);
  private readonly _router = inject(Router);
  private readonly _route = inject(ActivatedRoute);
  private readonly _preferencesService = inject(PreferencesService);

  private readonly initialPref = this._preferencesService.getPageFilter('events');

  protected readonly isLoading = signal(true);
  protected readonly phase = loadPhases(this.isLoading);
  protected readonly hasError = signal(false);
  protected readonly isSubmitting = signal(false);
  protected readonly isUploadingMedia = signal(false);
  protected readonly viewMode = signal<'cards' | 'table'>(this.initialPref.viewMode ?? 'cards');
  protected readonly activeRowMenuId = signal<string | null>(null);
  protected readonly activeDrawerTab = signal<'general' | 'frames' | 'limits'>('general');

  protected readonly eventsList = signal<EventItemResponseDto[]>([]);
  protected readonly usersList = signal<AdminUserResponseDto[]>([]);
  protected readonly globalFramesList = signal<FrameItemDto[]>([]);
  protected readonly eventFramesList = signal<DisplayEventFrame[]>([]);

  protected readonly searchQuery = signal(this.initialPref.searchQuery ?? '');
  protected readonly selectedStatusFilter = signal<string>(this.initialPref.statusFilter ?? 'ALL');

  protected readonly currentPage = signal(1);
  protected readonly pageSize = signal(6);

  protected readonly isFormDrawerOpen = signal(false);
  protected readonly isQrModalOpen = signal(false);
  protected readonly isPrintQueueModalOpen = signal(false);
  protected readonly isDeleteConfirmOpen = signal(false);
  protected readonly isReportModalOpen = signal(false);
  protected readonly selectedReportEventId = signal<string>('');
  protected readonly drawerMode = signal<'create' | 'edit' | 'view'>('create');
  protected readonly selectedEvent = signal<EventItemResponseDto | null>(null);
  protected readonly eventPrintPhotos = signal<PrintPhotoItem[]>([]);

  protected readonly isSuperAdmin = computed(() => this._auth.isSuperAdmin());

  protected readonly statusUi = (status: string | null | undefined) => EVENT_STATUS_UI[status ?? ''] ?? EVENT_STATUS_UI['DRAFT'];
  protected readonly brandSpecs = BRAND_IMAGE_SPECS;
  /** Último marco rechazado: queda a la vista con el motivo y las medidas (no solo un toast). */
  protected readonly frameRejection = signal<{ fileName: string; width: number; height: number; errors: FrameIssue[] } | null>(null);
  /** Avisos (no bloquean) cuando la portada o el logo no tienen la proporción recomendada. */
  protected readonly coverHint = signal<string | null>(null);
  protected readonly logoHint = signal<string | null>(null);
  /** El invitado solo ve "Tira de fotos" si el evento tiene al menos un marco de tira. */
  protected readonly hasStripFrame = computed(() => this.eventFramesList().some((f) => !!f.stripSlots));
  /** Marcos que usa la vista previa de la impresión, uno por orientación. */
  protected readonly previewFrames = computed(() => {
    const single = this.eventFramesList().filter((f) => !f.stripSlots);
    return {
      portrait: single.find((f) => f.orientation === 'PORTRAIT')?.previewUrl ?? null,
      landscape: single.find((f) => f.orientation === 'LANDSCAPE')?.previewUrl ?? null,
    };
  });

  protected readonly eventModel = signal({
    adminId: '',
    status: 'DRAFT' as EventStatus,
    name: '',
    description: '',
    hostName: '',
    hostPhone: '',
    hostEmail: '',
    location: '',
    primaryColor: '#6366f1',
    coverImage: '',
    logoUrl: '',
    eventDate: new Date().toISOString().substring(0, 10),
    startTime: '18:00',
    endTime: '23:00',
    maxPhotosPerGuest: 10,
    maxPrintsPerGuest: 1,
    galleryRetentionDays: 7,
    moderationEnabled: false,
    stripsEnabled: false,
    printCaption: '',
    captionColor: '#FFFFFF',
    captionPosition: 'BOTTOM' as 'TOP' | 'BOTTOM',
    backgroundImage: '',
  });

  protected readonly eventForm = form(this.eventModel, (s) => {
    required(s.name, { message: 'El nombre del evento es obligatorio' });
    required(s.hostName, { message: 'El nombre del anfitrión es obligatorio' });
    maxLength(s.printCaption, 60, { message: 'El texto de la impresión admite hasta 60 caracteres' });
  });

  ngOnInit(): void {
    this.loadEvents();
    this.loadUsers();
    this.loadGlobalFrames();
  }

  loadUsers(): void {
    this._usersService.findAll().subscribe({
      next: (users) => this.usersList.set(users),
      error: () => {},
    });
  }

  loadGlobalFrames(): void {
    this._framesService.findAll().subscribe({
      next: (frames) => this.globalFramesList.set(frames),
      error: () => {},
    });
  }

  loadEvents(notify = false): void {
    this.hasError.set(false);

    if (this._eventsService.events() && !notify) {
      this.eventsList.set(this._eventsService.events()!);
      this.isLoading.set(false);
    } else {
      this.isLoading.set(true);
    }

    this._eventsService.findAll(notify).subscribe({
      next: (data) => {
        this.eventsList.set(data);
        this.isLoading.set(false);
        this.hasError.set(false);
        this.openEditFromQuery(data);
        if (notify) {
          this._toastService.info('Eventos actualizados', 'Ya ves los datos más recientes.');
        }
      },
      error: () => {
        this.isLoading.set(false);
        this.hasError.set(true);
        if (notify) {
          this._toastService.error('No se pudo actualizar', 'Revisa tu conexión e inténtalo de nuevo.');
        }
      },
    });
  }

  // Métricas calculadas
  protected readonly totalEventsCount = computed(() => this.eventsList().length);
  protected readonly activeEventsCount = computed(() => this.eventsList().filter((e) => e.status === 'ACTIVE').length);
  protected readonly totalPhotosCount = computed(() => this.eventsList().reduce((acc, e) => acc + (e.totalPhotos || 0), 0));
  protected readonly totalPrintsCount = computed(() => this.eventsList().reduce((acc, e) => acc + (e.totalPrints || 0), 0));

  protected readonly filteredEvents = computed(() => {
    let list = this.eventsList();
    const query = this.searchQuery().toLowerCase().trim();
    const status = this.selectedStatusFilter();

    if (query) {
      list = list.filter(
        (e) =>
          (e.title || e.name || '').toLowerCase().includes(query) ||
          (e.location || '').toLowerCase().includes(query) ||
          (e.hostName || '').toLowerCase().includes(query)
      );
    }

    if (status !== 'ALL') {
      list = list.filter((e) => e.status === status);
    }

    return list;
  });

  protected readonly paginatedEvents = computed(() => {
    const start = (this.currentPage() - 1) * this.pageSize();
    return this.filteredEvents().slice(start, start + this.pageSize());
  });

  protected readonly totalPages = computed(() => {
    return Math.max(1, Math.ceil(this.filteredEvents().length / this.pageSize()));
  });

  onSearchInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.searchQuery.set(input.value);
    this.currentPage.set(1);
    this._preferencesService.savePageFilter('events', { searchQuery: input.value });
  }

  setStatusFilter(status: string): void {
    this.selectedStatusFilter.set(status);
    this.currentPage.set(1);
    this._preferencesService.savePageFilter('events', { statusFilter: status });
  }

  clearFilters(): void {
    this.searchQuery.set('');
    this.selectedStatusFilter.set('ALL');
    this.currentPage.set(1);
    this._preferencesService.savePageFilter('events', { searchQuery: '', statusFilter: 'ALL' });
  }

  /**
   * Menú "Más opciones": uno solo, con posición fija junto al botón que lo abrió
   * (debajo, o arriba si no entra), para que no tape ni lo recorte su tarjeta o la tabla.
   */
  protected readonly menuPos = signal<{ top: number; left: number } | null>(null);
  protected readonly menuEvent = computed(() => {
    const id = this.activeRowMenuId();
    return id ? this.eventsList().find((e) => e.id === id) ?? null : null;
  });
  private static readonly MENU_W = 208;
  private static readonly MENU_H = 330;

  toggleRowMenu(id: string, event?: Event): void {
    event?.stopPropagation();
    if (this.activeRowMenuId() === id) {
      this.closeRowMenu();
      return;
    }
    const btn = (event?.currentTarget as HTMLElement | null)?.getBoundingClientRect();
    if (btn) {
      const gap = 6;
      // En la tabla el menú lleva dos opciones más (muro e impresión).
      const menuH = this.viewMode() === 'table' ? EventsPage.MENU_H : EventsPage.MENU_H - 64;
      const below = btn.bottom + gap + menuH <= window.innerHeight;
      const top = below ? btn.bottom + gap : Math.max(8, btn.top - gap - menuH);
      const left = Math.min(Math.max(8, btn.right - EventsPage.MENU_W), window.innerWidth - EventsPage.MENU_W - 8);
      this.menuPos.set({ top, left });
    }
    this.activeRowMenuId.set(id);
  }

  closeRowMenu(): void {
    this.activeRowMenuId.set(null);
    this.menuPos.set(null);
  }

  @HostListener('document:keydown.escape')
  @HostListener('window:resize')
  protected onMenuDismiss(): void {
    if (this.activeRowMenuId()) this.closeRowMenu();
  }

  /** Al desplazar cualquier contenedor el botón se mueve: el menú se cierra (como los menús del sistema). */
  private readonly _menuScrollListener = (() => {
    const handler = (e: Event) => this.onMenuScroll(e);
    document.addEventListener('scroll', handler, true);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('scroll', handler, true));
    return handler;
  })();

  private onMenuScroll(e: Event): void {
    if (!this.activeRowMenuId()) return;
    const target = e.target as Node | null;
    if (target instanceof Element && target.closest('[data-row-menu]')) return;
    this.closeRowMenu();
  }

  @HostListener('document:click', ['$event'])
  protected onMenuOutsideClick(e: MouseEvent): void {
    if (!this.activeRowMenuId()) return;
    if ((e.target as Element | null)?.closest?.('[data-row-menu]')) return;
    this.closeRowMenu();
  }

  goToPrintQueue(ev?: EventItemResponseDto): void {
    this.activeRowMenuId.set(null);
    if (ev) {
      this.selectedEvent.set(ev);
    }
    const targetEventId = ev?.id || this.selectedEvent()?.id;
    this.isPrintQueueModalOpen.set(true);

    if (targetEventId) {
      this._printsService.findAll(targetEventId, true).subscribe({
        next: (prints) => {
          const mapped: PrintPhotoItem[] = prints.map((p) => ({
            id: p.id,
            guestName: p.photo?.guest?.name || 'Invitado',
            guestPhone: p.photo?.guest?.phone || '',
            photoUrl: p.photo?.storagePath || p.photo?.thumbnailPath || p.photo?.originalPath || '',
            frameName: p.photo?.frame?.name || 'Sin Marco',
            requestedAt: (p.createdAt || p.requestedAt)
              ? new Date(p.createdAt || p.requestedAt!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              : '',
            status: p.status === 'PRINTED' ? 'Printed' : 'Pending',
          }));
          this.eventPrintPhotos.set(mapped);
        },
        error: () => {
          this._toastService.error('Error', 'No se pudieron recuperar las fotos del evento');
        },
      });
    }
  }

  onNotifyWhatsApp(photo: PrintPhotoItem): void {
    const message = encodeURIComponent(`¡Hola ${photo.guestName}! Tu foto en ${this.selectedEvent()?.title ?? 'el evento'} está lista. 📸✨`);
    const cleanPhone = photo.guestPhone.replace(/\D/g, '');
    window.open(`https://wa.me/${cleanPhone}?text=${message}`, '_blank');
    this._toastService.success('WhatsApp Abierto', `Notificación lista para enviar a ${photo.guestName}`);
  }

  onMarkAsPrinted(photoId: string): void {
    this._printsService.updateStatus(photoId, 'PRINTING').subscribe({
      next: () => {
        this.eventPrintPhotos.update((photos) =>
          photos.map((p) => (p.id === photoId ? { ...p, status: 'Printed' as const } : p))
        );
        this._toastService.success('Impresión enviada', 'La foto ya está en la cola.');
      },
      error: () => {
        this._toastService.error('Error', 'No se pudo procesar la solicitud de impresión');
      },
    });
  }

  private formatTimeToHHMM(val: any): string {
    if (!val) return '18:00';
    const str = String(val);
    if (/^\d{2}:\d{2}$/.test(str)) return str;
    if (/^\d{2}:\d{2}:\d{2}/.test(str)) return str.substring(0, 5);

    const parsed = new Date(val);
    if (!isNaN(parsed.getTime())) {
      const h = String(parsed.getUTCHours()).padStart(2, '0');
      const m = String(parsed.getUTCMinutes()).padStart(2, '0');
      return `${h}:${m}`;
    }
    return '18:00';
  }

  private formatDateToYYYYMMDD(val: any): string {
    if (!val) return new Date().toISOString().substring(0, 10);
    const str = String(val);
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    const parsed = new Date(val);
    if (!isNaN(parsed.getTime())) {
      return parsed.toISOString().substring(0, 10);
    }
    return new Date().toISOString().substring(0, 10);
  }

  async onFrameFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    // Misma validación que la pestaña "Marcos" del evento (formato, tamaño, transparencia, ventanas)
    const check = await checkFrameFile(file);
    if (check.errors.length || !check.kind) {
      this.frameRejection.set({
        fileName: file.name,
        width: check.width,
        height: check.height,
        errors: check.errors.length ? check.errors : [{ text: 'No reconocimos el formato del marco.', guide: 'formatos' }],
      });
      this._toastService.error('El marco no se subió', 'Mira el motivo en el recuadro rojo.');
      return;
    }
    this.frameRejection.set(null);
    if (check.warnings.length) {
      this._toastService.info('Revisa el marco', check.warnings[0].text);
    }
    const kind = check.kind;
    const isStrip = kind === 'STRIP';

    this.isUploadingMedia.set(true);
    this._toastService.info('Subiendo marco', `Procesando "${file.name}"…`);

    this._framesService
      .createFrame({
        name: file.name.replace(/.[^/.]+$/, ''),
        fileOrBase64: file,
        orientation: kind === 'LANDSCAPE' ? 'LANDSCAPE' : 'PORTRAIT',
        layout: isStrip ? 'STRIP' : 'SINGLE',
        slots: isStrip ? check.slots : null,
        active: true,
      })
      .subscribe({
        next: (createdFrame) => {
          this.isUploadingMedia.set(false);
          const newDisplayFrame: DisplayEventFrame = {
            id: createdFrame.id,
            name: createdFrame.name,
            previewUrl: createdFrame.previewImage,
            orientation: createdFrame.orientation,
            stripSlots: createdFrame.slots?.length ?? null,
            isCustom: true,
          };
          this.eventFramesList.update((frames) => [newDisplayFrame, ...frames]);
          this.globalFramesList.update((gf) => [createdFrame, ...gf]);
          this._toastService.success(
            'Marco subido',
            isStrip ? `Tira de ${check.slots.length} fotos lista para el evento.` : 'Marco agregado al evento.'
          );
        },
        error: (err) => {
          this.isUploadingMedia.set(false);
          this._toastService.error('Error de Subida', err?.message || 'No se pudo subir el marco');
        },
      });
  }

  addGlobalFrameToEvent(frame: FrameItemDto): void {
    if (this.eventFramesList().some((f) => f.id === frame.id)) {
      this._toastService.info('Ya Asignado', 'Este marco ya está en la lista del evento.');
      return;
    }

    const displayFrame: DisplayEventFrame = {
      id: frame.id,
      name: frame.name,
      previewUrl: frame.previewImage,
      orientation: frame.orientation,
      stripSlots: frame.slots?.length ?? null,
    };
    this.eventFramesList.update((frames) => [...frames, displayFrame]);
    this._toastService.success('Marco Añadido', `"${frame.name}" asociado al evento.`);
  }

  removeFrame(frameId: string): void {
    this.eventFramesList.update((frames) => frames.filter((f) => f.id !== frameId));
    this._toastService.info('Marco quitado', 'Ya no aparece en el evento.');
  }

  onCoverImageSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files[0]) {
      const file = input.files[0];
      void this.ratioHint(file, 'cover').then((h) => this.coverHint.set(h));
      this.isUploadingMedia.set(true);
      this._toastService.info('Subiendo Portada', 'Un momento…');

      this._cloudinary.uploadImage(file, 'gocam360/covers', ['cover', 'event']).subscribe({
        next: (result) => {
          this.isUploadingMedia.set(false);
          this.eventModel.update((m) => ({ ...m, coverImage: result.secureUrl }));
          this._toastService.success('Portada Subida', 'Guarda el evento para aplicarla.');
        },
        error: (err) => {
          this.isUploadingMedia.set(false);
          this._toastService.error('Error', err?.message || 'Error al subir la portada');
        },
      });
    }
  }

  onBackgroundSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.isUploadingMedia.set(true);
    this._cloudinary.uploadImage(file, 'gocam360/backgrounds', ['background', 'branding']).subscribe({
      next: (result) => {
        this.isUploadingMedia.set(false);
        this.eventModel.update((m) => ({ ...m, backgroundImage: result.secureUrl }));
        this._toastService.success('Fondo temático', 'Las impresiones usarán este fondo en lugar del fondo real.');
      },
      error: (err) => {
        this.isUploadingMedia.set(false);
        this._toastService.error('Error', err?.message || 'No se pudo subir el fondo');
      },
    });
    input.value = '';
  }

  clearBackground(): void {
    this.eventModel.update((m) => ({ ...m, backgroundImage: '' }));
  }


  /** Compara la imagen con la medida recomendada; devuelve un aviso (no bloquea) o null. */
  private async ratioHint(file: File, kind: 'cover' | 'logo'): Promise<string | null> {
    try {
      const img = await createImageBitmap(file);
      const { width, height } = img;
      img.close();
      const spec = BRAND_IMAGE_SPECS[kind];
      const target = spec.w / spec.h;
      const off = Math.abs(width / height - target) / target;
      const small = width < spec.w / 2 || height < spec.h / 2;
      if (off <= 0.1 && !small) return null;
      const what = kind === 'cover' ? 'La portada' : 'El logo';
      return off > 0.1
        ? `${what} mide ${width} × ${height} px: se verá recortada. Lo ideal es ${spec.label}.`
        : `${what} mide ${width} × ${height} px: puede verse borrosa. Lo ideal es ${spec.label}.`;
    } catch {
      return null;
    }
  }

  onLogoUrlSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files[0]) {
      const file = input.files[0];
      void this.ratioHint(file, 'logo').then((h) => this.logoHint.set(h));
      this.isUploadingMedia.set(true);
      this._toastService.info('Subiendo Logo', 'Un momento…');

      this._cloudinary.uploadImage(file, 'gocam360/logos', ['logo', 'branding']).subscribe({
        next: (result) => {
          this.isUploadingMedia.set(false);
          this.eventModel.update((m) => ({ ...m, logoUrl: result.secureUrl }));
          this._toastService.success('Logo Subido', 'Guarda el evento para aplicarlo.');
        },
        error: (err) => {
          this.isUploadingMedia.set(false);
          this._toastService.error('Error', err?.message || 'Error al subir el logo');
        },
      });
    }
  }

  openLiveWall(ev: EventItemResponseDto): void {
    this.activeRowMenuId.set(null);
    const token = ev.qrToken || ev.id;
    window.open(`/live-wall/${token}`, '_blank');
  }

  openReportModal(ev: EventItemResponseDto): void {
    this.activeRowMenuId.set(null);
    this.selectedEvent.set(ev);
    this.selectedReportEventId.set(ev.id);
    this.isReportModalOpen.set(true);
  }

  openHostGallery(ev: EventItemResponseDto): void {
    this.activeRowMenuId.set(null);
    const token = ev.galleryToken || ev.qrToken || ev.id;
    window.open(`/gallery/${token}`, '_blank');
  }

  sendHostWhatsApp(ev: EventItemResponseDto): void {
    this.activeRowMenuId.set(null);
    const token = ev.galleryToken || ev.qrToken || ev.id;
    const galleryUrl = `${window.location.origin}/gallery/${token}`;
    const hostName = ev.hostName || 'Estimado/a';
    const message = `¡Hola ${hostName}! 🎉 Te compartimos el enlace con todas las fotos de tu evento *${ev.name}*: ${galleryUrl} 📸✨`;

    const phone = (ev.hostPhone || '').replace(/\D/g, '');
    const waUrl = phone
      ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;

    window.open(waUrl, '_blank');
    this._toastService.success('WhatsApp Abierto', 'Enlace de la galería listo para enviar.');
  }

  goToPrintStation(ev: EventItemResponseDto): void {
    this.activeRowMenuId.set(null);
    this._router.navigate(['/dashboard/prints'], { queryParams: { eventId: ev.id } });
  }

  getRetentionDaysRemaining(ev: EventItemResponseDto): { days: number; status: 'ok' | 'warning' | 'expired'; label: string } {
    const eventDate = new Date(ev.eventDate || new Date()).getTime();
    const retentionDays = ev.galleryRetentionDays || 7;
    const expireTime = eventDate + retentionDays * 24 * 60 * 60 * 1000;
    const diffDays = Math.ceil((expireTime - Date.now()) / (24 * 60 * 60 * 1000));

    if (diffDays <= 0 || ev.status === 'EXPIRED') {
      return { days: 0, status: 'expired', label: 'Expirado' };
    }
    if (diffDays <= 2) {
      return { days: diffDays, status: 'warning', label: `Expira en ${diffDays}d` };
    }
    return { days: diffDays, status: 'ok', label: `${diffDays} días de vigencia` };
  }

  private resetDrawerNotices(): void {
    this.frameRejection.set(null);
    this.coverHint.set(null);
    this.logoHint.set(null);
  }

  openCreateDrawer(): void {
    this.activeDrawerTab.set('general');
    this.resetDrawerNotices();
    this.eventFramesList.set([]);
    const firstAdminId = this.usersList().length > 0 ? this.usersList()[0].id : '';
    this.eventModel.set({
      status: 'DRAFT',
      adminId: firstAdminId,
      name: '',
      description: '',
      hostName: '',
      hostPhone: '',
      hostEmail: '',
      location: '',
      primaryColor: '#6366f1',
      coverImage: '',
      logoUrl: '',
      eventDate: new Date().toISOString().substring(0, 10),
      startTime: '18:00',
      endTime: '23:00',
      maxPhotosPerGuest: 10,
      maxPrintsPerGuest: 1,
      galleryRetentionDays: 7,
      moderationEnabled: false,
      stripsEnabled: false,
      printCaption: '',
      captionColor: '#FFFFFF',
      captionPosition: 'BOTTOM' as 'TOP' | 'BOTTOM',
      backgroundImage: '',
    });
    this.drawerMode.set('create');
    this.isFormDrawerOpen.set(true);
  }

  openViewDrawer(ev: EventItemResponseDto): void {
    this.selectedEvent.set(ev);
    this.activeRowMenuId.set(null);
    this.drawerMode.set('view');
    this.isFormDrawerOpen.set(true);
  }

  /** /dashboard/events?edit=<id> (desde la página del evento) abre el panel de edición. */
  private openEditFromQuery(list: EventItemResponseDto[]): void {
    const id = this._route.snapshot.queryParamMap.get('edit');
    if (!id) return;
    const ev = list.find((e) => e.id === id);
    this._router.navigate([], { queryParams: { edit: null }, queryParamsHandling: 'merge', replaceUrl: true });
    if (ev) this.openEditDrawer(ev);
  }

  openEditDrawer(ev: EventItemResponseDto): void {
    this.selectedEvent.set(ev);
    this.activeRowMenuId.set(null);
    this.activeDrawerTab.set('general');
    this.resetDrawerNotices();

    this._framesService.findByEvent(ev.id).subscribe({
      next: (frames) => {
        const mapped: DisplayEventFrame[] = frames.map((f) => ({
          id: f.id,
          name: f.name,
          previewUrl: f.previewImage,
          orientation: f.orientation,
          stripSlots: f.slots?.length ?? null,
        }));
        this.eventFramesList.set(mapped);
      },
      error: () => {
        this.eventFramesList.set([]);
      },
    });

    this.eventModel.set({
      adminId: ev.adminId || '',
      status: ev.status,
      name: ev.name || ev.title,
      description: ev.description || '',
      hostName: ev.hostName,
      hostPhone: ev.hostPhone || '',
      hostEmail: ev.hostEmail || '',
      location: ev.location || '',
      primaryColor: ev.primaryColor || '#6366f1',
      coverImage: ev.coverImage || '',
      logoUrl: ev.logoUrl || '',
      eventDate: this.formatDateToYYYYMMDD(ev.eventDate || ev.date),
      startTime: this.formatTimeToHHMM(ev.startTime),
      endTime: this.formatTimeToHHMM(ev.endTime),
      maxPhotosPerGuest: ev.maxPhotosPerGuest || 10,
      maxPrintsPerGuest: ev.maxPrintsPerGuest || 1,
      galleryRetentionDays: ev.galleryRetentionDays || 7,
      moderationEnabled: ev.moderationEnabled === true,
      stripsEnabled: ev.stripsEnabled === true,
      printCaption: ev.printCaption || '',
      captionColor: ev.captionColor || '#FFFFFF',
      captionPosition: ev.captionPosition === 'TOP' ? 'TOP' : 'BOTTOM',
      backgroundImage: ev.backgroundImage || '',
    });
    this.drawerMode.set('edit');
    this.isFormDrawerOpen.set(true);
  }

  openQrModal(ev: EventItemResponseDto): void {
    this.selectedEvent.set(ev);
    this.activeRowMenuId.set(null);
    this.isQrModalOpen.set(true);
  }

  openGuestViewLocal(ev: EventItemResponseDto): void {
    this.isQrModalOpen.set(false);
    this._router.navigate(['/guest/event-join'], {
      queryParams: { code: ev.accessCode || ev.uniqueCode },
    });
  }

  copyQrLink(ev: EventItemResponseDto): void {
    const code = ev.accessCode || ev.uniqueCode;
    navigator.clipboard.writeText(`${window.location.origin}/guest/event-join?code=${code}`);
    this._toastService.success('Enlace Copiado', 'Ya puedes pegarlo donde quieras.');
    this.isQrModalOpen.set(false);
  }

  onFormSubmit(): void {
    submit(this.eventForm, async () => {
      if (this.isSubmitting()) return;
      this.isSubmitting.set(true);

      const formVal = this.eventModel();
      const dateStr = formVal.eventDate || new Date().toISOString().substring(0, 10);
      const startTimeVal = formVal.startTime || '18:00';
      const endTimeVal = formVal.endTime || '23:00';
      const frameIds = this.eventFramesList().map((f) => f.id);

      if (this.drawerMode() === 'create') {
        const payload: CreateEventDto = {
          name: formVal.name,
          hostName: formVal.hostName,
          eventDate: dateStr,
          startTime: startTimeVal,
          endTime: endTimeVal,
          maxPhotosPerGuest: Number(formVal.maxPhotosPerGuest),
          maxPrintsPerGuest: Number(formVal.maxPrintsPerGuest),
          galleryRetentionDays: Number(formVal.galleryRetentionDays),
          moderationEnabled: formVal.moderationEnabled === true,
          stripsEnabled: formVal.stripsEnabled === true,
          printCaption: formVal.printCaption?.trim() || null,
          captionColor: formVal.captionColor,
          captionPosition: formVal.captionPosition,
          backgroundImage: formVal.backgroundImage || null,
          status: formVal.status,
        };

        if (formVal.adminId) payload.adminId = formVal.adminId;
        if (formVal.description?.trim()) payload.description = formVal.description.trim();
        if (formVal.hostPhone?.trim()) payload.hostPhone = formVal.hostPhone.trim();
        if (formVal.hostEmail?.trim()) payload.hostEmail = formVal.hostEmail.trim();
        if (formVal.location?.trim()) payload.location = formVal.location.trim();
        if (formVal.primaryColor?.trim()) payload.primaryColor = formVal.primaryColor.trim();
        if (formVal.coverImage?.trim()) payload.coverImage = formVal.coverImage.trim();
        if (formVal.logoUrl?.trim()) payload.logoUrl = formVal.logoUrl.trim();

        this._eventsService.create(payload).subscribe({
          next: (newEv) => {
            // Asignar marcos en Supabase
            if (frameIds.length > 0) {
              if (this.isSuperAdmin()) this._framesService.assignFramesToEvent(newEv.id, frameIds).subscribe();
            }

            this.isSubmitting.set(false);
            this.eventsList.update((list) => [newEv, ...list]);
            this._toastService.success('Evento Creado', `Se creó el evento "${newEv.title}".`);
            this.isFormDrawerOpen.set(false);
          },
          error: (err) => {
            this.isSubmitting.set(false);
            const msg = err?.message || err?.error?.message || 'No se pudo crear el evento';
            this._toastService.error('Error al crear', msg);
          },
        });

      } else if (this.drawerMode() === 'edit' && this.selectedEvent()) {
        const targetId = this.selectedEvent()!.id;

        const payload: UpdateEventDto = {
          name: formVal.name,
          hostName: formVal.hostName,
          eventDate: dateStr,
          startTime: startTimeVal,
          endTime: endTimeVal,
          maxPhotosPerGuest: Number(formVal.maxPhotosPerGuest),
          maxPrintsPerGuest: Number(formVal.maxPrintsPerGuest),
          galleryRetentionDays: Number(formVal.galleryRetentionDays),
          moderationEnabled: formVal.moderationEnabled === true,
          stripsEnabled: formVal.stripsEnabled === true,
          printCaption: formVal.printCaption?.trim() || null,
          captionColor: formVal.captionColor,
          captionPosition: formVal.captionPosition,
          backgroundImage: formVal.backgroundImage || null,
        };

        // Un evento vencido no se reactiva (sus fotos ya se purgaron).
        if (formVal.status !== this.selectedEvent()?.status && this.selectedEvent()?.status !== 'EXPIRED') {
          payload.status = formVal.status;
        }
        if (formVal.adminId) payload.adminId = formVal.adminId;
        if (formVal.description?.trim()) payload.description = formVal.description.trim();
        if (formVal.hostPhone?.trim()) payload.hostPhone = formVal.hostPhone.trim();
        if (formVal.hostEmail?.trim()) payload.hostEmail = formVal.hostEmail.trim();
        if (formVal.location?.trim()) payload.location = formVal.location.trim();
        if (formVal.primaryColor?.trim()) payload.primaryColor = formVal.primaryColor.trim();
        if (formVal.coverImage?.trim()) payload.coverImage = formVal.coverImage.trim();
        if (formVal.logoUrl?.trim()) payload.logoUrl = formVal.logoUrl.trim();

        this._eventsService.update(targetId, payload).subscribe({
          next: (updatedEv) => {
            // Sincronizar marcos en Supabase
            // Solo el dueño asigna marcos (la base de datos también lo exige)
            if (this.isSuperAdmin()) this._framesService.assignFramesToEvent(targetId, frameIds).subscribe();

            this.isSubmitting.set(false);
            this.eventsList.update((list) =>
              list.map((e) => (e.id === targetId ? updatedEv : e))
            );
            this._toastService.info('Evento Actualizado', 'Los cambios se guardaron.');
            this.isFormDrawerOpen.set(false);
          },
          error: (err) => {
            this.isSubmitting.set(false);
            const msg = err?.message || err?.error?.message || 'Error al actualizar evento';
            this._toastService.error('Error', msg);
          },
        });
      }
    });
  }

  confirmDelete(ev: EventItemResponseDto): void {
    this.selectedEvent.set(ev);
    this.activeRowMenuId.set(null);
    this.isDeleteConfirmOpen.set(true);
  }

  executeDelete(): void {
    if (this.selectedEvent()) {
      const id = this.selectedEvent()!.id;
      this._eventsService.remove(id).subscribe({
        next: () => {
          this.eventsList.update((list) => list.filter((e) => e.id !== id));
          this._toastService.error('Evento Eliminado', 'El evento ha sido eliminado.');
        },
        error: (err) => {
          const msg = err?.message || 'No se pudo eliminar el evento.';
          this._toastService.error('Error', msg);
        },
      });
    }
  }
}
