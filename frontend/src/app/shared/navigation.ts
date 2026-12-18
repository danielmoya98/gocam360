import { UserRole } from './models/user.model';
import { IconName } from './ui/icon/icon.component';

/** Fuente única de navegación: barra lateral, menú móvil y paleta de comandos. */
export interface NavEntry {
  label: string;
  icon: IconName;
  route: string;
  group: NavGroupName;
  /** Solo SUPERADMIN */
  superOnly?: boolean;
  /** Palabras extra para la búsqueda de la paleta */
  keywords?: string;
  /** Atajo "g + tecla" */
  key?: string;
}

export type NavGroupName = 'Evento en curso' | 'Negocio' | 'Sistema' | 'Cuenta';

export const NAV_ENTRIES: NavEntry[] = [
  { label: 'Inicio', icon: 'dashboard', route: '/dashboard', group: 'Evento en curso', keywords: 'dashboard resumen kpi', key: 'd' },
  { label: 'Eventos', icon: 'events', route: '/dashboard/events', group: 'Evento en curso', keywords: 'fiestas bodas qr marcos', key: 'e' },
  { label: 'Impresiones', icon: 'prints', route: '/dashboard/prints', group: 'Evento en curso', keywords: 'cola imprimir papel 10x15 whatsapp', key: 'i' },
  { label: 'Moderación', icon: 'shield', route: '/dashboard/moderation', group: 'Evento en curso', keywords: 'aprobar fotos revisar', key: 'm' },
  { label: 'Clientes potenciales', icon: 'phone', route: '/dashboard/crm-leads', group: 'Negocio', superOnly: true, keywords: 'crm leads cotizaciones ventas', key: 'c' },
  { label: 'Equipo', icon: 'users', route: '/dashboard/users', group: 'Negocio', superOnly: true, keywords: 'usuarios operadores administradores', key: 'u' },
  { label: 'Auditoría', icon: 'history', route: '/dashboard/audit-logs', group: 'Negocio', superOnly: true, keywords: 'bitacora logs registro cambios historial' },
  { label: 'Guía de marcos', icon: 'image', route: '/dashboard/guia-marcos', group: 'Sistema', superOnly: true, keywords: 'canva marcos tiras plantilla png transparente' },
  { label: 'Configuración', icon: 'settings', route: '/dashboard/settings', group: 'Sistema', superOnly: true, keywords: 'marca blanca logo color whatsapp purga ajustes', key: 's' },
  { label: 'Mi perfil', icon: 'crown', route: '/dashboard/profile', group: 'Cuenta', keywords: 'cuenta contraseña avatar' },
  { label: 'Ayuda y soporte', icon: 'help', route: '/dashboard/help-support', group: 'Cuenta', keywords: 'faq preguntas soporte' },
];

export interface NavSection {
  category: NavGroupName;
  items: NavEntry[];
}

export function navFor(role: UserRole | null | undefined, groups?: NavGroupName[]): NavSection[] {
  const isSuper = role === 'SUPERADMIN';
  const order: NavGroupName[] = groups ?? ['Evento en curso', 'Negocio', 'Sistema', 'Cuenta'];
  return order
    .map((category) => ({
      category,
      items: NAV_ENTRIES.filter((e) => e.group === category && (!e.superOnly || isSuper)),
    }))
    .filter((s) => s.items.length > 0);
}
