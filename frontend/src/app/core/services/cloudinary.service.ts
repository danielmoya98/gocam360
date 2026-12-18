import { Injectable, inject } from '@angular/core';
import { Observable, from } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SupabaseService } from './supabase.service';
import { MEDIA_PROVIDER, StorageMediaService, StoredMedia } from './storage-media.service';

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

/** Texto dinámico que Cloudinary dibuja sobre la impresión (nombres, fecha). */
export interface PrintCaption {
  text: string;
  color?: string; // #RRGGBB
  position?: 'TOP' | 'BOTTOM';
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
  private readonly _storage = inject(StorageMediaService);
  /** 'storage' = servidor propio (Supabase Storage); 'cloudinary' = nube. */
  readonly provider = MEDIA_PROVIDER;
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
    if (this.provider === 'storage') return from(this._storage.uploadImage(fileOrBase64, folder).then(toUploadResult));
    return from(this.signedUpload(fileOrBase64, folder, tags));
  }

  private async signedUpload(
    file: File | Blob | string,
    folder: string,
    tags: string[],
    onProgress?: (percent: number) => void
  ): Promise<CloudinaryUploadResult> {
    const { data: sig, error: sigError } = await this._supabase.client.functions.invoke<CloudinarySignature>(
      'cloudinary-sign',
      { body: { folder, tags } }
    );

    if (sigError || !sig?.signature) {
      const detail = await this.readFunctionError(sigError);
      throw new Error(detail || 'No se pudo autorizar la subida.');
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('api_key', sig.apiKey);
    formData.append('timestamp', String(sig.timestamp));
    formData.append('signature', sig.signature);
    formData.append('folder', sig.folder);
    formData.append('allowed_formats', sig.allowed_formats);
    if (sig.tags) {
      formData.append('tags', sig.tags);
    }

    // XHR (y no fetch) para poder informar el progreso de subida.
    const data = await new Promise<any>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `https://api.cloudinary.com/v1_1/${sig.cloudName}/image/upload`);
      xhr.upload.onprogress = (e) => {
        if (onProgress && e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onerror = () => reject(new Error('No se pudo conectar con el servidor de medios. Revisa tu conexión.'));
      xhr.onload = () => {
        let body: any = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          /* respuesta no JSON */
        }
        if (xhr.status >= 200 && xhr.status < 300 && body && !body.error) resolve(body);
        // Sin fallback a base64: la base solo acepta URLs https de Cloudinary.
        else reject(new Error(body?.error?.message || `No se pudo subir el archivo (HTTP ${xhr.status})`));
      };
      xhr.send(formData);
    });

    return {
      secureUrl: data.secure_url,
      publicId: data.public_id,
      width: data.width,
      height: data.height,
      format: data.format,
      bytes: data.bytes,
    };
  }

  /**
   * Cloudinary procesa algunas transformaciones (quitar fondo) en segundo
   * plano y responde 423 mientras tanto. Reintenta hasta que esté lista.
   */
  async fetchWhenReady(url: string, attempts = 12, delayMs = 3000): Promise<Blob> {
    for (let i = 0; i < attempts; i++) {
      const res = await fetch(url);
      if (res.ok) return res.blob();
      if (res.status !== 423) {
        throw new Error(res.headers.get('x-cld-error') || `El servidor de imágenes respondió HTTP ${res.status}`);
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
    throw new Error('La imagen todavía se está procesando. Intenta de nuevo en un momento.');
  }

  /** public_id solo si la URL es de esta cuenta de Cloudinary (las capas no aceptan otras). */
  private ownPublicId(url: string | null | undefined): string | null {
    return url && url.includes(`res.cloudinary.com/${this.cloudName}/`) ? this.publicIdFromUrl(url) : null;
  }

  /**
   * Genera una URL optimizada con auto-formato y auto-calidad
   */
  getOptimizedUrl(urlOrPublicId: string, options: { width?: number; height?: number; crop?: string } = {}): string {
    if (!urlOrPublicId) return '';
    if (urlOrPublicId.startsWith('data:')) return urlOrPublicId;
    if (this._storage.isStorageUrl(urlOrPublicId)) {
      return this._storage.resizedUrl(urlOrPublicId, { width: options.width, height: options.height });
    }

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
   *   1. recorta la foto priorizando rostros;
   *   2. (opcional) quita el fondo real y pone el fondo temático del evento;
   *   3. superpone el marco de Canva;
   *   4. (opcional) dibuja el texto del evento (nombres, fecha).
   * Debe coincidir con print-agent/agent.mjs → buildPrintUrl.
   */
  buildPrintUrl(
    photoUrl: string,
    options: {
      frameOverlayUrl?: string | null;
      orientation?: PrintOrientation;
      width?: number;
      height?: number;
      caption?: PrintCaption | null;
      backgroundUrl?: string | null;
      /** Servidor propio: el servicio media arma la impresión desde la fila de la foto. */
      photoRowId?: string | null;
      /** Tira ya armada (nube): dos iguales en la hoja, sin volver a poner marco ni texto. */
      isStrip?: boolean;
    } = {}
  ): string {
    if (this._storage.isStorageUrl(photoUrl)) {
      return options.photoRowId ? this._storage.printUrl(options.photoRowId) : photoUrl;
    }
    const photoId = this.publicIdFromUrl(photoUrl);
    if (!photoId) return photoUrl;

    if (options.isStrip) {
      const { shortSide: w, longSide: h } = PRINT_10X15;
      const half = w / 2;
      const strip = [
        `c_fill,w_${half},h_${h}`,
        `c_pad,g_west,w_${w},h_${h},b_white`,
        `l_${photoId.replace(/\//g, ':')}`,
        `c_fill,w_${half},h_${h}`,
        'fl_layer_apply,g_east',
        'f_jpg,q_95',
      ];
      return `https://res.cloudinary.com/${this.cloudName}/image/upload/${strip.join('/')}/${photoId}`;
    }

    const orientation =
      options.orientation ?? (options.width && options.height && options.width > options.height ? 'LANDSCAPE' : 'PORTRAIT');
    const [w, h] =
      orientation === 'LANDSCAPE'
        ? [PRINT_10X15.longSide, PRINT_10X15.shortSide]
        : [PRINT_10X15.shortSide, PRINT_10X15.longSide];

    const layers: string[] = [];
    const bgId = this.ownPublicId(options.backgroundUrl);
    if (bgId) {
      layers.push('e_background_removal', `c_fill,g_auto:faces,w_${w},h_${h}`);
      layers.push(`u_${bgId.replace(/\//g, ':')},c_fill,w_${w},h_${h}`, 'fl_layer_apply');
    } else {
      layers.push(`c_fill,g_auto:faces,w_${w},h_${h}`);
    }

    const frameId = this.publicIdFromUrl(options.frameOverlayUrl);
    if (frameId) {
      layers.push(`l_${frameId.replace(/\//g, ':')}`, `c_scale,w_${w},h_${h}`, 'fl_layer_apply,g_center');
    }

    const text = options.caption?.text?.trim();
    if (text) {
      const color = (options.caption?.color || '#FFFFFF').replace('#', '').toUpperCase();
      const size = orientation === 'LANDSCAPE' ? 60 : 70;
      const gravity = options.caption?.position === 'TOP' ? 'north' : 'south';
      layers.push(
        `l_text:Arial_${size}_bold_stroke:${this.encodeTextLayer(text)},co_rgb:${color},bo_6px_solid_rgb:00000099`,
        `fl_layer_apply,g_${gravity},y_90`
      );
    }

    layers.push('f_jpg,q_95');
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/${layers.join('/')}/${photoId}`;
  }

  /** Texto para l_text: URL-encode, con coma y barra doblemente escapadas. */
  private encodeTextLayer(text: string): string {
    return encodeURIComponent(text).replace(/%2C/g, '%252C').replace(/%2F/g, '%252F');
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

function toUploadResult(m: StoredMedia): CloudinaryUploadResult {
  return {
    secureUrl: m.url,
    publicId: m.path,
    width: m.width,
    height: m.height,
    format: m.format,
    bytes: m.bytes,
  };
}
