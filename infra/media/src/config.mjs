// Configuración por variables de entorno (ver docker-compose.gocam360.yml).
export const config = {
  port: Number(process.env.PORT || 3000),
  /** PostgREST interno (lecturas con la service key). */
  restUrl: (process.env.REST_URL || 'http://rest:3000').replace(/\/$/, ''),
  /** storage-api interno (lecturas de archivos públicos sin pasar por el gateway). */
  storageUrl: (process.env.STORAGE_URL || 'http://storage:5000').replace(/\/$/, ''),
  serviceKey: process.env.SERVICE_ROLE_KEY || '',
  internalSecret: process.env.INTERNAL_FN_SECRET || '',
  cacheDir: process.env.CACHE_DIR || '/cache',
  /** Días sin uso tras los que se borra un archivo de la caché. */
  cacheMaxAgeDays: Number(process.env.CACHE_MAX_AGE_DAYS || 30),
  /** Renders de imagen simultáneos (CPU). */
  imageConcurrency: Number(process.env.IMAGE_CONCURRENCY || 2),
};

export const MEDIA_BUCKET = 'media';
export const STORAGE_MARKER = `/storage/v1/object/public/${MEDIA_BUCKET}/`;
export const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** 10x15 (4x6") a 300 dpi, igual que CloudinaryService.PRINT_10X15. */
export const PRINT = { longSide: 1844, shortSide: 1240 };

/** Anchos/altos permitidos (acotan la caché): se redondea hacia arriba. */
export const SIZES = [96, 160, 320, 480, 600, 800, 1080, 1600, 2400];
export const snapSize = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return null;
  return SIZES.find((s) => s >= v) ?? SIZES[SIZES.length - 1];
};
