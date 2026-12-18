import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { BrandingService } from '../../core/services/branding.service';
import { ThemeService } from '../../shared/services/theme.service';
import { BrandMarkComponent } from '../../shared/ui/brand-mark/brand-mark.component';
import { IconComponent } from '../../shared/ui/icon/icon.component';

export type LegalDoc = 'privacidad' | 'terminos';

interface TocItem {
  id: string;
  label: string;
}

/**
 * Política de privacidad y términos de uso (rutas públicas /privacidad y /terminos).
 * El responsable y el contacto salen de la marca blanca (system_settings.brand_*),
 * así los textos siguen al negocio sin tocar código.
 * Al cambiar algo importante del texto, actualiza `updated`.
 */
@Component({
  selector: 'app-legal-page',
  standalone: true,
  imports: [RouterLink, BrandMarkComponent, IconComponent],
  templateUrl: './legal.page.html',
  styleUrl: './legal.page.css',
})
export class LegalPage {
  private readonly _branding = inject(BrandingService);
  private readonly _theme = inject(ThemeService);

  protected readonly brand = this._branding.brand;
  protected readonly whatsappUrl = this._branding.supportWhatsappUrl;
  protected readonly updated = '11 de diciembre de 2026';
  protected readonly year = new Date().getFullYear();

  protected readonly doc = toSignal(
    inject(ActivatedRoute).data.pipe(map((d) => (d['doc'] as LegalDoc) ?? 'privacidad')),
    { initialValue: 'privacidad' as LegalDoc }
  );

  protected readonly title = computed(() =>
    this.doc() === 'privacidad' ? 'Política de privacidad' : 'Términos de uso'
  );

  protected readonly toc = computed<TocItem[]>(() =>
    this.doc() === 'privacidad'
      ? [
          { id: 'responsable', label: 'Quién es responsable' },
          { id: 'datos', label: 'Qué datos recogemos' },
          { id: 'uso', label: 'Para qué los usamos' },
          { id: 'compartir', label: 'Con quién se comparten' },
          { id: 'tiempo', label: 'Cuánto tiempo se guardan' },
          { id: 'menores', label: 'Menores de edad' },
          { id: 'derechos', label: 'Tus derechos' },
          { id: 'cookies', label: 'Cookies y almacenamiento' },
          { id: 'cambios', label: 'Cambios a esta política' },
        ]
      : [
          { id: 'servicio', label: 'El servicio' },
          { id: 'contratacion', label: 'Contratación y pago' },
          { id: 'evento', label: 'Durante el evento' },
          { id: 'uso-aceptable', label: 'Uso aceptable' },
          { id: 'fotos', label: 'Tus fotos' },
          { id: 'album', label: 'El álbum' },
          { id: 'responsabilidad', label: 'Límites de responsabilidad' },
          { id: 'ley', label: 'Ley aplicable y contacto' },
        ]
  );

  protected readonly landingTheme = computed<'light' | 'dark'>(() =>
    this._theme.preference() === 'light' ? 'light' : 'dark'
  );

  protected toggleTheme(): void {
    this._theme.setTheme(this.landingTheme() === 'light' ? 'darkroom' : 'light');
  }

  protected goTo(event: Event, id: string): void {
    event.preventDefault();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }
}
