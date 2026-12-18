import { Injectable, inject } from '@angular/core';
import { OWN_SERVER } from './storage-media.service';
import { SupabaseService } from './supabase.service';

/** Secciones del dashboard del dueño que se pueden mostrar u ocultar. */
export const DASHBOARD_SECTIONS = [
  { id: 'kpis', label: 'Resumen', description: 'Equipo, eventos, fotos e impresiones.' },
  { id: 'server', label: 'Servidor', description: 'Procesador, memoria, disco y servicios del VPS.' },
  { id: 'storage', label: 'Almacenamiento', description: 'Espacio que ocupan las fotos.' },
  { id: 'charts', label: 'Actividad de la semana', description: 'Fotos e impresiones por día.' },
  { id: 'operations', label: 'Operación', description: 'Impresiones por foto, clientes nuevos y galerías por vencer.' },
  { id: 'recent', label: 'Últimos movimientos', description: 'Actividad reciente y accesos rápidos.' },
] as const;
export type DashboardSection = (typeof DASHBOARD_SECTIONS)[number]['id'];

/** Secciones que existen en este despliegue: en la nube no hay VPS que mostrar. */
export const AVAILABLE_SECTIONS = DASHBOARD_SECTIONS.filter((s) => OWN_SERVER || s.id !== 'server');

/** Espacio de las imágenes en la nube (Edge Function `media-usage`). */
export interface MediaUsage {
  bytes: number;
  files: number;
  /** Hay más archivos de los que se contaron. */
  truncated: boolean;
  topEvents: { eventId: string; name?: string | null; bytes: number; files: number }[];
  planUsedPercent: number | null;
}

export interface HostMetrics {
  cpuPercent: number;
  cores: number;
  load1: number;
  load5: number;
  load15: number;
  memTotal: number;
  memUsed: number;
  memUsedPercent: number;
  swapTotal: number;
  swapUsed: number;
  diskTotal: number;
  diskUsed: number;
  diskFree: number;
  diskUsedPercent: number;
  uptimeSeconds: number;
  kernel: string;
}

export interface ContainerMetrics {
  service: string;
  name: string;
  state: string;
  status: string;
  health: string | null;
  restarts?: number;
  startedAt?: string | null;
  cpuPercent?: number;
  memBytes?: number;
  memLimit?: number;
  error?: string;
}

export interface ServerHealth {
  takenAt: string | null;
  monitorAgeSeconds: number | null;
  host: HostMetrics | null;
  containers: ContainerMetrics[];
  history: { at: string; cpu: number; mem: number; disk: number }[];
  database: {
    sizeBytes: number;
    connectionsActive: number;
    connectionsIdle: number;
    connectionsTotal: number;
    connectionsMax: number;
  };
  storage: {
    bytes: number;
    files: number;
    topEvents: { eventId: string; name: string | null; status: string | null; bytes: number; files: number }[];
  };
}

export interface ServerSettings {
  dashboard_sections: DashboardSection[];
  updated_at: string;
}

export type ServerSettingsUpdate = Partial<Omit<ServerSettings, 'updated_at'>>;

/** Servidor propio (VPS): salud y secciones del dashboard. Solo SUPER_ADMIN. */
@Injectable({ providedIn: 'root' })
export class ServerService {
  private readonly _supabase = inject(SupabaseService);

  async health(): Promise<ServerHealth> {
    const { data, error } = await this._supabase.rpc('get_server_health');
    if (error) throw new Error(error.message);
    return data as ServerHealth;
  }

  /** Solo modo nube: lo que ocupan las imágenes donde se guardan, con el nombre de cada evento. */
  async mediaUsage(): Promise<MediaUsage> {
    const { data, error } = await this._supabase.client.functions.invoke<MediaUsage>('media-usage', { body: {} });
    if (error || !data) throw new Error('No se pudo leer el espacio usado');
    if (!data.topEvents.length) return data;
    const { data: events } = await this._supabase.from('events').select('id, name').in('id', data.topEvents.map((e) => e.eventId));
    const names = new Map((events ?? []).map((e: { id: string; name: string }) => [e.id, e.name]));
    return { ...data, topEvents: data.topEvents.map((e) => ({ ...e, name: names.get(e.eventId) ?? null })) };
  }

  async settings(): Promise<ServerSettings> {
    const { data, error } = await this._supabase.from('server_settings').select('*').eq('id', 'server').single();
    if (error) throw new Error(error.message);
    return data as ServerSettings;
  }

  async update(patch: ServerSettingsUpdate): Promise<ServerSettings> {
    const { data, error } = await this._supabase.from('server_settings').update(patch).eq('id', 'server').select('*').single();
    if (error) throw new Error(error.message);
    return data as ServerSettings;
  }
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
export function formatBytes(n: number | null | undefined, digits = 1): string {
  let v = Number(n) || 0;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString('es', { maximumFractionDigits: i === 0 ? 0 : digits })} ${UNITS[i]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min`;
  return `${s} s`;
}
