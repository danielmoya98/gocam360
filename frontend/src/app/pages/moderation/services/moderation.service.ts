import { Injectable, inject } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from '../../../core/services/supabase.service';
import { CloudinaryService } from '../../../core/services/cloudinary.service';

export type ModerationStatus = 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';

export interface ModerationEventDto {
  id: string;
  name: string;
  status: string;
  moderationEnabled: boolean;
}

export interface ModerationPhotoDto {
  id: string;
  eventId: string;
  thumbUrl: string;
  fullUrl: string;
  guestName: string;
  uploadedAt: string;
  status: ModerationStatus;
}

/**
 * Moderación de fotos de invitados antes de que lleguen al Muro en Vivo.
 * La RLS ya limita los datos: un operador solo ve sus eventos.
 */
@Injectable({ providedIn: 'root' })
export class ModerationService {
  private readonly _supabase = inject(SupabaseService);
  private readonly _cloudinary = inject(CloudinaryService);

  async loadEvents(): Promise<ModerationEventDto[]> {
    const { data, error } = await this._supabase
      .from('events')
      .select('id, name, status, moderation_enabled')
      .in('status', ['ACTIVE', 'FINISHED'])
      .order('event_date', { ascending: false });

    if (error) throw new Error(error.message);
    return (data ?? []).map((e: any) => ({
      id: e.id,
      name: e.name,
      status: e.status,
      moderationEnabled: e.moderation_enabled === true,
    }));
  }

  async loadPhotos(eventId: string, status: ModerationStatus): Promise<ModerationPhotoDto[]> {
    const { data, error } = await this._supabase
      .from('photos')
      .select('id, event_id, storage_path, guest_name, uploaded_at, status')
      .eq('event_id', eventId)
      .eq('status', status)
      .eq('media_type', 'IMAGE') // los videos 360 los carga el staff, ya aprobados
      .order('uploaded_at', { ascending: status === 'PENDING_REVIEW' })
      .limit(200);

    if (error) throw new Error(error.message);
    return (data ?? []).map((row: any) => this.mapRow(row));
  }

  async setStatus(photoIds: string[], status: ModerationStatus): Promise<void> {
    if (!photoIds.length) return;
    const { error } = await this._supabase.from('photos').update({ status }).in('id', photoIds);
    if (error) throw new Error(error.message);
  }

  async setModeration(eventId: string, enabled: boolean): Promise<void> {
    const { error } = await this._supabase
      .from('events')
      .update({ moderation_enabled: enabled })
      .eq('id', eventId);
    if (error) throw new Error(error.message);
  }

  subscribe(eventId: string, onChange: (row: any, type: string) => void): RealtimeChannel {
    return this._supabase.subscribeToChannel(
      `moderation-${eventId}-${Date.now()}`,
      'photos',
      (payload) => onChange(payload.new ?? payload.old, payload.eventType),
      `event_id=eq.${eventId}`
    );
  }

  unsubscribe(channel: RealtimeChannel): void {
    this._supabase.removeChannel(channel);
  }

  mapRow(row: any): ModerationPhotoDto {
    return {
      id: row.id,
      eventId: row.event_id,
      thumbUrl: this._cloudinary.getOptimizedUrl(row.storage_path, { width: 480, height: 480, crop: 'fill' }),
      fullUrl: this._cloudinary.getOptimizedUrl(row.storage_path, { width: 1600 }),
      guestName: row.guest_name || 'Invitado',
      uploadedAt: row.uploaded_at,
      status: row.status,
    };
  }
}
