const ACTIONS: Record<string, string> = {
  INSERT: 'Creación',
  UPDATE: 'Cambio',
  DELETE: 'Eliminación',
  PASSWORD_LINK: 'Enlace de contraseña',
};

const ENTITIES: Record<string, string> = {
  users: 'Cuenta',
  events: 'Evento',
  frames: 'Marco',
  event_frames: 'Marco del evento',
  guests: 'Invitado',
  photos: 'Foto',
  print_requests: 'Impresión',
  crm_leads: 'Cliente potencial',
  system_settings: 'Configuración',
  server_settings: 'Servidor',
};

export const STATUSES: Record<string, string> = {
  DRAFT: 'Borrador', ACTIVE: 'Activo', FINISHED: 'Finalizado', EXPIRED: 'Vencido',
  PENDING: 'En espera', PRINTING: 'Imprimiendo', PRINTED: 'Impresa', CANCELLED: 'Cancelada',
  NEW: 'Nuevo', CONTACTED: 'Contactado', CONVERTED: 'Convertido', DISCARDED: 'Descartado',
  PENDING_REVIEW: 'En revisión', APPROVED: 'Aprobada', REJECTED: 'Rechazada',
  true: 'activa', false: 'desactivada',
};

/** Textos de la auditoría: la base guarda códigos (INSERT, events, DRAFT → ACTIVE). */
export const auditAction = (code: string): string => ACTIONS[code] ?? code;
export const auditEntity = (code: string): string => ENTITIES[code] ?? code;
export const auditDetails = (text: string): string =>
  text.replace(/ · estado (\S+) → (\S+)$/, (_, a: string, b: string) => ` · estado ${STATUSES[a] ?? a} → ${STATUSES[b] ?? b}`);
