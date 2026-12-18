import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';

/** Secciones del dashboard del dueño que se pueden mostrar u ocultar. */
export const DASHBOARD_SECTIONS = [
  { id: 'kpis', label: 'Resumen', description: 'Equipo, eventos, fotos e impresiones.' },
  { id: 'server', label: 'Servidor', description: 'Procesador, memoria, disco y servicios del VPS.' },
  { id: 'storage', label: 'Almacenamiento', description: 'Espacio de fotos y respaldos.' },
  { id: 'charts', label: 'Actividad de la semana', description: 'Fotos e impresiones por día.' },
  { id: 'operations', label: 'Operación', description: 'Impresiones por foto, clientes nuevos y galerías por vencer.' },
  { id: 'recent', label: 'Últimos movimientos', description: 'Actividad reciente y accesos rápidos.' },
] as const;
export type DashboardSection = (typeof DASHBOARD_SECTIONS)[number]['id'];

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
  backupsBytes: number;
  backupsFiles: number;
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

export interface BackupFile {
  name: string;
  kind: 'daily' | 'weekly' | 'monthly' | string;
  bytes: number;
  at: string;
}

export interface BackupStatus {
  syncedAt?: string;
  timezone?: string;
  running?: boolean;
  last?: { status?: 'ok' | 'error'; at?: string; file?: string; size?: string; message?: string };
  files?: BackupFile[];
  remotes?: string[];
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
  backup: { enabled: boolean; time: string; offsite: boolean; status: BackupStatus };
}

export interface ServerSettings {
  dashboard_sections: DashboardSection[];
  backup_enabled: boolean;
  backup_time: string;
  backup_keep_daily: number;
  backup_keep_weekly: number;
  backup_keep_monthly: number;
  backup_offsite_enabled: boolean;
  backup_offsite_remote: string | null;
  backup_include_files: boolean;
  backup_requested_at: string | null;
  backup_status: BackupStatus;
  updated_at: string;
}

export type ServerSettingsUpdate = Partial<Omit<ServerSettings, 'backup_status' | 'updated_at'>>;

/** Servidor propio (VPS): salud, secciones del dashboard y respaldos. Solo SUPER_ADMIN. */
@Injectable({ providedIn: 'root' })
export class ServerService {
  private readonly _supabase = inject(SupabaseService);

  async health(): Promise<ServerHealth> {
    const { data, error } = await this._supabase.rpc('get_server_health');
    if (error) throw new Error(error.message);
    return data as ServerHealth;
  }

  async settings(): Promise<ServerSettings> {
    const { data, error } = await this._supabase.from('server_settings').select('*').eq('id', 'server').single();
    if (error) throw new Error(error.message);
    const s = data as ServerSettings;
    return { ...s, backup_time: (s.backup_time ?? '03:30').slice(0, 5) };
  }

  async update(patch: ServerSettingsUpdate): Promise<ServerSettings> {
    const { data, error } = await this._supabase.from('server_settings').update(patch).eq('id', 'server').select('*').single();
    if (error) throw new Error(error.message);
    const s = data as ServerSettings;
    return { ...s, backup_time: (s.backup_time ?? '03:30').slice(0, 5) };
  }

  /** "Respaldar ahora": el servicio de respaldos lo toma en menos de un minuto. */
  requestBackup(): Promise<ServerSettings> {
    return this.update({ backup_requested_at: new Date().toISOString() });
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
