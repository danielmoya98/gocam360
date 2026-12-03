import { Injectable, inject } from '@angular/core';
import { Observable, from } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SupabaseService } from './supabase.service';

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
}

/** Firma devuelta por la Edge Function `cloudinary-sign`. */
interface CloudinarySignature {
  cloudName: string;
  apiKey: string;
  signature: string;
  timestamp: number;
  folder: string;
  allowed_formats: string;
  tags?: string;
}

export type PrintOrientation = 'PORTRAIT' | 'LANDSCAPE' | 'SQUARE';

/**
 * Tamaño de impresión 10x15 (4x6") a 300 dpi, formato nativo DNP/Fuji con sangrado.
 */
export const PRINT_10X15 = { longSide: 1844, shortSide: 1240 } as const;

export interface EventArchive {
  eventId: string;
  total: number;
  parts: { url: string; count: number; reused: boolean }[];
}

@Injectable({
  providedIn: 'root',
})
export class CloudinaryService {
  private readonly _supabase = inject(SupabaseService);
  private readonly cloudName = environment.cloudinary?.cloudName || 'gocam360';

  /**
   * Pide al servidor el ZIP del álbum (Cloudinary generate_archive) y dispara
   * la descarga de cada parte. No descarga fotos en el navegador.
   *   · { token }   → galería pública (solo fotos aprobadas)
   *   · { eventId } → operador del evento
   */
  async downloadEventArchive(target: { token: string } | { eventId: string }): Promise<EventArchive> {
    const { data, error } = await this._supabase.client.functions.invoke<EventArchive>('event-archive', {
      body: target,
    });
    if (error || !data?.parts?.length) {
      throw new Error((await this.readFunctionError(error)) || 'No se pudo generar el ZIP');
    }
    for (const [i, part] of data.parts.entries()) {
      if (i > 0) await new Promise((r) => setTimeout(r, 1200)); // el navegador pide permiso para descargas múltiples
      const a = document.createElement('a');
      a.href = part.url; // application/zip: el navegador lo descarga sin navegar
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    return data;
  }

  /**
   * Sube una imagen (File, Blob o Data URL) a Cloudinary con una firma emitida
   * por el servidor. El servidor decide si la sesión actual puede escribir en
   * `folder`; el API secret nunca llega al navegador.
   */
  uploadImage(
    fileOrBase64: File | Blob | string,
    folder = 'gocam360/media',
    tags: string[] = ['gocam360']
  ): Observable<CloudinaryUploadResult> {
    const uploadPromise = async (): Promise<CloudinaryUploadResult> => {
      const { data: sig, error: sigError } = await this._supabase.client.functions.invoke<CloudinarySignature>(
        'cloudinary-sign',
        { body: { folder, tags } }
      );

      if (sigError || !sig?.signature) {
        const detail = await this.readFunctionError(sigError);
        throw new Error(detail || 'No se pudo autorizar la subida de la imagen.');
      }

      const formData = new FormData();
      formData.append('file', fileOrBase64);
      formData.append('api_key', sig.apiKey);
      formData.append('timestamp', String(sig.timestamp));
      formData.append('signature', sig.signature);
      formData.append('folder', sig.folder);
      formData.append('allowed_formats', sig.allowed_formats);
      if (sig.tags) {
        formData.append('tags', sig.tags);
      }

      let response: Response;
      try {
        response = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloudName}/image/upload`, {
          method: 'POST',
          body: formData,
        });
      } catch {
        throw new Error('No se pudo conectar con el servidor de medios. Revisa tu conexión.');
      }

      const data = await response.json();
      if (!response.ok || data.error) {
        // Sin fallback a base64: la base solo acepta URLs https de Cloudinary.
        throw new Error(data?.error?.message || 'Error en la subida a Cloudinary');
      }

      return {
        secureUrl: data.secure_url,
        publicId: data.public_id,
        width: data.width,
        height: data.height,
        format: data.format,
        bytes: data.bytes,
      };
    };

    return from(uploadPromise());
  }

  /**
   * Genera una URL optimizada con auto-formato y auto-calidad
   */
  getOptimizedUrl(urlOrPublicId: string, options: { width?: number; height?: number; crop?: string } = {}): string {
    if (!urlOrPublicId) return '';
    if (urlOrPublicId.startsWith('data:')) return urlOrPublicId;

    if (!urlOrPublicId.includes('res.cloudinary.com')) {
      return urlOrPublicId;
    }

    const transformations: string[] = ['f_auto', 'q_auto'];
    if (options.width) transformations.push(`w_${options.width}`);
    if (options.height) transformations.push(`h_${options.height}`);
    if (options.crop) transformations.push(`c_${options.crop}`);

    const transformStr = transformations.join(',');
    return urlOrPublicId.replace('/upload/', `/upload/${transformStr}/`);
  }

  /**
   * Extrae el public_id de una URL de entrega de Cloudinary
   * (quita transformaciones, versión y extensión).
   */
  publicIdFromUrl(url: string | null | undefined): string | null {
    if (!url || !url.includes('res.cloudinary.com')) return null;
    const afterUpload = url.split('/upload/')[1];
    if (!afterUpload) return null;

    const segments = afterUpload.split('?')[0].split('/');
    // Descarta transformaciones (contienen "_" y/o ",") hasta la versión o el public_id.
    while (segments.length > 1 && /^[a-z]{1,3}_[^/]*$|,/.test(segments[0]) && !/^v\d+$/.test(segments[0])) {
      segments.shift();
    }
    if (/^v\d+$/.test(segments[0])) segments.shift();

    const path = segments.join('/');
    return decodeURIComponent(path.replace(/\.[a-z0-9]+$/i, ''));
  }

  /**
   * URL lista para imprimir en 10x15 a 300 dpi (1844×1240, JPG calidad 95):
   * recorta la foto priorizando rostros y le superpone el marco de Canva.
   */
  buildPrintUrl(
    photoUrl: string,
    options: { frameOverlayUrl?: string | null; orientation?: PrintOrientation; width?: number; height?: number } = {}
  ): string {
    const photoId = this.publicIdFromUrl(photoUrl);
    if (!photoId) return photoUrl;

    const orientation =
      options.orientation ?? (options.width && options.height && options.width > options.height ? 'LANDSCAPE' : 'PORTRAIT');
    const [w, h] =
      orientation === 'LANDSCAPE'
        ? [PRINT_10X15.longSide, PRINT_10X15.shortSide]
        : [PRINT_10X15.shortSide, PRINT_10X15.longSide];

    const layers = [`c_fill,g_auto:faces,w_${w},h_${h}`];
    const frameId = this.publicIdFromUrl(options.frameOverlayUrl);
    if (frameId) {
      layers.push(`l_${frameId.replace(/\//g, ':')}`, `c_scale,w_${w},h_${h}`, 'fl_layer_apply,g_center');
    }
    layers.push('f_jpg,q_95');

    return `https://res.cloudinary.com/${this.cloudName}/image/upload/${layers.join('/')}/${photoId}`;
  }

  /**
   * @deprecated Usa buildPrintUrl (sintaxis de capas corregida y tamaño de impresión).
   */
  buildOverlayUrl(photoPublicId: string, framePublicId: string): string {
    if (!photoPublicId || !framePublicId) return '';
    const safeFrameId = framePublicId.replace(/\//g, ':');
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/l_${safeFrameId}/fl_layer_apply/f_auto,q_auto/${photoPublicId}`;
  }

  private async readFunctionError(err: unknown): Promise<string | null> {
    const ctx = (err as { context?: Response } | null)?.context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const body = await ctx.json();
        return body?.error ?? null;
      } catch {
        return null;
      }
    }
    return (err as Error | null)?.message ?? null;
  }
}
