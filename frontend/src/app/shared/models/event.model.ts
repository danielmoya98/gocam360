export type EventStatus = 'DRAFT' | 'ACTIVE' | 'FINISHED' | 'EXPIRED';


export interface FrameDto {
  id: string;
  name: string;
  previewImage: string;
  overlayImage: string;
  createdBy?: string;
  active: boolean;
  createdAt: string | Date;
}

export interface EventFrameDto {
  eventId: string;
  frameId: string;
  displayOrder: number;
  frame?: FrameDto;
}

export interface PublicFrameDto {
  id: string;
  name: string;
  previewUrl?: string;
  overlayUrl?: string;
  orientation?: 'PORTRAIT' | 'LANDSCAPE' | 'SQUARE';
  thumbnailColor?: string;
  /** 'STRIP' = marco de tira de fotos; slots = sus huecos (fracciones del lienzo) */
  layout?: 'SINGLE' | 'STRIP';
  slots?: { x: number; y: number; w: number; h: number }[] | null;
}

export interface PublicEventDto {
  id: string;
  name: string;
  description?: string;
  coverImage?: string;
  logoUrl?: string;
  primaryColor?: string;
  hostName?: string;
  location?: string;
  eventDate?: string;
  qrToken?: string;
  galleryToken?: string;
  accessCode?: string;
  maxPhotosPerGuest?: number;
  maxPrintsPerGuest?: number;
  /** Si está activa, las fotos de invitados esperan aprobación antes del muro/galería. */
  moderationEnabled?: boolean;
  /** El invitado puede armar tiras de fotos (solo servidor propio). */
  stripsEnabled?: boolean;
  status: string;
  frames: PublicFrameDto[];
}

export interface EventItemResponseDto {
  id: string;
  adminId?: string;
  adminName?: string;
  adminEmail?: string;
  name: string;
  title: string; // Alias UI
  status: EventStatus;
  description?: string;
  hostName: string;
  hostPhone?: string;
  hostEmail?: string;
  location?: string;
  coverImage?: string;
  eventDate: string | Date;
  date: string | Date; // Alias UI
  startTime: string | Date;
  endTime: string | Date;
  accessCode: string;
  uniqueCode: string; // Alias UI
  qrToken: string;
  galleryToken: string;
  maxPhotosPerGuest: number;
  maxPrintsPerGuest: number;
  /** Si está activa, las fotos de invitados esperan aprobación antes del muro/galería. */
  moderationEnabled: boolean;
  stripsEnabled: boolean;
  /** Texto que se imprime sobre cada foto (nombres, fecha). Máx. 60 caracteres. */
  printCaption?: string | null;
  captionColor?: string;
  captionPosition?: 'TOP' | 'BOTTOM';
  /** Fondo temático: la impresión quita el fondo real y pone este. */
  backgroundImage?: string | null;
  galleryRetentionDays: number;
  primaryColor?: string;
  logoUrl?: string;
  createdAt?: string | Date;
  updatedAt?: string | Date;

  // Métricas dinámicas calculadas por el backend
  totalPhotos: number;
  totalPrints: number;
  coverGradient?: string;
  eventFrames?: EventFrameDto[];
}

export interface CreateFrameItemDto {
  name: string;
  overlayBase64: string;
}

export interface CreateEventDto {
  adminId?: string;
  name: string;
  description?: string;
  hostName: string;
  hostPhone?: string;
  hostEmail?: string;
  location?: string;
  coverImage?: string;
  eventDate: string;
  startTime: string;
  endTime: string;
  maxPhotosPerGuest?: number;
  maxPrintsPerGuest?: number;
  /** Si está activa, las fotos de invitados esperan aprobación antes del muro/galería. */
  moderationEnabled?: boolean;
  stripsEnabled?: boolean;
  /** Texto que se imprime sobre cada foto (nombres, fecha). Máx. 60 caracteres. */
  printCaption?: string | null;
  captionColor?: string;
  captionPosition?: 'TOP' | 'BOTTOM';
  /** Fondo temático: la impresión quita el fondo real y pone este. */
  backgroundImage?: string | null;
  galleryRetentionDays?: number;
  primaryColor?: string;
  logoUrl?: string;
  frames?: CreateFrameItemDto[];
  /** Estado inicial (por defecto DRAFT: los invitados aún no pueden entrar). */
  status?: EventStatus;
}

export interface UpdateEventDto {
  adminId?: string;
  name?: string;
  description?: string;
  hostName?: string;
  hostPhone?: string;
  hostEmail?: string;
  location?: string;
  coverImage?: string;
  eventDate?: string;
  startTime?: string;
  endTime?: string;
  maxPhotosPerGuest?: number;
  maxPrintsPerGuest?: number;
  /** Si está activa, las fotos de invitados esperan aprobación antes del muro/galería. */
  moderationEnabled?: boolean;
  stripsEnabled?: boolean;
  /** Texto que se imprime sobre cada foto (nombres, fecha). Máx. 60 caracteres. */
  printCaption?: string | null;
  captionColor?: string;
  captionPosition?: 'TOP' | 'BOTTOM';
  /** Fondo temático: la impresión quita el fondo real y pone este. */
  backgroundImage?: string | null;
  galleryRetentionDays?: number;
  primaryColor?: string;
  logoUrl?: string;
  status?: EventStatus;
  frames?: CreateFrameItemDto[];
  keepFrameIds?: string[];
}
