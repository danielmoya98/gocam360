import { Injectable, inject, signal } from '@angular/core';
import { Observable, from, of, tap } from 'rxjs';
import { SupabaseService } from '../../../core/services/supabase.service';
import { CloudinaryService } from '../../../core/services/cloudinary.service';
import {
  PrintRequestItemDto,
  PrintStatus,
  PrintRequestPhotoDto,
  PrintRequestGuestDto,
} from '../../../shared/models/print.model';
import { RealtimeChannel } from '@supabase/supabase-js';

export type { PrintRequestItemDto, PrintStatus, PrintRequestPhotoDto, PrintRequestGuestDto };

@Injectable({
  providedIn: 'root',
})
export class PrintsService {
  private readonly _supabase = inject(SupabaseService);
  private readonly _cloudinary = inject(CloudinaryService);

  private readonly _prints = signal<PrintRequestItemDto[] | null>(null);
  readonly prints = this._prints.asReadonly();

  /**
   * Mapea un registro relacional de public.print_requests a PrintRequestItemDto
   */
  private mapPrintRow(row: Record<string, any>): PrintRequestItemDto {
    const photo = row['photo'] || {};
    const guest = photo['guest'] || row['guest'] || {};
    const frame = photo['frame'] || {};
    const event = photo['event'] || row['event'] || {};

    return {
      id: row['id'],
      eventId: photo['event_id'] || event['id'] || row['event_id'] || '',
      photoId: row['photo_id'] || row['photoId'] || photo['id'],
      guestId: row['guest_id'] || row['guestId'] || guest['id'],
      status: row['status'] || 'PENDING',
      copies: row['quantity'] || row['copies'] || 1,
      quantity: row['quantity'] || row['copies'] || 1,
      createdAt: row['requested_at'] || row['created_at'] || new Date(),
      requestedAt: row['requested_at'] || row['created_at'],
      printedAt: row['printed_at'],
      eventTitle: event['name'] || 'Evento',
      notifyStatus: row['notify_status'] ?? null,
      notifyError: row['notify_error'] ?? null,
      agentId: row['agent_id'] ?? null,
      printError: row['print_error'] ?? null,
      photo: {
        id: photo['id'] || row['photo_id'],
        storagePath: photo['storage_path'] || photo['storagePath'] || photo['original_path'] || '',
        originalPath: photo['storage_path'] || '',
        thumbnailPath: photo['thumbnail_path'] || photo['storage_path'] || '',
        // Versión lista para imprimir: 10x15 a 300 dpi, marco aplicado, JPG q95.
        renderedPath: this._cloudinary.buildPrintUrl(photo['storage_path'] || '', {
          photoRowId: photo['id'] || row['photo_id'],
          isStrip: Array.isArray(photo['strip_parts']),
          frameOverlayUrl: frame['overlay_image'],
          width: photo['width'],
          height: photo['height'],
          caption: event['print_caption']
            ? { text: event['print_caption'], color: event['caption_color'], position: event['caption_position'] }
            : null,
          backgroundUrl: event['background_image'],
        }),
        width: photo['width'] || 1080,
        height: photo['height'] || 1920,
        guest: {
          id: guest['id'] || '',
          name: guest['name'] || 'Invitado',
          phone: guest['phone'] || '',
        },
        frame: frame['id']
          ? {
              id: frame['id'],
              name: frame['name'] || 'Marco',
            }
          : undefined,
      },
    };
  }

  /**
   * Obtiene la cola de impresiones global o filtrada por evento
   */
  findAll(eventId?: string, forceRefresh = false): Observable<PrintRequestItemDto[]> {
    if (this._prints() && !forceRefresh && !eventId) {
      return of(this._prints()!);
    }

    const fetchPromise = async (): Promise<PrintRequestItemDto[]> => {
      let query = this._supabase
        .from('print_requests')
        .select(`
          id,
          photo_id,
          guest_id,
          quantity,
          status,
          requested_at,
          printed_at,
          notify_status,
          notify_error,
          agent_id,
          print_error,
          photo:photos(
            id,
            event_id,
            storage_path,
            thumbnail_path,
            strip_parts,
            uploaded_at,
            width,
            height,
            event:events(id, name, print_caption, caption_color, caption_position, background_image),
            guest:guests(id, name, phone),
            frame:frames(id, name, overlay_image)
          )
        `)
        .order('requested_at', { ascending: false });

      if (eventId && eventId !== 'ALL') {
        query = query.eq('event_id', eventId);
      }

      const { data, error } = await query;

      if (error) {
        throw new Error(error.message || 'Error al obtener la cola de impresiones');
      }

      return ((data as Record<string, any>[]) || []).map((row) => this.mapPrintRow(row));
    };

    return from(fetchPromise()).pipe(
      tap((data) => {
        if (!eventId || eventId === 'ALL') {
          this._prints.set(data);
        }
      })
    );
  }

  /**
   * Actualiza el estado de una solicitud de impresión (PENDING -> PRINTING -> PRINTED -> CANCELLED)
   */
  updateStatus(id: string, status: PrintStatus): Observable<PrintRequestItemDto> {
    const updatePromise = async (): Promise<PrintRequestItemDto> => {
      const updateData: Record<string, any> = { status };
      if (status === 'PRINTED') {
        updateData['printed_at'] = new Date().toISOString();
      }

      const { data, error } = await this._supabase
        .from('print_requests')
        .update(updateData)
        .eq('id', id)
        .select(`
          id,
          photo_id,
          guest_id,
          quantity,
          status,
          requested_at,
          printed_at,
          notify_status,
          notify_error,
          agent_id,
          print_error,
          photo:photos(
            id,
            event_id,
            storage_path,
            thumbnail_path,
            strip_parts,
            uploaded_at,
            width,
            height,
            event:events(id, name, print_caption, caption_color, caption_position, background_image),
            guest:guests(id, name, phone),
            frame:frames(id, name, overlay_image)
          )
        `)
        .single();

      if (error || !data) {
        throw new Error(error?.message || 'Error al actualizar el estado de impresión');
      }

      return this.mapPrintRow(data as Record<string, any>);
    };

    return from(updatePromise()).pipe(
      tap((updated) => {
        if (this._prints()) {
          this._prints.update((list) =>
            (list || []).map((p) => (p.id === id ? updated : p))
          );
        }
      })
    );
  }

  /**
   * Completa la impresión marcándola como PRINTED
   */
  completePrint(id: string): Observable<PrintRequestItemDto> {
    return this.updateStatus(id, 'PRINTED');
  }

  /**
   * Se suscribe en tiempo real a cambios en public.print_requests
   */
  subscribeToPrints(
    onNewOrUpdatedPrint: (isNew: boolean) => void,
    eventId?: string
  ): RealtimeChannel {
    const channelName = `realtime-prints-${eventId || 'global'}-${Date.now()}`;

    return this._supabase.subscribeToChannel(
      channelName,
      'print_requests',
      (payload) => {
        onNewOrUpdatedPrint(payload?.eventType === 'INSERT');
      },
      eventId && eventId !== 'ALL' ? `event_id=eq.${eventId}` : undefined
    );
  }
}
