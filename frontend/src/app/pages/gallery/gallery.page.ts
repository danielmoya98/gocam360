import { Component, inject, signal, computed, OnInit, OnDestroy, HostListener } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { SupabaseService } from '../../core/services/supabase.service';
import { CloudinaryService } from '../../core/services/cloudinary.service';
import { ToastService } from '../../shared/services/toast.service';
import { RealtimeChannel } from '@supabase/supabase-js';
import { BrandingService } from '../../core/services/branding.service';
import { inkOn, safeEventColor } from '../../shared/utils/event-color';

export interface PublicGalleryPhotoDto {
  id: string;
  storagePath: string;
  thumbnailPath?: string;
  uploadedAt: string | Date;
  likesCount: number;
  guestName: string;
  width?: number;
  height?: number;
}

export interface PublicGalleryEventDto {
  id: string;
  name: string;
  description?: string;
  coverImage?: string;
  logoUrl?: string;
  hostName?: string;
  location?: string;
  eventDate?: string | Date;
  accessCode?: string;
  galleryToken?: string;
  primaryColor?: string;
}

@Component({
  selector: 'app-gallery-page',
  standalone: true,
  imports: [IconComponent, DatePipe, RouterLink],
  templateUrl: './gallery.page.html',
  styleUrl: './gallery.page.css',
})
export class GalleryPage implements OnInit, OnDestroy {
  private readonly _route = inject(ActivatedRoute);
  private readonly _supabase = inject(SupabaseService);
  private readonly _toast = inject(ToastService);
  private readonly _cloudinary = inject(CloudinaryService);
  protected readonly brand = inject(BrandingService).brand;

  private realtimeChannel?: RealtimeChannel;

  protected readonly isLoading = signal(true);
  protected readonly eventData = signal<PublicGalleryEventDto | null>(null);
  protected readonly photos = signal<PublicGalleryPhotoDto[]>([]);

  // Estado del Lightbox / Visor Fullscreen
  protected readonly lightboxPhoto = signal<PublicGalleryPhotoDto | null>(null);
  protected readonly likedPhotoIds = signal<Set<string>>(new Set());

  // Estado de descarga ZIP
  protected readonly isGeneratingZip = signal(false);
  protected readonly zipProgressText = signal('');

  /** Color del evento (lo elige el operador) y el texto legible encima. */
  protected readonly eventColor = computed(() =>
    safeEventColor(this.eventData()?.primaryColor, safeEventColor(this.brand().primaryColor))
  );
  protected readonly eventInk = computed(() => inkOn(this.eventColor()));

  /** Portada: la foto principal del evento o, si no tiene, la primera foto horizontal del álbum. */
  protected readonly heroImage = computed(() => {
    const cover = this.eventData()?.coverImage;
    if (cover) return this._cloudinary.getOptimizedUrl(cover, { width: 2000 });
    const list = this.photos();
    const wide = list.find((p) => (p.width ?? 0) > (p.height ?? 0)) ?? list[0];
    return wide ? this._cloudinary.getOptimizedUrl(wide.storagePath, { width: 2000 }) : '';
  });
  protected readonly heroLoaded = signal(false);

  /** Posición de la foto abierta en el visor ("3 de 16"). */
  protected readonly lightboxIndex = computed(() => {
    const p = this.lightboxPhoto();
    return p ? this.photos().findIndex((x) => x.id === p.id) + 1 : 0;
  });

  protected readonly totalLikes = computed(() =>
    this.photos().reduce((acc, p) => acc + (p.likesCount || 0), 0)
  );

  ngOnInit(): void {
    const token =
      this._route.snapshot.paramMap.get('token') ||
      this._route.snapshot.queryParamMap.get('code') ||
      this._route.snapshot.queryParamMap.get('event') ||
      '';

    this.loadLikedPhotosFromStorage();

    if (token) {
      this.loadGalleryData(token);
    } else {
      this.isLoading.set(false);
      this._toast.error('Enlace inválido', 'No se especificó un token de galería.');
    }
  }

  ngOnDestroy(): void {
    if (this.realtimeChannel) {
      this.realtimeChannel.unsubscribe();
    }
  }

  private loadLikedPhotosFromStorage(): void {
    try {
      if (typeof window !== 'undefined') {
        const stored = localStorage.getItem('gocam_liked_photos');
        if (stored) {
          this.likedPhotoIds.set(new Set(JSON.parse(stored)));
        }
      }
    } catch {
      // Ignorar error de storage
    }
  }

  private saveLikedPhotosToStorage(): void {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(
          'gocam_liked_photos',
          JSON.stringify(Array.from(this.likedPhotoIds()))
        );
      }
    } catch {
      // Ignorar error de storage
    }
  }

  private async loadGalleryData(tokenOrCode: string): Promise<void> {
    try {
      this.isLoading.set(true);
      // RPC: busca por gallery_token o código exacto y devuelve evento + fotos.
      const { data: gallery, error: galleryError } = await this._supabase.rpc('get_public_gallery', {
        p_token: tokenOrCode.trim(),
      });

      if (galleryError || !gallery?.event) {
        throw new Error(galleryError?.message || 'Galería no encontrada o código expirado');
      }

      const eventRow = gallery.event;

      const event: PublicGalleryEventDto = {
        id: eventRow.id,
        name: eventRow.name || 'Álbum del Evento',
        description: eventRow.description,
        coverImage: eventRow.cover_image,
        logoUrl: eventRow.logo_url,
        hostName: eventRow.host_name,
        location: eventRow.location,
        eventDate: eventRow.event_date,
        accessCode: eventRow.access_code,
        galleryToken: eventRow.gallery_token,
        primaryColor: eventRow.primary_color,
      };

      this.eventData.set(event);

      const photoRows: any[] = gallery.photos || [];

      const photos: PublicGalleryPhotoDto[] = (photoRows || []).map((row: any) => this.mapRow(row));

      this.photos.set(photos);
      this.isLoading.set(false);

      // Enlace directo a una foto (?item={id})
      const itemId = this._route.snapshot.queryParamMap.get('item');
      const item = itemId ? photos.find((p) => p.id === itemId) : null;
      if (item) this.openLightbox(item);

      // Suscripción en tiempo real para likes o nuevas fotos
      this.setupRealtimeSubscription(event.id);
    } catch (err: any) {
      this.isLoading.set(false);
      this._toast.error('Error al cargar galería', err?.message || 'No se pudo abrir el álbum.');
    }
  }

  private setupRealtimeSubscription(eventId: string): void {
    if (this.realtimeChannel) {
      this.realtimeChannel.unsubscribe();
    }

    this.realtimeChannel = this._supabase.subscribeToChannel(
      `public-gallery-${eventId}-${Date.now()}`,
      'photos',
      (payload) => this.handleRealtimeEvent(payload, eventId),
      `event_id=eq.${eventId}`
    );
  }

  private async handleRealtimeEvent(payload: any, _eventId: string): Promise<void> {
    const row = payload.new;
    if (!row?.id) return;

    const alreadyShown = this.photos().some((p) => p.id === row.id);
    const isApproved = (row.status ?? 'APPROVED') === 'APPROVED';

    if (!isApproved) {
      if (alreadyShown) {
        this.photos.update((list) => list.filter((p) => p.id !== row.id));
      }
      return;
    }

    if (alreadyShown) {
      this.photos.update((list) =>
        list.map((p) => (p.id === row.id ? { ...p, likesCount: row.likes_count ?? p.likesCount } : p))
      );
      if (this.lightboxPhoto()?.id === row.id) {
        this.lightboxPhoto.update((p) => (p ? { ...p, likesCount: row.likes_count ?? p.likesCount } : null));
      }
      return;
    }

    const newPhoto = this.mapRow(row);

    this.photos.update((list) => [newPhoto, ...list]);
    this._toast.info('Foto nueva', 'Se agregó una foto al álbum.');
  }

  /** Fila de la RPC o de Realtime → DTO. */
  private mapRow(row: any): PublicGalleryPhotoDto {
    const storagePath = row.storage_path || row.thumbnail_path || '';
    return {
      id: row.id,
      storagePath,
      thumbnailPath: this._cloudinary.getOptimizedUrl(storagePath, { width: 800 }),
      uploadedAt: row.uploaded_at || new Date(),
      likesCount: row.likes_count || 0,
      guestName: row.guest?.name || row.guest_name || 'Invitado',
      width: row.width,
      height: row.height,
    };
  }

  // Lightbox Navigation
  openLightbox(photo: PublicGalleryPhotoDto): void {
    this.lightboxPhoto.set(photo);
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(e: KeyboardEvent): void {
    if (!this.lightboxPhoto()) return;
    if (e.key === 'Escape') this.closeLightbox();
    else if (e.key === 'ArrowRight') this.navigateLightbox('next');
    else if (e.key === 'ArrowLeft') this.navigateLightbox('prev');
  }

  closeLightbox(): void {
    this.lightboxPhoto.set(null);
  }

  navigateLightbox(direction: 'prev' | 'next'): void {
    const current = this.lightboxPhoto();
    if (!current) return;

    const list = this.photos();
    const currentIndex = list.findIndex((p) => p.id === current.id);
    if (currentIndex === -1) return;

    if (direction === 'next') {
      const nextIndex = (currentIndex + 1) % list.length;
      this.lightboxPhoto.set(list[nextIndex]);
    } else {
      const prevIndex = (currentIndex - 1 + list.length) % list.length;
      this.lightboxPhoto.set(list[prevIndex]);
    }
  }

  // Like Interaction via RPC
  async toggleLike(photo: PublicGalleryPhotoDto, event?: Event): Promise<void> {
    if (event) event.stopPropagation();

    const alreadyLiked = this.likedPhotoIds().has(photo.id);
    if (alreadyLiked) {
      this._toast.info('Ya te gusta esta foto', 'Solo se cuenta un me gusta por foto.');
      return;
    }

    // Optimistic UI update
    this.likedPhotoIds.update((set) => {
      const copy = new Set(set);
      copy.add(photo.id);
      return copy;
    });
    this.saveLikedPhotosToStorage();

    this.photos.update((list) =>
      list.map((p) => (p.id === photo.id ? { ...p, likesCount: p.likesCount + 1 } : p))
    );
    if (this.lightboxPhoto()?.id === photo.id) {
      this.lightboxPhoto.update((p) => (p ? { ...p, likesCount: p.likesCount + 1 } : null));
    }

    try {
      await this._supabase.rpc('like_photo', { p_photo_id: photo.id });
    } catch {
      // Revert in case of error
      this.photos.update((list) =>
        list.map((p) => (p.id === photo.id ? { ...p, likesCount: Math.max(0, p.likesCount - 1) } : p))
      );
    }
  }

  // Descarga individual HD
  async downloadPhoto(photo: PublicGalleryPhotoDto, event?: Event): Promise<void> {
    if (event) event.stopPropagation();

    try {
      this._toast.info('Descargando', 'Iniciando descarga en alta definición...');
      const response = await fetch(photo.storagePath);
      if (!response.ok) throw new Error('Error al obtener la imagen');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);

      const a = document.createElement('a');
      a.href = url;
      a.download = `gocam360_${photo.guestName.replace(/\s+/g, '_')}_${Date.now()}.jpg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      this._toast.success('Descarga Lista', 'Fotografía guardada con éxito.');
    } catch {
      // Fallback: abrir en pestaña nueva
      window.open(photo.storagePath, '_blank');
    }
  }

  // Compartir en WhatsApp
  shareOnWhatsApp(photo: PublicGalleryPhotoDto, event?: Event): void {
    if (event) event.stopPropagation();
    const eventName = this.eventData()?.name || 'Evento 360°';
    const message = `¡Mira mi fotografía en el evento *${eventName}*! 📸✨\n${photo.storagePath}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank');
  }

  // Descarga masiva ZIP: el servidor arma el ZIP en Cloudinary (no usa la memoria del celular)
  async downloadAllZip(): Promise<void> {
    const event = this.eventData();
    if (!event || this.photos().length === 0) {
      this._toast.info('Sin fotos', 'No hay fotografías disponibles para descargar.');
      return;
    }

    this.isGeneratingZip.set(true);
    this.zipProgressText.set('Preparando el álbum…');
    try {
      const archive = await this._cloudinary.downloadEventArchive({ token: event.galleryToken || event.accessCode || '' });
      const parts = archive.parts.length;
      this._toast.success(
        'Álbum listo',
        parts > 1
          ? `Se descargan ${parts} archivos ZIP con ${archive.total} fotos en alta resolución.`
          : `Se descarga un ZIP con ${archive.total} fotos en alta resolución.`
      );
    } catch (err: any) {
      this._toast.error('Error de Descarga', err?.message || 'No se pudo generar el archivo ZIP. Inténtalo nuevamente.');
    } finally {
      this.isGeneratingZip.set(false);
    }
  }

  // Compartir álbum por WhatsApp
  shareGalleryWhatsApp(): void {
    const event = this.eventData();
    const url = typeof window !== 'undefined' ? window.location.href : '';
    const message = `¡Revive las mejores fotos 360° de *${event?.name || 'nuestro evento'}*! 📸✨ Mira el álbum completo aquí: ${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank');
  }

  // Copiar link de galería
  copyGalleryLink(): void {
    const url = typeof window !== 'undefined' ? window.location.href : '';
    navigator.clipboard.writeText(url).then(() => {
      this._toast.success('Enlace Copiado', 'Link del álbum copiado al portapapeles.');
    });
  }
}
