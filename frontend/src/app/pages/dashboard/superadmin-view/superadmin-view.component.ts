import { Component, EventEmitter, Output, OnInit, inject, signal, computed } from '@angular/core';
import { BrandingService } from '../../../core/services/branding.service';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ToastService } from '../../../shared/services/toast.service';
import { IconComponent, IconName } from '../../../shared/ui/icon/icon.component';
import { DashboardService, SuperAdminMetricsResponseDto } from '../services/dashboard.service';
import { EventsService, EventItemResponseDto } from '../../events/services/events.service';
import { PrintsService, PrintRequestItemDto } from '../../prints/services/prints.service';
import { UsersService, AdminUserResponseDto } from '../../users/services/users.service';
import { AuthService } from '../../../entities/session/auth.service';
import { SettingsService } from '../../../core/services/settings.service';
import { AVAILABLE_SECTIONS, DASHBOARD_SECTIONS, DashboardSection, MediaUsage, ServerService, formatBytes } from '../../../core/services/server.service';
import { OWN_SERVER } from '../../../core/services/storage-media.service';
import { MediaStorageComponent } from './media-storage.component';
import { ServerHealthComponent } from './server-health.component';
import { PageHeaderComponent } from '../../../shared/ui/page-header/page-header.component';
import { EmptyStateComponent } from '../../../shared/ui/empty-state/empty-state.component';
import { loadPhases } from '../../../shared/utils/load-phases';

@Component({
  selector: 'app-superadmin-view',
  standalone: true,
  imports: [IconComponent, DatePipe, RouterLink, ServerHealthComponent, MediaStorageComponent, PageHeaderComponent, EmptyStateComponent],
  host: { '(document:click)': 'sectionsMenuOpen.set(false)' },
  templateUrl: './superadmin-view.component.html',
  styleUrl: './superadmin-view.component.css',
})
export class SuperadminViewComponent implements OnInit {
  protected readonly brand = inject(BrandingService).brand;
  private readonly _dashboardService = inject(DashboardService);
  private readonly _eventsService = inject(EventsService);
  private readonly _printsService = inject(PrintsService);
  private readonly _usersService = inject(UsersService);
  private readonly _settingsService = inject(SettingsService);
  private readonly _authService = inject(AuthService);
  private readonly _toastService = inject(ToastService);

  protected readonly isLoading = signal(true);
  protected readonly phase = loadPhases(this.isLoading);
  protected readonly isGeneratingPdf = signal(false);
  protected readonly isPurging = signal(false);
  protected readonly metrics = signal<SuperAdminMetricsResponseDto | null>(null);

  protected readonly infraHealth = computed(() => this.metrics()?.infrastructureHealth);

  // Secciones visibles (public.server_settings.dashboard_sections, compartido por los dueños).
  private readonly _server = inject(ServerService);
  protected readonly ownServer = OWN_SERVER;
  protected readonly sectionOptions = AVAILABLE_SECTIONS;
  protected readonly mediaUsage = signal<MediaUsage | null>(null);
  protected readonly mediaUsageFailed = signal(false);
  protected readonly sectionsMenuOpen = signal(false);
  private readonly _sections = signal<ReadonlySet<DashboardSection>>(new Set(DASHBOARD_SECTIONS.map((s) => s.id)));

  protected isVisible(id: DashboardSection): boolean {
    return this._sections().has(id);
  }

  /** La única sección marcada no se puede quitar: el inicio nunca queda vacío. */
  protected isLastVisible(id: DashboardSection): boolean {
    // Solo cuentan las de este despliegue ("Servidor" puede seguir marcada y no verse en la nube).
    const shown = AVAILABLE_SECTIONS.filter((s) => this._sections().has(s.id));
    return shown.length === 1 && shown[0].id === id;
  }

  protected async toggleSection(id: DashboardSection): Promise<void> {
    if (this.isLastVisible(id)) return;
    const previous = this._sections();
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this._sections.set(next);
    try {
      await this._server.update({ dashboard_sections: DASHBOARD_SECTIONS.map((s) => s.id).filter((s) => next.has(s)) });
    } catch (e) {
      this._sections.set(previous);
      this._toastService.error('No se pudo guardar', (e as Error).message);
    }
  }

  private async loadSections(): Promise<void> {
    try {
      const saved = (await this._server.settings()).dashboard_sections ?? [];
      if (AVAILABLE_SECTIONS.some((s) => saved.includes(s.id))) this._sections.set(new Set(saved));
    } catch {
      /* stack sin server_settings: se muestran todas */
    }
  }

  private async loadMediaUsage(): Promise<void> {
    if (this.ownServer) return;
    this.mediaUsageFailed.set(false);
    try {
      this.mediaUsage.set(await this._server.mediaUsage());
    } catch {
      this.mediaUsage.set(null);
      this.mediaUsageFailed.set(true);
    }
  }

  /** Las cuatro tarjetas de arriba: mismo diseño, lenguaje simple. */
  protected readonly kpiCards = computed(() => {
    const c = this.metrics()?.cards;
    const usage = this.mediaUsage();
    const cloudSpace = usage ? formatBytes(usage.bytes) : '—';
    const muted = 'text-muted-foreground';
    const good = 'text-emerald-500';
    return [
      {
        label: 'Equipo', icon: 'users' as IconName, link: '/dashboard/users',
        value: c?.admins?.total ?? 0,
        accent: `${c?.admins?.active ?? 0} con acceso`, accentClass: good,
        footLabel: 'Cuentas desactivadas', footValue: c?.admins?.inactive ?? 0,
      },
      {
        label: 'Eventos', icon: 'events' as IconName, link: '/dashboard/events',
        value: c?.events?.total ?? 0,
        accent: `${c?.events?.active ?? 0} en curso`, accentClass: (c?.events?.active ?? 0) > 0 ? good : muted,
        footLabel: 'Terminados', footValue: c?.events?.finished ?? 0,
      },
      {
        label: 'Fotos', icon: 'camera' as IconName, link: '/dashboard/events',
        value: c?.photos?.total ?? 0,
        accent: `${c?.photos?.today ?? 0} hoy`, accentClass: (c?.photos?.today ?? 0) > 0 ? good : muted,
        footLabel: 'Espacio usado', footValue: this.ownServer ? `${c?.storage?.usedGB ?? 0} GB` : cloudSpace,
      },
      {
        label: 'Impresiones', icon: 'printer' as IconName, link: '/dashboard/prints',
        value: c?.prints?.total ?? 0,
        accent: `${c?.prints?.week ?? 0} esta semana`, accentClass: (c?.prints?.week ?? 0) > 0 ? 'text-amber-400' : muted,
        footLabel: 'Cola de impresión', footValue: 'Abrir',
      },
    ];
  });

  protected readonly eventsSplit = computed(() => {
    const e = this.metrics()?.cards?.events;
    return { total: e?.total ?? 0, active: e?.active ?? 0, finished: e?.finished ?? 0 };
  });

  protected readonly eventsDashArray = computed(() => {
    const { total, active } = this.eventsSplit();
    return `${total > 0 ? Math.round((active / total) * 100) : 0}, 100`;
  });

  /** Alto de cada barra (% del día con más actividad); mínimo visible si hubo algo. */
  private readonly _trendMax = computed(() => Math.max(1, ...this.trendPoints().flatMap((p) => [p.photos, p.prints])));
  protected barHeight(n: number): number {
    return n > 0 ? Math.max(4, (n / this._trendMax()) * 100) : 0;
  }

  protected readonly trendPoints = computed(() => {
    return this.metrics()?.charts?.activityTrends || this.metrics()?.activityTrends || [];
  });

  protected readonly photosSvgPath = computed(() => {
    const trends = this.trendPoints();
    if (trends.length === 0) return 'M 0,100 L 500,100';
    const maxVal = Math.max(...trends.map((t) => Math.max(t.photos, t.prints)), 5);

    const points = trends.map((t, index) => {
      const x = (index / (trends.length - 1 || 1)) * 500;
      const y = 110 - (t.photos / maxVal) * 90;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    return `M ${points.join(' L ')}`;
  });

  protected readonly printsSvgPath = computed(() => {
    const trends = this.trendPoints();
    if (trends.length === 0) return 'M 0,100 L 500,100';
    const maxVal = Math.max(...trends.map((t) => Math.max(t.photos, t.prints)), 5);

    const points = trends.map((t, index) => {
      const x = (index / (trends.length - 1 || 1)) * 500;
      const y = 110 - (t.prints / maxVal) * 90;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    return `M ${points.join(' L ')}`;
  });

  protected readonly lastPointCoord = computed(() => {
    const trends = this.trendPoints();
    if (trends.length === 0) return { x: 500, y: 35 };
    const maxVal = Math.max(...trends.map((t) => Math.max(t.photos, t.prints)), 5);
    const lastPhoto = trends[trends.length - 1].photos;
    const y = 110 - (lastPhoto / maxVal) * 90;
    return { x: 500, y: Number(y.toFixed(1)) };
  });

  protected readonly storageUsedPercent = computed(() => {
    return this.metrics()?.cards?.storage?.storageUsedPercent ?? 0;
  });

  protected readonly storageFreePercent = computed(() => {
    return Math.max(0, 100 - this.storageUsedPercent());
  });

  protected readonly storageDashArray = computed(() => {
    const used = this.storageUsedPercent();
    return `${used}, 100`;
  });

  ngOnInit(): void {
    this.loadMetrics();
    void this.loadSections();
  }

  loadMetrics(): void {
    this.isLoading.set(true);
    void this.loadMediaUsage();
    this._dashboardService.getSuperAdminMetrics().subscribe({
      next: (data) => {
        this.metrics.set(data);
        this.isLoading.set(false);
      },
      error: () => {
        this.isLoading.set(false);
      },
    });
  }

  reloadMetrics(): void {
    this.loadMetrics();
    this._toastService.info('Datos actualizados', 'Ya ves los datos más recientes.');
  }

  runQuickPurge(): void {
    this.isPurging.set(true);
    this._toastService.info('Limpiando', 'Borrando las galerías vencidas para liberar espacio…');

    this._settingsService.runManualPurge().subscribe({
      next: (res) => {
        this.isPurging.set(false);
        this._toastService.success(
          'Espacio Liberado',
          `Se procesaron ${res.expiredEventsCount} eventos y se liberaron ${res.deletedPhotosCount} fotos.` +
            (res.cloudinaryPurgeRequested ? ` Borrando ${res.pendingAssets ?? 0} archivo(s) en segundo plano.` : '')
        );
        this.loadMetrics();
      },
      error: (err) => {
        this.isPurging.set(false);
        this._toastService.error('Error', err?.message || 'No se pudo completar la limpieza.');
      },
    });
  }

  // Generación de Reporte Ejecutivo Completo en PDF con jsPDF + autoTable
  exportReport(): void {
    if (this.isGeneratingPdf()) return;
    this.isGeneratingPdf.set(true);
    this._toastService.info('Generando PDF', 'Reuniendo los datos de eventos, impresiones y equipo…');

    forkJoin({
      metrics: this._dashboardService.getSuperAdminMetrics(),
      events: this._eventsService.findAll(true),
      prints: this._printsService.findAll(undefined, true),
      users: this._usersService.findAll(true),
    }).subscribe({
      next: ({ metrics, events, prints, users }) => {
        this.buildPdfDocument(metrics, events, prints, users);
        this.isGeneratingPdf.set(false);
      },
      error: () => {
        this.isGeneratingPdf.set(false);
        this._toastService.error('Error al Generar PDF', 'No se pudieron cargar todos los datos necesarios.');
      },
    });
  }

  private buildPdfDocument(
    metricsData: SuperAdminMetricsResponseDto,
    eventsList: EventItemResponseDto[],
    printsList: PrintRequestItemDto[],
    usersList: AdminUserResponseDto[]
  ): void {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const currentUser = this._authService.currentUser();
    const emisorName = currentUser?.name || 'Dueño';
    const emisorEmail = currentUser?.email || 'admin@gocam360.com';
    const currentDate = new Date().toLocaleDateString('es-ES', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    // 1. Encabezado Ejecutivo Estilo Dark Obsidian
    doc.setFillColor(15, 23, 42); // Slate 900
    doc.rect(0, 0, 210, 38, 'F');

    doc.setTextColor(129, 140, 248); // Indigo 400
    doc.setFontSize(22);
    doc.setFont('helvetica', 'bold');
    doc.text(this.brand().name, 14, 16);

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(13);
    doc.text('REPORTE GENERAL', 14, 25);

    doc.setTextColor(148, 163, 184); // Slate 400
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.text('Eventos, fotos, impresiones y espacio usado', 14, 32);

    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text(`Fecha: ${currentDate}`, 145, 16);
    doc.text(`Emisor: ${emisorName}`, 145, 22);
    doc.text(`Perfil: Dueño`, 145, 28);

    let startY = 46;

    // 2. Sección: Resumen de Indicadores Clave (KPIs)
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text('1. RESUMEN', 14, startY);

    const cards = metricsData?.cards;
    const adminTotal = cards?.admins?.total ?? usersList.length;
    const adminActive = cards?.admins?.active ?? usersList.filter((u) => u.status).length;
    const adminInactive = cards?.admins?.inactive ?? adminTotal - adminActive;

    const eventTotal = cards?.events?.total ?? eventsList.length;
    const eventActive = cards?.events?.active ?? eventsList.filter((e) => e.status === 'ACTIVE').length;
    const eventFinished = cards?.events?.finished ?? eventTotal - eventActive;

    const usage = this.mediaUsage();
    const storageUsed = cards?.storage?.usedGB ?? 0;
    const storageLimit = cards?.storage?.limitGB ?? 10;
    const storagePercent = cards?.storage?.storageUsedPercent ?? 0;

    const totalPhotos = cards?.photos?.total ?? eventsList.reduce((acc, e) => acc + (e.totalPhotos || 0), 0);
    const totalPrints = cards?.prints?.total ?? printsList.filter((p) => p.status === 'PRINTED').length;

    autoTable(doc, {
      startY: startY + 4,
      head: [['Indicador', 'Valor', 'Detalle']],
      body: [
        ['Equipo', `${adminTotal} usuarios`, `${adminActive} activos • ${adminInactive} inactivos`],
        ['Eventos', `${eventTotal} eventos`, `${eventActive} en vivo • ${eventFinished} finalizados`],
        ['Fotos', `${totalPhotos} fotos`, `Fotos guardadas`],
        ['Impresiones Entregadas', `${totalPrints} impresiones`, `Pedidos ya impresos`],
        this.ownServer
          ? ['Espacio usado', `${storageUsed} GB de ${storageLimit} GB`, `${storagePercent}% del espacio disponible`]
          : ['Espacio usado', usage ? formatBytes(usage.bytes) : '—', usage ? `${usage.files} archivos` : 'Sin datos en este momento'],
      ],
      headStyles: { fillColor: [30, 27, 75], textColor: 255, fontStyle: 'bold', fontSize: 9 },
      bodyStyles: { fontSize: 8.5 },
      theme: 'striped',
    });

    startY = (doc as any).lastAutoTable.finalY + 10;

    // 3. Sección: Distribución de Eventos por Administrador (SuperAdmin vs Admins)
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text('2. DISTRIBUCIÓN DE EVENTOS POR PERSONA', 14, startY);

    const adminRows = usersList.map((user) => {
      const isSuper = user.role === 'SUPERADMIN';
      const userEvents = eventsList.filter(
        (e) => e.adminId === user.id || (e.adminName && e.adminName.toLowerCase() === user.fullName.toLowerCase())
      );
      const eventNames = userEvents.length > 0 ? userEvents.map((e) => e.title).join(', ') : 'Sin eventos asignados';
      const photosCount = userEvents.reduce((acc, e) => acc + (e.totalPhotos || 0), 0);
      const printsCount = userEvents.reduce((acc, e) => acc + (e.totalPrints || 0), 0);
      const roleLabel = isSuper ? 'Dueño' : 'Operador';

      return [
        user.fullName || user.email,
        roleLabel,
        `${userEvents.length} eventos`,
        eventNames,
        `${photosCount} fotos`,
        `${printsCount} imp.`,
      ];
    });

    // En caso de que no haya usuarios cargados
    if (adminRows.length === 0) {
      adminRows.push(['Sin usuarios registrados', '—', '0 eventos', 'Sin eventos asignados', '0 fotos', '0 imp.']);
    }

    autoTable(doc, {
      startY: startY + 4,
      head: [['Persona', 'Rol', 'Eventos', 'Eventos a cargo', 'Fotos', 'Impresiones']],
      body: adminRows,
      headStyles: { fillColor: [79, 70, 229], textColor: 255, fontStyle: 'bold', fontSize: 8.5 },
      bodyStyles: { fontSize: 8 },
      columnStyles: {
        3: { cellWidth: 70 }, // Dar espacio a la lista de nombres de eventos
      },
      theme: 'grid',
    });

    startY = (doc as any).lastAutoTable.finalY + 10;

    // Si falta espacio en la página, agregar una página nueva
    if (startY > 220) {
      doc.addPage();
      startY = 20;
    }

    // 4. Sección: Detalle de Eventos y Copias Impresas por Evento
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text('3. DETALLE DE EVENTOS Y COPIAS DE IMPRESIÓN', 14, startY);

    const eventRows = eventsList.map((ev) => {
      const eventPrints = printsList.filter(
        (p) => (p.eventId === ev.id || (p.photo as any)?.eventId === ev.id) && p.status === 'PRINTED'
      );
      const totalCopies = eventPrints.reduce((acc, p) => acc + (p.quantity || 1), 0);
      const printsText = totalCopies > 0 ? `${totalCopies} copias impresas` : 'Sin impresiones registradas';
      const photosText = ev.totalPhotos > 0 ? `${ev.totalPhotos} fotos` : 'Sin fotos';

      return [
        ev.title,
        ev.hostName || 'Sin anfitrión',
        ev.adminName || 'Sin asignar',
        ev.accessCode || ev.uniqueCode || '—',
        photosText,
        printsText,
        ev.status === 'ACTIVE' ? 'EN VIVO' : 'FINALIZADO',
      ];
    });

    if (eventRows.length === 0) {
      eventRows.push(['Sin eventos registrados', '—', '—', '—', 'Sin fotos', 'Sin impresiones registradas', '—']);
    }

    autoTable(doc, {
      startY: startY + 4,
      head: [['Nombre del Evento', 'Anfitrión', 'Encargado', 'Código', 'Fotos', 'Impresiones', 'Estado']],
      body: eventRows,
      headStyles: { fillColor: [15, 118, 110], textColor: 255, fontStyle: 'bold', fontSize: 8.5 },
      bodyStyles: { fontSize: 8 },
      theme: 'striped',
    });

    // 5. Pie de Página con Numeración Dinámica de Páginas
    const totalPages = (doc as any).internal.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      doc.text(`Página ${i} de ${totalPages} — Documento confidencial de ${this.brand().name}`, 14, 290);
    }

    // Descargar el archivo PDF
    doc.save(`reporte_ejecutivo_${new Date().toISOString().substring(0, 10)}.pdf`);
    this._toastService.success('Reporte descargado', 'El PDF está en tus descargas.');
  }
}