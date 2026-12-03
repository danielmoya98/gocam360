import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../../core/services/supabase.service';
import { CloudinaryService } from '../../../core/services/cloudinary.service';

export interface VideoEventDto {
  id: string;
  name: string;
  status: string;
  accessCode: string;
  galleryToken: string;
  videoEffect: string;
  logoUrl: string | null;
}

export interface VideoItemDto {
  id: string;
  label: string;
  storagePath: string;
  posterUrl: string;
  playbackUrl: string;
  downloadUrl: string;
  durationSeconds: number | null;
  uploadedAt: string;
  likesCount: number;
}

/** Tamaño máximo por video en el plan gratuito de Cloudinary. */
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

/**
 * Videos 360° del evento: los sube el operador desde la cabina y quedan en la
 * galería y el Muro en Vivo con el efecto y el logo del evento.
 */
@Injectable({ providedIn: 'root' })
export class VideosService {
  private readonly _supabase = inject(SupabaseService);
  private readonly _cloudinary = inject(CloudinaryService);

  async loadEvents(): Promise<VideoEventDto[]> {
    const { data, error } = await this._supabase
      .from('events')
      .select('id, name, status, access_code, gallery_token, video_effect, logo_url')
      .in('status', ['DRAFT', 'ACTIVE', 'FINISHED'])
      .order('event_date', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((e: any) => ({
      id: e.id,
      name: e.name,
      status: e.status,
      accessCode: e.access_code,
      galleryToken: e.gallery_token,
      videoEffect: e.video_effect || 'NONE',
      logoUrl: e.logo_url,
    }));
  }

  async loadVideos(event: VideoEventDto): Promise<VideoItemDto[]> {
    const { data, error } = await this._supabase
      .from('photos')
      .select('id, storage_path, guest_name, duration_seconds, uploaded_at, likes_count')
      .eq('event_id', event.id)
      .eq('media_type', 'VIDEO')
      .order('uploaded_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((row: any) => this.mapRow(row, event));
  }

  async upload(event: VideoEventDto, file: File, label: string, onProgress: (p: number) => void): Promise<VideoItemDto> {
    if (file.size > MAX_VIDEO_BYTES) {
      throw new Error(`"${file.name}" pesa ${Math.round(file.size / 1048576)} MB; el máximo es 100 MB.`);
    }
    const up = await this._cloudinary.uploadVideo(file, `gocam360/events/${event.id}/videos`, onProgress);
    const { data, error } = await this._supabase
      .from('photos')
      .insert({
        event_id: event.id,
        media_type: 'VIDEO',
        storage_path: up.secureUrl,
        original_path: up.secureUrl,
        thumbnail_path: this._cloudinary.videoPosterUrl(up.secureUrl),
        public_id: up.publicId,
        width: up.width,
        height: up.height,
        file_size: up.bytes,
        mime_type: `video/${up.format || 'mp4'}`,
        duration_seconds: up.duration ? Math.round(up.duration * 100) / 100 : null,
        guest_name: label.trim() || 'Video 360°',
      })
      .select('id, storage_path, guest_name, duration_seconds, uploaded_at, likes_count')
      .single();
    if (error || !data) throw new Error(error?.message || 'No se pudo registrar el video');
    return this.mapRow(data, event);
  }

  async rename(id: string, label: string): Promise<void> {
    const { error } = await this._supabase.from('photos').update({ guest_name: label.trim() || 'Video 360°' }).eq('id', id);
    if (error) throw new Error(error.message);
  }

  /** Borra la fila; el trigger encola el archivo para borrarlo de Cloudinary. */
  async remove(id: string): Promise<void> {
    const { error } = await this._supabase.from('photos').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }

  /** Enlace que abre el video directo en la galería pública (para el QR). */
  shareUrl(event: VideoEventDto, videoId: string): string {
    return `${window.location.origin}/gallery/${event.galleryToken}?item=${videoId}`;
  }

  qrImageUrl(url: string, size = 320): string {
    return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=8&data=${encodeURIComponent(url)}`;
  }

  private mapRow(row: any, event: VideoEventDto): VideoItemDto {
    const playbackUrl = this._cloudinary.videoUrl(row.storage_path, {
      effect: event.videoEffect,
      logoUrl: event.logoUrl,
      maxWidth: 1080,
    });
    return {
      id: row.id,
      label: row.guest_name || 'Video 360°',
      storagePath: row.storage_path,
      posterUrl: this._cloudinary.videoPosterUrl(row.storage_path),
      playbackUrl,
      downloadUrl: playbackUrl,
      durationSeconds: row.duration_seconds,
      uploadedAt: row.uploaded_at,
      likesCount: row.likes_count || 0,
    };
  }
}
