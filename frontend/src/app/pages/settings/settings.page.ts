import { Component, inject, signal, OnInit } from '@angular/core';
import { form, FormField, submit } from '@angular/forms/signals';
import { ToastService } from '../../shared/services/toast.service';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { HlmInputDirective } from '../../shared/ui/input/hlm-input.directive';
import { EventsService, EventItemResponseDto } from '../events/services/events.service';
import { SettingsService, SystemSettingsDto } from '../../core/services/settings.service';
import { BrandingService, DEFAULT_BRANDING } from '../../core/services/branding.service';
import { CloudinaryService } from '../../core/services/cloudinary.service';

/** Formulario de marca blanca: todo texto (vacío = sin valor). */
interface BrandForm {
  name: string;
  tagline: string;
  logoUrl: string;
  primaryColor: string;
  supportWhatsapp: string;
  website: string;
  instagram: string;
  footerText: string;
}

@Component({
  selector: 'app-settings-page',
  standalone: true,
  imports: [FormField, IconComponent, HlmInputDirective],
  templateUrl: './settings.page.html',
  styleUrl: './settings.page.css',
})
export class SettingsPage implements OnInit {
  private readonly _settingsService = inject(SettingsService);
  private readonly _eventsService = inject(EventsService);
  private readonly _toastService = inject(ToastService);
  private readonly _branding = inject(BrandingService);
  private readonly _cloudinary = inject(CloudinaryService);

  protected readonly isSavingBrand = signal(false);
  protected readonly isUploadingLogo = signal(false);
  protected readonly brandModel = signal<BrandForm>(this.toForm(this._branding.brand()));
  protected readonly brandForm = form(this.brandModel);

  protected readonly isSaving = signal(false);
  protected readonly isPurging = signal(false);
  protected readonly eventsList = signal<EventItemResponseDto[]>([]);

  protected readonly settingsModel = signal<SystemSettingsDto>({
    defaultMaxPhotosPerGuest: 15,
    defaultMaxPrintsPerGuest: 2,
    defaultGalleryRetentionDays: 7,
    autoPurgeEnabled: true,
    whatsappGuestMessage:
      '¡Hola {guest_name}! 🎉 Tu fotografía del evento *{event_name}* ya está impresa y lista para retirar en la mesa de fotos. 📸✨',
    whatsappHostMessage:
      '¡Hola {host_name}! Te compartimos el enlace con todas las fotos de tu evento *{event_name}*: {gallery_url}',
  });

  protected readonly settingsForm = form(this.settingsModel);

  ngOnInit(): void {
    this._branding.load().then((b) => this.brandModel.set(this.toForm(b)));

    this._settingsService.loadSettings().subscribe({
      next: (settings) => {
        this.settingsModel.set(settings);
      },
    });

    this._eventsService.findAll().subscribe({
      next: (events) => {
        this.eventsList.set(events);
      },
    });
  }

  onSaveSettings(): void {
    submit(this.settingsForm, async () => {
      this.isSaving.set(true);
      const currentValues = this.settingsModel();

      this._settingsService.updateSettings(currentValues).subscribe({
        next: () => {
          this.isSaving.set(false);
          this._toastService.success(
            'Configuración Guardada',
            'Los parámetros globales y reglas de retención han sido actualizados en Supabase.'
          );
        },
        error: (err) => {
          this.isSaving.set(false);
          this._toastService.error('Error al guardar', err?.message || 'No se pudo guardar la configuración.');
        },
      });
    });
  }

  onRunManualPurge(): void {
    this.isPurging.set(true);
    this._toastService.info('Ejecutando Purga', 'Analizando eventos expirados en Supabase y Cloudinary...');

    this._settingsService.runManualPurge().subscribe({
      next: (res) => {
        this.isPurging.set(false);
        this._toastService.success(
          'Purga Completada',
          `Se procesaron ${res.expiredEventsCount} eventos expirados y se liberaron ${res.deletedPhotosCount} fotos.` +
            (res.cloudinaryPurgeRequested ? ` Borrando ${res.pendingAssets ?? 0} archivo(s) de Cloudinary en segundo plano.` : '')
        );
      },
      error: (err) => {
        this.isPurging.set(false);
        this._toastService.error('Error de Purga', err?.message || 'No se pudo completar la purga.');
      },
    });
  }

  private toForm(b: typeof DEFAULT_BRANDING): BrandForm {
    return {
      name: b.name,
      tagline: b.tagline ?? '',
      logoUrl: b.logoUrl ?? '',
      primaryColor: b.primaryColor,
      supportWhatsapp: b.supportWhatsapp ?? '',
      website: b.website ?? '',
      instagram: b.instagram ?? '',
      footerText: b.footerText ?? '',
    };
  }

  protected setBrandColor(color: string): void {
    this.brandModel.update((m) => ({ ...m, primaryColor: color.toUpperCase() }));
  }

  protected onLogoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) {
      this._toastService.error('Logo no válido', 'Sube una imagen PNG, JPG, SVG o WebP de hasta 5 MB.');
      return;
    }
    this.isUploadingLogo.set(true);
    this._cloudinary.uploadImage(file, 'gocam360/branding', ['gocam360', 'branding']).subscribe({
      next: (res) => {
        this.isUploadingLogo.set(false);
        this.brandModel.update((m) => ({ ...m, logoUrl: res.secureUrl }));
        this._toastService.info('Logo subido', 'Guarda la marca para aplicarlo.');
      },
      error: (err) => {
        this.isUploadingLogo.set(false);
        this._toastService.error('Error al subir el logo', err?.message || 'Inténtalo de nuevo.');
      },
    });
  }

  protected removeLogo(): void {
    this.brandModel.update((m) => ({ ...m, logoUrl: '' }));
  }

  protected async onSaveBranding(): Promise<void> {
    const m = this.brandModel();
    if (!m.name.trim()) {
      this._toastService.error('Falta el nombre', 'La marca necesita un nombre.');
      return;
    }
    if (!/^#[0-9A-Fa-f]{6}$/.test(m.primaryColor)) {
      this._toastService.error('Color no válido', 'Usa un color hexadecimal, p. ej. #7C3AED.');
      return;
    }
    this.isSavingBrand.set(true);
    try {
      const saved = await this._settingsService.updateBranding({
        name: m.name,
        tagline: m.tagline,
        logoUrl: m.logoUrl,
        primaryColor: m.primaryColor,
        supportWhatsapp: m.supportWhatsapp,
        website: m.website,
        instagram: m.instagram,
        footerText: m.footerText,
      });
      this.brandModel.set(this.toForm(saved));
      this._toastService.success('Marca guardada', 'El login, el panel y la página del invitado ya usan la nueva marca.');
    } catch (err: any) {
      this._toastService.error('Error al guardar la marca', err?.message || 'No se pudo guardar.');
    } finally {
      this.isSavingBrand.set(false);
    }
  }
}
