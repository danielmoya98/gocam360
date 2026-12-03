import { Injectable, inject, signal } from '@angular/core';
import { Observable, from, tap } from 'rxjs';
import { SupabaseService } from './supabase.service';
import { Branding, BrandingService } from './branding.service';

export interface SystemSettingsDto {
  defaultMaxPhotosPerGuest: number;
  defaultMaxPrintsPerGuest: number;
  defaultGalleryRetentionDays: number;
  autoPurgeEnabled: boolean;
  whatsappGuestMessage: string;
  whatsappHostMessage: string;
}

export interface PurgeResultDto {
  expiredEventsCount: number;
  deletedPhotosCount: number;
  executedAt: string | Date;
  /** Assets que siguen en la cola de borrado de Cloudinary */
  pendingAssets?: number;
  /** true si se pidió a la Edge Function cloudinary-purge que procese la cola */
  cloudinaryPurgeRequested?: boolean;
}

@Injectable({
  providedIn: 'root',
})
export class SettingsService {
  private readonly _supabase = inject(SupabaseService);
  private readonly _branding = inject(BrandingService);

  private readonly _settings = signal<SystemSettingsDto>({
    defaultMaxPhotosPerGuest: 15,
    defaultMaxPrintsPerGuest: 2,
    defaultGalleryRetentionDays: 7,
    autoPurgeEnabled: true,
    whatsappGuestMessage:
      '¡Hola {guest_name}! 🎉 Tu fotografía del evento *{event_name}* ya está impresa y lista para retirar en la mesa de fotos. 📸✨',
    whatsappHostMessage:
      '¡Hola {host_name}! Te compartimos el enlace con todas las fotos de tu evento *{event_name}*: {gallery_url}',
  });

  readonly settings = this._settings.asReadonly();

  /**
   * Carga los ajustes globales desde Supabase
   */
  loadSettings(): Observable<SystemSettingsDto> {
    const fetchPromise = async (): Promise<SystemSettingsDto> => {
      const { data, error } = await this._supabase
        .from('system_settings')
        .select('*')
        .eq('id', 'global_config')
        .single();

      if (error || !data) {
        return this._settings();
      }

      return {
        defaultMaxPhotosPerGuest: data.default_max_photos_per_guest ?? 15,
        defaultMaxPrintsPerGuest: data.default_max_prints_per_guest ?? 2,
        defaultGalleryRetentionDays: data.default_gallery_retention_days ?? 7,
        autoPurgeEnabled: data.auto_purge_enabled ?? true,
        whatsappGuestMessage: data.whatsapp_guest_message || this._settings().whatsappGuestMessage,
        whatsappHostMessage: data.whatsapp_host_message || this._settings().whatsappHostMessage,
      };
    };

    return from(fetchPromise()).pipe(
      tap((loaded) => this._settings.set(loaded))
    );
  }

  /**
   * Guarda los ajustes globales en Supabase
   */
  updateSettings(settings: SystemSettingsDto): Observable<SystemSettingsDto> {
    const updatePromise = async (): Promise<SystemSettingsDto> => {
      const { data, error } = await this._supabase
        .from('system_settings')
        .upsert({
          id: 'global_config',
          default_max_photos_per_guest: settings.defaultMaxPhotosPerGuest,
          default_max_prints_per_guest: settings.defaultMaxPrintsPerGuest,
          default_gallery_retention_days: settings.defaultGalleryRetentionDays,
          auto_purge_enabled: settings.autoPurgeEnabled,
          whatsapp_guest_message: settings.whatsappGuestMessage,
          whatsapp_host_message: settings.whatsappHostMessage,
          updated_at: new Date().toISOString(),
        })
        .select('*')
        .single();

      if (error) {
        throw new Error(error.message || 'Error al guardar configuración global');
      }

      return settings;
    };

    return from(updatePromise()).pipe(
      tap((saved) => this._settings.set(saved))
    );
  }

  /**
   * Ejecuta la purga de almacenamiento bajo demanda
   */
  runManualPurge(): Observable<PurgeResultDto> {
    const purgePromise = async (): Promise<PurgeResultDto> => {
      const { data, error } = await this._supabase.rpc('purge_expired_storage');

      if (error) {
        throw new Error(error.message || 'Error al ejecutar la purga de almacenamiento');
      }

      return data as PurgeResultDto;
    };

    return from(purgePromise());
  }

  /**
   * Guarda la marca blanca (columnas brand_* de system_settings; solo SUPER_ADMIN
   * por RLS) y la aplica al instante en esta pestaña.
   */
  async updateBranding(brand: Branding): Promise<Branding> {
    const clean = (v: string | null | undefined) => (v ?? '').trim() || null;
    const { data, error } = await this._supabase
      .from('system_settings')
      .update({
        brand_name: brand.name.trim(),
        brand_tagline: brand.tagline.trim(),
        brand_logo_url: clean(brand.logoUrl),
        brand_primary_color: brand.primaryColor.toUpperCase(),
        brand_support_whatsapp: clean(brand.supportWhatsapp),
        brand_website: clean(brand.website),
        brand_instagram: clean(brand.instagram),
        brand_footer_text: clean(brand.footerText),
        updated_at: new Date().toISOString(),
      })
      .eq('id', 'global_config')
      .select('*')
      .single();

    if (error) throw new Error(this.brandError(error.message));
    const saved = this._branding.fromRow(data);
    this._branding.set(saved);
    return saved;
  }

  private brandError(message: string): string {
    if (message.includes('brand_support_whatsapp')) return 'El WhatsApp debe tener solo dígitos (6 a 20), con + opcional.';
    if (message.includes('brand_website')) return 'El sitio web debe empezar con http:// o https://.';
    if (message.includes('brand_instagram')) return 'El usuario de Instagram no es válido.';
    if (message.includes('brand_primary_color')) return 'El color debe ser hexadecimal, p. ej. #7C3AED.';
    if (message.includes('brand_logo_url')) return 'El logo debe ser una URL https://.';
    if (message.includes('brand_name')) return 'El nombre debe tener entre 1 y 40 caracteres.';
    return message || 'No se pudo guardar la marca.';
  }
}
