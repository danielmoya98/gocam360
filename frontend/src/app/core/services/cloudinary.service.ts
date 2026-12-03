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
  /** Solo videos: duración en segundos */
  duration?: number;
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
  resourceType?: 'image' | 'video';
}

export type VideoEffect = 'NONE' | 'SLOWMO' | 'BOOMERANG';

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
    return from(this.signedUpload(fileOrBase64, folder, tags, 'image'));
  }

  /**
   * Sube un video (p. ej. 360° slow-motion) con firma del servidor. Solo staff.
   * Informa el progreso (0–100) porque los videos pesan decenas de MB.
   */
  uploadVideo(
    file: File,
    folder: string,
    onProgress?: (percent: number) => void,
    tags: string[] = ['gocam360', 'video360']
  ): Promise<CloudinaryUploadResult> {
    return this.signedUpload(file, folder, tags, 'video', onProgress);
  }

  private async signedUpload(
    file: File | Blob | string,
    folder: string,
    tags: string[],
    resourceType: 'image' | 'video',
    onProgress?: (percent: number) => void
  ): Promise<CloudinaryUploadResult> {
    const { data: sig, error: sigError } = await this._supabase.client.functions.invoke<CloudinarySignature>(
      'cloudinary-sign',
      { body: { folder, tags, resourceType } }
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
      xhr.open('POST', `https://api.cloudinary.com/v1_1/${sig.cloudName}/${resourceType}/upload`);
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
        else reject(new Error(body?.error?.message || `Error en la subida a Cloudinary (HTTP ${xhr.status})`));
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
      duration: data.duration,
    };
  }

  /**
   * Video listo para reproducir: efecto del evento (cámara lenta o boomerang),
   * logo del evento como marca de agua y formato/calidad automáticos.
   */
  videoUrl(
    storagePath: string,
    options: { effect?: VideoEffect | string | null; logoUrl?: string | null; maxWidth?: number } = {}
  ): string {
    const id = this.publicIdFromUrl(storagePath);
    if (!id || !storagePath.includes('/video/upload/')) return storagePath;
    const layers: string[] = [];
    if (options.effect === 'SLOWMO') layers.push('e_accelerate:-50');
    if (options.effect === 'BOOMERANG') layers.push('e_boomerang');
    if (options.maxWidth) layers.push(`c_limit,w_${options.maxWidth}`);
    const logoId = this.ownPublicId(options.logoUrl);
    if (logoId) layers.push(`l_${logoId.replace(/\//g, ':')},w_0.2,fl_relative`, 'fl_layer_apply,g_south_east,x_24,y_24');
    layers.push('q_auto');
    return `https://res.cloudinary.com/${this.cloudName}/video/upload/${layers.join('/')}/${id}.mp4`;
  }

  /** Póster JPG (primer cuadro) de un video, para miniaturas. */
  videoPosterUrl(storagePath: string, width = 600): string {
    const id = this.publicIdFromUrl(storagePath);
    if (!id) return storagePath;
    return `https://res.cloudinary.com/${this.cloudName}/video/upload/so_0,c_limit,w_${width}/q_auto/${id}.jpg`;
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
        throw new Error(res.headers.get('x-cld-error') || `Cloudinary respondió HTTP ${res.status}`);
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
    throw new Error('Cloudinary sigue procesando la imagen. Intenta de nuevo en un momento.');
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
    } = {}
  ): string {
    const photoId = this.publicIdFromUrl(photoUrl);
    if (!photoId) return photoUrl;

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
