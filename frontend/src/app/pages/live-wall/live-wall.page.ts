import { Component, computed, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { BrandMarkComponent } from '../../shared/ui/brand-mark/brand-mark.component';
import { SupabaseService } from '../../core/services/supabase.service';
import { ToastService } from '../../shared/services/toast.service';
import { BrandingService } from '../../core/services/branding.service';
import { RealtimeChannel } from '@supabase/supabase-js';
import { CloudinaryService } from '../../core/services/cloudinary.service';
import { qrDataUrl } from '../../shared/utils/qr';

export interface LiveWallPhotoDto {
  id: string;
  storagePath: string;
  /** Versión liviana para los mosaicos chicos (cae a storagePath si no hay miniatura) */
  thumbPath: string;
  guestName: string;
  uploadedAt: string | Date;
  likesCount: number;
  /** Tira de fotos (vertical 5x15): se muestra entera, sin recortar */
  isStrip?: boolean;
}

export interface LiveWallDataDto {
  id: string;
  name: string;
  accessCode: string;
  qrToken: string;
  primaryColor?: string;
  logoUrl?: string;
  photos: LiveWallPhotoDto[];
}

/** Espera a que el navegador tenga la imagen (máx. 8 s; si falla se muestra igual). */
function preload(url: string): Promise<void> {
  if (!url || typeof Image === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    const img = new Image();
    const done = () => resolve();
    const timer = setTimeout(done, 8000);
    img.onload = img.onerror = () => {
      clearTimeout(timer);
      done();
    };
    img.src = url;
  });
}

/** Mosaicos chicos del muro (además de la foto grande). */
const SMALL_TILES = 4;
/** Cada cuánto cambia un mosaico (uno por vez, en ronda). */
const TICK_MS = 3500;

/**
 * Muro en vivo (proyector del salón): mosaico con una foto grande, hasta cuatro chicas y
 * una columna con el QR del evento. Los mosaicos cambian de a uno, en ronda, sin repetir
 * una foto en pantalla; una foto nueva entra directo a la grande con el color del evento.
 */
@Component({
  selector: 'app-live-wall-page',
  standalone: true,
  imports: [IconComponent, RouterLink, BrandMarkComponent],
  templateUrl: './live-wall.page.html',
  styleUrl: './live-wall.page.css',
})
export class LiveWallPage implements OnInit, OnDestroy {
  private readonly _route = inject(ActivatedRoute);
  private readonly _supabase = inject(SupabaseService);
  private readonly _toast = inject(ToastService);
  private readonly _cloudinary = inject(CloudinaryService);
  protected readonly brand = inject(BrandingService).brand;

  private realtimeChannel?: RealtimeChannel;
  private tickTimer?: ReturnType<typeof setInterval>;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private spotlightTimer?: ReturnType<typeof setTimeout>;
  /** Próximo mosaico a cambiar (0 = la grande) y posición en la cola de fotos */
  private nextTile = 1;
  private ticking = false;
  private queueCursor = 0;

  protected readonly isLoading = signal(true);
  protected readonly eventData = signal<LiveWallDataDto | null>(null);
  /** Ids mostrados: [grande, chica1..chica4] */
  protected readonly tileIds = signal<string[]>([]);
  protected readonly spotlightId = signal<string | null>(null);
  /** Controles visibles solo mientras se mueve el mouse (en el proyector no estorban) */
  protected readonly controlsVisible = signal(true);
  protected readonly isFullscreen = signal(false);

  protected readonly photoCount = computed(() => this.eventData()?.photos.length ?? 0);

  protected readonly tiles = computed(() => {
    const byId = new Map((this.eventData()?.photos ?? []).map((p) => [p.id, p]));
    return this.tileIds()
      .map((id) => byId.get(id))
      .filter((p): p is LiveWallPhotoDto => !!p);
  });
  protected readonly hero = computed(() => this.tiles()[0] ?? null);
  protected readonly smallTiles = computed(() => this.tiles().slice(1));
  /** Distribución del mosaico según cuántas fotos hay (1, 2, 3 o 5 mosaicos) */
  protected readonly layout = computed(() => {
    const n = this.tiles().length;
    return n >= 5 ? 'full' : n >= 3 ? 'three' : n === 2 ? 'two' : 'one';
  });

  protected readonly eventColor = computed(() => {
    const c = this.eventData()?.primaryColor || this.brand().primaryColor || '#6C5CFF';
    return /^#[0-9a-f]{6}$/i.test(c) ? c : '#6C5CFF';
  });
  protected readonly eventInk = computed(() => {
    const hex = this.eventColor().slice(1);
    const [r, g, b] = [0, 2, 4].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.06 ? '#FFFFFF' : '#0B0A14';
  });

  protected readonly joinUrl = computed(() => {
    const code = this.eventData()?.accessCode;
    if (!code) return '';
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/guest/event-join?code=${encodeURIComponent(code)}`;
  });
  protected readonly qrUrl = computed(() => (this.joinUrl() ? qrDataUrl(this.joinUrl(), { margin: 2 }) : ''));

  private readonly onFullscreenChange = () => this.isFullscreen.set(!!document.fullscreenElement);

  ngOnInit(): void {
    const param =
      this._route.snapshot.paramMap.get('id') ||
      this._route.snapshot.queryParamMap.get('code') ||
      this._route.snapshot.queryParamMap.get('event') ||
      '';

    if (!param) {
      this.isLoading.set(false);
      this._toast.error('Falta el evento', 'Abre el muro desde la página del evento o con su código.');
      return;
    }

    document.addEventListener('fullscreenchange', this.onFullscreenChange);
    this.showControls();
    this.loadWallData(param);
  }

  ngOnDestroy(): void {
    clearInterval(this.tickTimer);
    clearTimeout(this.idleTimer);
    clearTimeout(this.spotlightTimer);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    this.realtimeChannel?.unsubscribe();
  }

  /** Muestra los controles y el cursor; se esconden tras 3 s sin mover el mouse. */
  protected showControls(): void {
    this.controlsVisible.set(true);
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.controlsVisible.set(false), 3000);
  }

  protected toggleFullscreen(): void {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => undefined);
  }

  private async loadWallData(idOrCode: string): Promise<void> {
    try {
      this.isLoading.set(true);
      // RPC: evento (por id, código o qr_token) + últimas 100 fotos aprobadas
      const { data: eventRow, error } = await this._supabase.rpc('get_live_wall', { p_code: idOrCode.trim() });
      if (error || !eventRow) throw new Error(error?.message || 'Evento no encontrado');

      const photos = ((eventRow.photos as any[]) || []).map((row) => this.mapRow(row));

      this.eventData.set({
        id: eventRow.id,
        name: eventRow.name || 'Muro en vivo',
        accessCode: eventRow.access_code || '',
        qrToken: eventRow.qr_token || eventRow.access_code || '',
        primaryColor: eventRow.primary_color,
        logoUrl: eventRow.logo_url,
        photos,
      });
      const first = photos.slice(0, 1 + SMALL_TILES);
      // Se precargan las primeras para que el mosaico no aparezca con huecos oscuros
      await Promise.all(first.map((p, i) => preload(i === 0 ? p.storagePath : p.thumbPath)));
      this.tileIds.set(first.map((p) => p.id));
      this.queueCursor = this.tileIds().length;
      this.isLoading.set(false);

      this.startTicker();
      this.setupRealtimeSubscription(eventRow.id);
    } catch (err: any) {
      this.isLoading.set(false);
      this._toast.error('No se pudo abrir el muro', err?.message || 'Revisa la conexión del proyector.');
    }
  }

  private mapRow(row: any): LiveWallPhotoDto {
    const path = row.storage_path || row.thumbnail_path || '';
    return {
      id: row.id,
      storagePath: this._cloudinary.getOptimizedUrl(path, { width: 1920 }),
      thumbPath: this._cloudinary.getOptimizedUrl(path, { width: 720 }),
      guestName: row.guest?.name || row.guest_name || 'Invitado',
      uploadedAt: row.uploaded_at || new Date(),
      likesCount: row.likes_count || 0,
      // is_strip: RPC del muro; strip_parts: fila que llega en vivo
      isStrip: row.is_strip === true || Array.isArray(row.strip_parts) || path.includes('/media/v1/strip/'),
    };
  }

  private startTicker(): void {
    clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
  }

  /**
   * Cambia un solo mosaico por la siguiente foto que no esté en pantalla.
   * La grande cambia una vez por ronda; con pocas fotos no hay nada que rotar.
   */
  private async tick(): Promise<void> {
    if (this.ticking) return;
    const photos = this.eventData()?.photos ?? [];
    const shown = this.tileIds();
    if (photos.length <= shown.length) {
      // Pocas fotos: solo se completan los mosaicos si llegaron nuevas
      if (shown.length < Math.min(photos.length, 1 + SMALL_TILES)) this.fillTiles();
      return;
    }
    let candidate: LiveWallPhotoDto | undefined;
    for (let i = 0; i < photos.length && !candidate; i++) {
      const p = photos[(this.queueCursor + i) % photos.length];
      if (!shown.includes(p.id)) {
        candidate = p;
        this.queueCursor = (this.queueCursor + i + 1) % photos.length;
      }
    }
    if (!candidate) return;

    const slot = this.nextTile % shown.length;
    // No se pisa la foto recién llegada mientras está destacada
    if (shown[slot] === this.spotlightId()) {
      this.nextTile++;
      return;
    }
    // Se cambia recién cuando la foto ya cargó (sin destellos oscuros)
    this.ticking = true;
    await preload(slot === 0 ? candidate.storagePath : candidate.thumbPath);
    this.ticking = false;
    if (this.tileIds() !== shown) return; // llegó otra foto mientras cargaba
    const next = [...shown];
    next[slot] = candidate.id;
    this.tileIds.set(next);
    this.nextTile = (this.nextTile + 1) % shown.length;
  }

  private fillTiles(): void {
    const photos = this.eventData()?.photos ?? [];
    const shown = new Set(this.tileIds());
    const extra = photos.filter((p) => !shown.has(p.id)).map((p) => p.id);
    this.tileIds.set([...this.tileIds(), ...extra].slice(0, 1 + SMALL_TILES));
  }

  private setupRealtimeSubscription(eventId: string): void {
    this.realtimeChannel?.unsubscribe();
    this.realtimeChannel = this._supabase.subscribeToChannel(
      `live-wall-events-${eventId}-${Date.now()}`,
      'photos',
      (payload) => this.handleIncomingRealtimePhoto(payload),
      `event_id=eq.${eventId}`
    );
  }

  private async handleIncomingRealtimePhoto(payload: any): Promise<void> {
    const row = payload.new;
    const wall = this.eventData();
    if (!wall) return;

    // Borrado: se quita del muro
    if (payload.eventType === 'DELETE' || !row?.id) {
      const id = payload.old?.id;
      if (id) this.removePhoto(id);
      return;
    }

    const alreadyShown = wall.photos.some((p) => p.id === row.id);
    // El muro puede proyectarse desde la sesión del operador, que también recibe
    // fotos pendientes de moderación: solo se muestran las APPROVED.
    const isApproved = (row.status ?? 'APPROVED') === 'APPROVED';

    if (!isApproved) {
      if (alreadyShown) this.removePhoto(row.id);
      return;
    }

    if (alreadyShown) {
      // Actualización de likes
      this.eventData.set({
        ...wall,
        photos: wall.photos.map((p) => (p.id === row.id ? { ...p, likesCount: row.likes_count ?? p.likesCount } : p)),
      });
      return;
    }

    // Foto nueva: entra a la grande, la anterior grande pasa a la primera chica
    const photo = this.mapRow(row);
    // La grande actual baja a un mosaico chico: también se precarga su miniatura
    await Promise.all([preload(photo.storagePath), preload(this.hero()?.thumbPath ?? '')]);
    const current = this.eventData();
    if (!current || current.photos.some((p) => p.id === photo.id)) return;
    this.eventData.set({ ...current, photos: [photo, ...current.photos] });
    this.tileIds.set([photo.id, ...this.tileIds()].slice(0, 1 + SMALL_TILES));
    this.queueCursor = (this.queueCursor + 1) % Math.max(1, current.photos.length + 1);
    this.nextTile = 1;

    this.spotlightId.set(photo.id);
    clearTimeout(this.spotlightTimer);
    this.spotlightTimer = setTimeout(() => this.spotlightId.set(null), 8000);
    this.startTicker();
  }

  private removePhoto(id: string): void {
    const wall = this.eventData();
    if (!wall) return;
    this.eventData.set({ ...wall, photos: wall.photos.filter((p) => p.id !== id) });
    this.tileIds.set(this.tileIds().filter((t) => t !== id));
    if (this.spotlightId() === id) this.spotlightId.set(null);
    this.fillTiles();
  }
}
