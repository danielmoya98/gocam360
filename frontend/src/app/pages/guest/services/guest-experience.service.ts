import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom, from } from 'rxjs';
import { SupabaseService } from '../../../core/services/supabase.service';
import { CloudinaryService, CloudinaryUploadResult } from '../../../core/services/cloudinary.service';
import { PublicEventDto, PublicFrameDto } from '../../../shared/models/event.model';

export interface JoinEventPayload {
  eventCode: string;
  guestName: string;
  guestPhone: string;
}

export interface UploadPhotoPayload {
  eventId: string;
  guestId: string;
  frameId?: string | null;
  photoBase64: string;
  /** Original ya subida (tiras: fotos ya tomadas). */
  uploaded?: CloudinaryUploadResult | null;
}

export interface CrmQuotePayload {
  name: string;
  phone: string;
  eventId?: string;
  notes?: string;
}

export interface MyPhotoDto {
  id: string;
  storagePath: string;
  /** Original sin efecto (para armar una tira con fotos ya tomadas) */
  originalPath: string | null;
  isStrip: boolean;
  /** Solo las fotos con marco del evento se pueden imprimir */
  hasFrame: boolean;
  uploadedAt: string | Date;
  isPrinted: boolean;
  isPendingPrint: boolean;
  hasPrintRequest: boolean;
  /** Moderación: la foto aún no aparece en el muro ni en la galería. */
  isPendingReview: boolean;
  isRejected: boolean;
}

/** Por qué un invitado no puede entrar al evento (lo decide get_public_event). */
export class PublicEventError extends Error {
  constructor(
    message: string,
    readonly reason: 'NOT_FOUND' | 'DRAFT' | 'FINISHED',
    readonly galleryToken: string | null,
  ) {
    super(message);
  }
}

@Injectable({
  providedIn: 'root',
})
export class GuestExperienceService {
  private readonly _supabase = inject(SupabaseService);
  private readonly _cloudinary = inject(CloudinaryService);

  /**
   * Obtiene la información pública de un evento activo por código o token QR
   */
  getPublicEvent(code: string): Observable<PublicEventDto> {
    const fetchPromise = async (): Promise<PublicEventDto> => {
      // RPC con coincidencia exacta: anon no lee la tabla events directamente.
      const { data, error } = await this._supabase.rpc('get_public_event', {
        p_code: code.trim(),
      });

      if (error || !data) {
        // La base explica por qué no se puede entrar: hint NOT_FOUND | DRAFT | FINISHED (detail = token del álbum).
        throw new PublicEventError(
          error?.message || 'Evento no encontrado o código inválido',
          (['DRAFT', 'FINISHED'].includes(error?.hint ?? '') ? error!.hint : 'NOT_FOUND') as PublicEventError['reason'],
          error?.hint === 'FINISHED' && error?.details ? error.details : null,
        );
      }

      const eventRow = data as Record<string, any>;
      const eventFramesRaw = eventRow['event_frames'] || [];

      const frames: PublicFrameDto[] = eventFramesRaw
        .map((ef: any) => ef.frame)
        .filter((f: any) => !!f && f.active !== false)
        .map((f: any) => ({
          id: f.id,
          name: f.name || 'Marco',
          previewUrl: f.preview_image || f.previewImage || '',
          overlayUrl: f.overlay_image || f.overlayImage || '',
          orientation: f.orientation || 'PORTRAIT',
          thumbnailColor: '#6366f1',
          layout: f.layout === 'STRIP' ? 'STRIP' : 'SINGLE',
          slots: Array.isArray(f.slots) ? f.slots : null,
        }));

      return {
        id: eventRow['id'],
        name: eventRow['name'] || 'Evento',
        description: eventRow['description'] || '',
        coverImage: eventRow['cover_image'] || eventRow['coverImage'] || undefined,
        logoUrl: eventRow['logo_url'] || eventRow['logoUrl'] || undefined,
        primaryColor: eventRow['primary_color'] || eventRow['primaryColor'] || '#6366f1',
        hostName: eventRow['host_name'] || eventRow['hostName'] || 'Anfitrión',
        location: eventRow['location'] || '',
        qrToken: eventRow['qr_token'] || eventRow['qrToken'] || undefined,
        galleryToken: eventRow['gallery_token'] || eventRow['galleryToken'] || undefined,
        accessCode: eventRow['access_code'] || eventRow['accessCode'] || undefined,
        maxPhotosPerGuest: eventRow['max_photos_per_guest'] ?? 10,
        maxPrintsPerGuest: eventRow['max_prints_per_guest'] ?? 1,
        moderationEnabled: eventRow['moderation_enabled'] === true,
        stripsEnabled: eventRow['strips_enabled'] === true,
        eventDate: eventRow['event_date'] || undefined,
        status: eventRow['status'] || 'ACTIVE',
        frames,
      };
    };

    return from(fetchPromise());
  }

  /**
   * Garantiza una sesión de Supabase para el invitado. Si no hay ninguna, inicia
   * una sesión anónima: la base identifica al invitado por auth.uid(), no por el
   * guestId que envíe el navegador.
   */
  private async ensureGuestSession(): Promise<void> {
    const { data } = await this._supabase.auth.getSession();
    if (data.session) return;

    const { error } = await this._supabase.auth.signInAnonymously();
    if (error) {
      throw new Error('No se pudo iniciar tu sesión de invitado. Intenta de nuevo en unos segundos.');
    }
  }

  /**
   * Registra o conecta al invitado al evento usando la RPC segura en Supabase
   */
  joinEvent(payload: JoinEventPayload): Observable<any> {
    const joinPromise = async () => {
      await this.ensureGuestSession();

      const { data, error } = await this._supabase.rpc('join_event', {
        p_event_code: payload.eventCode.trim(),
        p_guest_name: payload.guestName.trim(),
        p_guest_phone: payload.guestPhone.trim(),
      });

      if (error) {
        throw new Error(error.message || 'No se pudo registrar al invitado en el evento');
      }

      return data;
    };

    return from(joinPromise());
  }

  /**
   * Sube la foto (Cloudinary o Storage, carpeta del evento) y la
   * registra en public.photos. El invitado, el cupo y el estado de moderación
   * los resuelven los triggers de la base.
   */
  private async uploadAndRegisterPhoto(payload: UploadPhotoPayload): Promise<any> {
    const uploadRes = payload.uploaded ?? (await this.uploadOriginal(payload.eventId, payload.photoBase64));

    const frameIdParam = payload.frameId && payload.frameId.length > 10 ? payload.frameId : null;

    const { data: photoRow, error: photoError } = await this._supabase
      .from('photos')
      .insert({
        event_id: payload.eventId,
        guest_id: payload.guestId,
        frame_id: frameIdParam,
        storage_path: uploadRes.secureUrl,
        // Storage: miniatura redimensionada por imgproxy; Cloudinary: la deriva el navegador al mostrarla.
        thumbnail_path:
          this._cloudinary.provider === 'storage'
            ? this._cloudinary.getOptimizedUrl(uploadRes.secureUrl, { width: 600 })
            : uploadRes.secureUrl,
        original_path: uploadRes.secureUrl,
        public_id: uploadRes.publicId,
        width: uploadRes.width,
        height: uploadRes.height,
        file_size: uploadRes.bytes || 0,
        mime_type: `image/${uploadRes.format || 'jpeg'}`,
      })
      .select('*')
      .single();

    if (photoError || !photoRow) {
      throw new Error(photoError?.message || 'Error al guardar la fotografía en la base de datos');
    }

    return photoRow;
  }

  /**
   * Sube la foto original a la carpeta del evento sin registrarla todavía.
   * Se usa para las tiras de fotos.
   */
  uploadOriginal(eventId: string, photoBase64: string): Promise<CloudinaryUploadResult> {
    return firstValueFrom(
      this._cloudinary.uploadImage(photoBase64, `gocam360/events/${eventId}/photos`, ['guest_photo', eventId])
    );
  }

  /**
   * Sube la foto y además la envía a la cola de impresión.
   */
  uploadPhoto(payload: UploadPhotoPayload): Observable<any> {
    const uploadPromise = async () => {
      const photoRow = await this.uploadAndRegisterPhoto(payload);

      const { error: printError } = await this._supabase
        .from('print_requests')
        .insert({ photo_id: photoRow.id, guest_id: payload.guestId });

      if (printError) {
        // La foto quedó guardada; el cupo de impresión pudo haberse agotado.
        throw new Error(`Tu foto se guardó, pero no se pudo enviar a imprimir: ${printError.message}`);
      }

      return photoRow;
    };

    return from(uploadPromise());
  }

  /**
   * Tira de fotos: sube cada foto a la carpeta del evento y registra UNA fila con
   * strip_parts; la base valida y apunta storage_path a la tira que arma el
   * servicio media. En la nube `photosBase64` trae una sola imagen: la tira ya
   * armada en el celular (StripBuilder.renderFinal). Con `print`, pide una impresión
   * (una tira = una impresión: salen dos tiras en la hoja para cortar).
   */
  async uploadStrip(payload: {
    eventId: string;
    guestId: string;
    frameId: string | null;
    photosBase64: string[];
    print: boolean;
  }): Promise<any> {
    const parts: string[] = [];
    for (const base64 of payload.photosBase64) {
      const up = await this.uploadOriginal(payload.eventId, base64);
      parts.push(up.secureUrl);
    }
    const { data: photoRow, error } = await this._supabase
      .from('photos')
      .insert({
        event_id: payload.eventId,
        guest_id: payload.guestId,
        frame_id: payload.frameId,
        storage_path: parts[0],
        strip_parts: parts,
      })
      .select('*')
      .single();
    if (error || !photoRow) throw new Error(error?.message || 'No se pudo guardar la tira');

    if (payload.print) {
      const { error: printError } = await this._supabase
        .from('print_requests')
        .insert({ photo_id: photoRow.id, guest_id: payload.guestId });
      if (printError) throw new Error(`Tu tira se guardó, pero no se pudo enviar a imprimir: ${printError.message}`);
    }
    return photoRow;
  }

  /**
   * Sube la foto solo a la galería digital (sin imprimir).
   */
  uploadPhotoOnly(payload: UploadPhotoPayload): Observable<any> {
    return from(this.uploadAndRegisterPhoto(payload));
  }

  /**
   * Obtiene todas las fotos tomadas por un invitado en este evento
   */
  getMyPhotos(eventId: string, guestId: string): Observable<MyPhotoDto[]> {
    const fetchPromise = async (): Promise<MyPhotoDto[]> => {
      const { data, error } = await this._supabase
        .from('photos')
        .select('id, storage_path, original_path, strip_parts, frame_id, uploaded_at, status, print_requests(id, status)')
        .eq('event_id', eventId)
        .eq('guest_id', guestId)
        .order('uploaded_at', { ascending: false });

      if (error) {
        throw new Error(error.message || 'Error al obtener tus fotos');
      }

      return (data || []).map((row: any) => {
        const prints = row.print_requests || [];
        const isPrinted = prints.some((p: any) => p.status === 'PRINTED');
        const isPendingPrint = prints.some((p: any) => p.status === 'PENDING' || p.status === 'PRINTING');
        const hasPrintRequest = prints.length > 0;

        return {
          id: row.id,
          storagePath: row.storage_path,
          originalPath: row.original_path || null,
          isStrip: Array.isArray(row.strip_parts),
          hasFrame: !!row.frame_id,
          uploadedAt: row.uploaded_at,
          isPrinted,
          isPendingPrint,
          hasPrintRequest,
          isPendingReview: row.status === 'PENDING_REVIEW',
          isRejected: row.status === 'REJECTED',
        };
      });
    };

    return from(fetchPromise());
  }

  /**
   * Solicita impresión física de una foto existente
   */
  requestPrintForPhoto(payload: { photoId: string; guestId: string; eventId: string }): Observable<any> {
    const requestPromise = async () => {
      const { data, error } = await this._supabase
        .from('print_requests')
        .insert({
          photo_id: payload.photoId,
          guest_id: payload.guestId,
        })
        .select('*')
        .single();

      if (error) {
        throw new Error(error.message || 'No se pudo enviar la solicitud de impresión');
      }

      return data;
    };

    return from(requestPromise());
  }

  /**
   * Registra un lead / prospecto de cotización de eventos
   */
  sendCrmQuote(payload: CrmQuotePayload): Observable<any> {
    const quotePromise = async () => {
      // Solo insert: el invitado puede crear el lead pero no leerlo (RLS leads_insert / leads_admin),
      // así que pedir la fila de vuelta (.select()) fallaría siempre.
      const { error } = await this._supabase
        .from('crm_leads')
        .insert({
          event_id: payload.eventId || null,
          name: payload.name.trim(),
          phone: payload.phone.trim(),
          notes: payload.notes || 'Solicitud de cotización desde la página del invitado',
          status: 'NEW',
        });

      // Sin éxito real no se le dice al invitado que lo contactaremos
      if (error) throw new Error(error.message);

      return { success: true };
    };

    return from(quotePromise());
  }
}
