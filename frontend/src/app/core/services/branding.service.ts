import { Injectable, inject, signal, computed } from '@angular/core';
import { SupabaseService } from './supabase.service';

/** Marca blanca del negocio (system_settings.brand_*). */
export interface Branding {
  name: string;
  tagline: string;
  logoUrl: string | null;
  primaryColor: string;
  supportWhatsapp: string | null;
  website: string | null;
  instagram: string | null;
  footerText: string | null;
}

export const DEFAULT_BRANDING: Branding = {
  name: 'gocam360',
  tagline: 'Fotos impresas al momento para tus eventos',
  logoUrl: null,
  primaryColor: '#6C5CFF',
  supportWhatsapp: null,
  website: null,
  instagram: null,
  footerText: null,
};

const CACHE_KEY = 'gocam360_branding';

/**
 * Carga la marca una vez al arrancar (RPC pública get_public_branding) y la
 * aplica a la pestaña: título, favicon y variable CSS --brand.
 * Se cachea en localStorage para que el nombre no parpadee al recargar.
 */
@Injectable({ providedIn: 'root' })
export class BrandingService {
  private readonly _supabase = inject(SupabaseService);
  private readonly _brand = signal<Branding>(this.readCache());

  readonly brand = this._brand.asReadonly();
  readonly initial = computed(() => this._brand().name.trim().charAt(0).toUpperCase() || 'G');
  readonly supportWhatsappUrl = computed(() => {
    const phone = this._brand().supportWhatsapp?.replace(/\D/g, '');
    return phone ? `https://wa.me/${phone}` : null;
  });
  readonly instagramUrl = computed(() => {
    const ig = this._brand().instagram?.replace(/^@/, '');
    return ig ? `https://instagram.com/${ig}` : null;
  });

  constructor() {
    this.apply(this._brand());
  }

  async load(): Promise<Branding> {
    try {
      const { data, error } = await this._supabase.rpc('get_public_branding');
      if (!error && data) this.set(this.fromRow(data));
    } catch {
      // Sin red: queda la marca en caché o la de fábrica.
    }
    return this._brand();
  }

  /** Aplica una marca recién guardada en Configuración. */
  set(brand: Branding): void {
    this._brand.set(brand);
    this.apply(brand);
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(brand));
    } catch {
      /* almacenamiento no disponible */
    }
  }

  fromRow(row: any): Branding {
    return {
      name: row?.name || row?.brand_name || DEFAULT_BRANDING.name,
      tagline: row?.tagline ?? row?.brand_tagline ?? DEFAULT_BRANDING.tagline,
      logoUrl: row?.logo_url ?? row?.brand_logo_url ?? null,
      primaryColor: row?.primary_color || row?.brand_primary_color || DEFAULT_BRANDING.primaryColor,
      supportWhatsapp: row?.support_whatsapp ?? row?.brand_support_whatsapp ?? null,
      website: row?.website ?? row?.brand_website ?? null,
      instagram: row?.instagram ?? row?.brand_instagram ?? null,
      footerText: row?.footer_text ?? row?.brand_footer_text ?? null,
    };
  }

  private readCache(): Branding {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? { ...DEFAULT_BRANDING, ...JSON.parse(raw) } : DEFAULT_BRANDING;
    } catch {
      return DEFAULT_BRANDING;
    }
  }

  private apply(brand: Branding): void {
    if (typeof document === 'undefined') return;
    // La pestaña muestra solo el nombre de la marca (el lema queda para la página).
    document.title = brand.name;
    document.documentElement.style.setProperty('--brand', brand.primaryColor);

    let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (brand.logoUrl) {
      if (!icon) {
        icon = document.createElement('link');
        icon.rel = 'icon';
        document.head.appendChild(icon);
      }
      // Favicon cuadrado desde Cloudinary (si el logo es de Cloudinary).
      icon.href = brand.logoUrl.includes('/image/upload/')
        ? brand.logoUrl.replace('/image/upload/', '/image/upload/c_pad,w_64,h_64,b_transparent,f_png/')
        : brand.logoUrl;
    }
  }
}
