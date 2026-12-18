import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { SupabaseService } from './supabase.service';

/** Proveedor de medios: Cloudinary (nube) o Supabase Storage (servidor propio). */
export type MediaProvider = 'cloudinary' | 'storage';

export const MEDIA_PROVIDER: MediaProvider =
  (environment as { media?: { provider?: MediaProvider } }).media?.provider ?? 'cloudinary';

/**
 * true = servidor propio (VPS). En la nube (demo) se oculta lo que depende de él:
 * sección "Servidor" del inicio y tiras de fotos. Ver docs/PLAN_MIGRACION_VPS.md.
 */
export const OWN_SERVER = MEDIA_PROVIDER === 'storage';

export const MEDIA_BUCKET = 'media';
const PUBLIC_MARKER = `/storage/v1/object/public/${MEDIA_BUCKET}/`;
/** Servicio de imágenes propio (infra/media), mismo dominio que Supabase. */
const MEDIA_API = '/media/v1';
/** `/storage/v1/object/public/media/{ruta}` . */
const MEDIA_URL_RE = /\/storage\/v1\/object\/public\/media\/([^?#]+)/;
/** Tira de fotos del servicio media: `/media/v1/strip/{id}.jpg` (grupo 1 = URL sin query). */
const STRIP_URL_RE = /^([^?#]*\/media\/v1\/strip\/[0-9a-f-]{36}\.jpg)/i;

export interface StoredMedia {
  url: string;
  path: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
}

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/**
 * Fotos en Supabase Storage (bucket público `media`). Las reglas de
 * quién sube qué viven en la base (storage_can_upload); aquí solo se arma la
 * ruta `{carpeta}/{uuid}.{ext}` y se sube con progreso.
 */
@Injectable({ providedIn: 'root' })
export class StorageMediaService {
  private readonly _supabase = inject(SupabaseService);
  private readonly baseUrl = environment.supabase.url.replace(/\/$/, '');

  /** ¿La URL es de este Storage (original o tira del servicio media)? */
  isStorageUrl(url: string | null | undefined): boolean {
    return !!url && (MEDIA_URL_RE.test(url) || STRIP_URL_RE.test(url));
  }

  publicUrl(path: string): string {
    return `${this.baseUrl}${PUBLIC_MARKER}${path}`;
  }

  /** Ruta dentro del bucket a partir de la URL pública. */
  pathFromUrl(url: string): string | null {
    return (url && MEDIA_URL_RE.exec(url)?.[1]) || null;
  }

  /**
   * Versión redimensionada con imgproxy de Supabase Storage (`cover` recorta
   * para llenar; sin alto conserva la proporción).
   */
  resizedUrl(url: string, opts: { width?: number; height?: number; quality?: number }): string {
    // Tira de fotos: la arma el servicio media; solo admite ancho (máx. 620)
    const strip = STRIP_URL_RE.exec(url);
    if (strip) return opts.width ? `${strip[1]}?w=${Math.min(opts.width, 620)}` : strip[1];
    const path = this.pathFromUrl(url);
    if (!path) return url;
    const qs = new URLSearchParams();
    if (opts.width) qs.set('width', String(opts.width));
    if (opts.height) qs.set('height', String(opts.height));
    qs.set('resize', opts.width && opts.height ? 'cover' : 'contain');
    qs.set('quality', String(opts.quality ?? 75));
    return `${this.baseUrl}/storage/v1/render/image/public/${MEDIA_BUCKET}/${path}?${qs}`;
  }

  /** JPG 10x15 a 300 dpi con marco y texto, armado por el servicio media. */
  printUrl(photoId: string): string {
    return `${this.baseUrl}${MEDIA_API}/print/${photoId}.jpg`;
  }

  /**
   * Sube una imagen. `folder` acepta el formato de Cloudinary
   * (`gocam360/events/{id}/photos`): se quita el prefijo `gocam360/`.
   */
  async uploadImage(fileOrDataUrl: File | Blob | string, folder: string): Promise<StoredMedia> {
    const blob = typeof fileOrDataUrl === 'string' ? dataUrlToBlob(fileOrDataUrl) : fileOrDataUrl;
    const type = blob.type === 'image/jpg' ? 'image/jpeg' : blob.type;
    const ext = EXT_BY_MIME[type];
    if (!ext || !type.startsWith('image/')) throw new Error('Formato de imagen no soportado (usa JPG, PNG o WebP).');
    const { width, height } = await imageSize(blob);
    const path = `${normalizeFolder(folder)}/${crypto.randomUUID()}.${ext}`;
    await this.put(path, blob, type);
    return { url: this.publicUrl(path), path, width, height, format: ext, bytes: blob.size };
  }

  /** POST al endpoint de Storage con XHR (fetch no informa el progreso de subida). */
  private async put(path: string, body: Blob, contentType: string, onProgress?: (percent: number) => void): Promise<void> {
    const { data } = await this._supabase.client.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error('Tu sesión expiró. Vuelve a entrar para subir archivos.');

    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${this.baseUrl}/storage/v1/object/${MEDIA_BUCKET}/${path}`);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('apikey', environment.supabase.anonKey);
      xhr.setRequestHeader('Content-Type', contentType);
      xhr.setRequestHeader('x-upsert', 'false');
      xhr.setRequestHeader('cache-control', 'max-age=31536000');
      xhr.upload.onprogress = (e) => {
        if (onProgress && e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onerror = () => reject(new Error('No se pudo conectar con el servidor de medios. Revisa tu conexión.'));
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) return resolve();
        let message = '';
        try {
          message = JSON.parse(xhr.responseText)?.message ?? '';
        } catch {
          /* respuesta no JSON */
        }
        if (/row-level security/i.test(message)) message = 'No tienes permiso para subir aquí (¿el evento sigue activo?).';
        else if (/size|too large/i.test(message) || xhr.status === 413) message = 'El archivo es demasiado grande.';
        reject(new Error(message || `Error al subir el archivo (HTTP ${xhr.status})`));
      };
      xhr.send(body);
    });
  }
}

/** Data URL → Blob sin fetch() (la CSP no permite connect-src data:). */
function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) throw new Error('La foto no tiene un formato válido');
  const [, type, isBase64, payload] = match;
  if (!isBase64) return new Blob([decodeURIComponent(payload)], { type });
  const bin = atob(payload);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

function normalizeFolder(folder: string): string {
  const clean = folder.replace(/^\/+|\/+$/g, '').replace(/^gocam360\//, '');
  if (!clean || clean.split('/').some((s) => !s || s === '..')) throw new Error('Carpeta de destino inválida');
  return clean;
}

async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return { width: 0, height: 0 };
  }
}

