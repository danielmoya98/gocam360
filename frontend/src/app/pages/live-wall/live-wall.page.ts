import { Component, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { SupabaseService } from '../../core/services/supabase.service';
import { ToastService } from '../../shared/services/toast.service';
import { RealtimeChannel } from '@supabase/supabase-js';
import { CloudinaryService } from '../../core/services/cloudinary.service';

export interface LiveWallPhotoDto {
  id: string;
  storagePath: string;
  guestName: string;
  uploadedAt: string | Date;
  likesCount: number;
  mediaType?: 'IMAGE' | 'VIDEO';
  /** Videos 360°: URL reproducible (efecto + logo); storagePath queda como póster */
  playbackUrl?: string;
}

export interface LiveWallDataDto {
  id: string;
  name: string;
  accessCode: string;
  qrToken: string;
  primaryColor?: string;
  logoUrl?: string;
  videoEffect?: string;
  photos: LiveWallPhotoDto[];
}

@Component({
  selector: 'app-live-wall-page',
  standalone: true,
  imports: [IconComponent, DatePipe, RouterLink],
  templateUrl: './live-wall.page.html',
  styleUrl: './live-wall.page.css',
})
export class LiveWallPage implements OnInit, OnDestroy {
  private readonly _route = inject(ActivatedRoute);
  private readonly _supabase = inject(SupabaseService);
  private readonly _toast = inject(ToastService);
  private readonly _cloudinary = inject(CloudinaryService);

  private realtimeChannel?: RealtimeChannel;
  private rotationInterval: any;

  protected readonly isLoading = signal(true);
  protected readonly eventData = signal<LiveWallDataDto | null>(null);
  protected readonly activePhotoIndex = signal(0);
  protected readonly currentPhoto = signal<LiveWallPhotoDto | null>(null);
  protected readonly isSpotlightNew = signal(false);

  ngOnInit(): void {
    const param =
      this._route.snapshot.paramMap.get('id') ||
      this._route.snapshot.queryParamMap.get('code') ||
      this._route.snapshot.queryParamMap.get('event') ||
      '';

    if (!param) {
      this.isLoading.set(false);
      this._toast.error('Parámetro requerido', 'No se proporcionó código ni ID de evento.');
      return;
    }

    // 1. Carga inicial de datos desde Supabase
    this.loadWallData(param);

    // 2. Timer de rotación local cada 6 segundos
    this.startRotationTimer();
  }

  ngOnDestroy(): void {
    if (this.rotationInterval) clearInterval(this.rotationInterval);
    if (this.realtimeChannel) {
      this.realtimeChannel.unsubscribe();
    }
  }

  private startRotationTimer(): void {
    if (this.rotationInterval) clearInterval(this.rotationInterval);
    this.rotationInterval = setInterval(() => this.rotatePhoto(), 6000);
  }

  private async loadWallData(idOrCode: string): Promise<void> {
    try {
      this.isLoading.set(true);

      // 1. RPC: evento (por id, código o qr_token) + últimas 100 fotos
      const { data: eventRow, error: eventError } = await this._supabase.rpc('get_live_wall', {
        p_code: idOrCode.trim(),
      });

      if (eventError || !eventRow) {
        throw new Error(eventError?.message || 'Evento no encontrado');
      }

      const photoRows: any[] = eventRow.photos || [];

      const photos: LiveWallPhotoDto[] = (photoRows || []).map((row: any) =>
        this.mapRow(row, eventRow.video_effect, eventRow.logo_url)
      );

      const wallData: LiveWallDataDto = {
        id: eventRow.id,
        name: eventRow.name || 'Muro 360° En Vivo',
        accessCode: eventRow.access_code || 'GOCAM360',
        qrToken: eventRow.qr_token || eventRow.access_code || '',
        primaryColor: eventRow.primary_color || '#10b981',
        logoUrl: eventRow.logo_url,
        videoEffect: eventRow.video_effect,
        photos,
      };

      this.eventData.set(wallData);
      this.isLoading.set(false);

      if (photos.length > 0) {
        this.activePhotoIndex.set(0);
        this.currentPhoto.set(photos[0]);
      }

      // 3. Suscripción en Tiempo Real con Supabase Realtime
      this.setupRealtimeSubscription(eventRow.id);
    } catch (err: any) {
      this.isLoading.set(false);
      this._toast.error('Error de Conexión', err?.message || 'No se pudo conectar con el proyector.');
    }
  }

  private mapRow(row: any, videoEffect?: string, logoUrl?: string): LiveWallPhotoDto {
    const isVideo = row.media_type === 'VIDEO';
    const path = row.storage_path || row.thumbnail_path || '';
    return {
      id: row.id,
      storagePath: isVideo ? this._cloudinary.videoPosterUrl(path, 1280) : path,
      guestName: row.guest?.name || row.guest_name || 'Invitado',
      uploadedAt: row.uploaded_at || new Date(),
      likesCount: row.likes_count || 0,
      mediaType: isVideo ? 'VIDEO' : 'IMAGE',
      playbackUrl: isVideo ? this._cloudinary.videoUrl(path, { effect: videoEffect, logoUrl, maxWidth: 1280 }) : undefined,
    };
  }

  private setupRealtimeSubscription(eventId: string): void {
    if (this.realtimeChannel) {
      this.realtimeChannel.unsubscribe();
    }

    this.realtimeChannel = this._supabase.subscribeToChannel(
      `live-wall-events-${eventId}-${Date.now()}`,
      'photos',
      (payload) => this.handleIncomingRealtimePhoto(payload, eventId),
      `event_id=eq.${eventId}`
    );
  }

  private async handleIncomingRealtimePhoto(payload: any, _eventId: string): Promise<void> {
    const row = payload.new;
    const currentWall = this.eventData();
    if (!row?.id || !currentWall) return;

    const alreadyShown = currentWall.photos.some((p) => p.id === row.id);
    // El muro puede proyectarse desde la sesión del operador, que también recibe
    // fotos pendientes de moderación: solo se muestran las APPROVED.
    const isApproved = (row.status ?? 'APPROVED') === 'APPROVED';

    if (!isApproved) {
      if (alreadyShown) {
        this.eventData.set({ ...currentWall, photos: currentWall.photos.filter((p) => p.id !== row.id) });
        if (this.currentPhoto()?.id === row.id) this.rotatePhoto();
      }
      return;
    }

    if (alreadyShown) {
      // Actualización de likes
      const updatedPhotos = currentWall.photos.map((p) =>
        p.id === row.id ? { ...p, likesCount: row.likes_count ?? p.likesCount } : p
      );
      this.eventData.set({ ...currentWall, photos: updatedPhotos });
      if (this.currentPhoto()?.id === row.id) {
        this.currentPhoto.update((p) => (p ? { ...p, likesCount: row.likes_count ?? p.likesCount } : null));
      }
      return;
    }

    // Foto nueva (insertada ya aprobada, o recién aprobada por el operador)
    const newPhoto = this.mapRow(row, currentWall.videoEffect, currentWall.logoUrl);

    this.eventData.set({ ...currentWall, photos: [newPhoto, ...currentWall.photos] });

    // Iluminar inmediatamente la foto nueva y reiniciar la rotación
    this.activePhotoIndex.set(0);
    this.currentPhoto.set(newPhoto);
    this.isSpotlightNew.set(true);
    setTimeout(() => this.isSpotlightNew.set(false), 3500);
    this.startRotationTimer();
  }

  private rotatePhoto(): void {
    const photos = this.eventData()?.photos;
    if (!photos || photos.length === 0) return;

    const nextIndex = (this.activePhotoIndex() + 1) % photos.length;
    this.activePhotoIndex.set(nextIndex);
    this.currentPhoto.set(photos[nextIndex]);
  }

  selectPhotoIndex(idx: number): void {
    const photos = this.eventData()?.photos;
    if (!photos || !photos[idx]) return;

    this.activePhotoIndex.set(idx);
    this.currentPhoto.set(photos[idx]);
    this.startRotationTimer();
  }

  // Generador dinámico de URL del código QR para ser escaneado desde la proyección
  getQrCodeUrl(): string {
    const code = this.eventData()?.accessCode;
    if (!code) return '';
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://gocam360.com';
    const joinUrl = `${origin}/guest/event-join?code=${encodeURIComponent(code)}`;
    return `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(joinUrl)}`;
  }
}
