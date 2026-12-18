import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { BrandingService } from '../../core/services/branding.service';
import { SettingsService } from '../../core/services/settings.service';
import { AuthService } from '../../entities/session/auth.service';
import { ThemeService } from '../../shared/services/theme.service';
import { ToastService } from '../../shared/services/toast.service';
import { HlmButtonDirective } from '../../shared/ui/button/hlm-button.directive';
import { HlmInputDirective } from '../../shared/ui/input/hlm-input.directive';
import { IconComponent } from '../../shared/ui/icon/icon.component';

export interface SetupDto {
  companyName: string;
  name: string;
  email: string;
  password: string;
}

@Component({
  selector: 'app-setup',
  standalone: true,
  imports: [HlmButtonDirective, HlmInputDirective, IconComponent],
  templateUrl: './setup.page.html',
  styleUrl: './setup.page.css',
})
export class SetupPage {
  protected readonly authService = inject(AuthService);
  protected readonly themeService = inject(ThemeService);
  private readonly _router = inject(Router);
  private readonly _toast = inject(ToastService);
  private readonly _branding = inject(BrandingService);
  private readonly _settings = inject(SettingsService);

  protected readonly showPassword = signal(false);
  protected readonly isSubmitting = signal(false);

  protected readonly companyName = signal('');
  protected readonly name = signal('');
  protected readonly email = signal('');
  protected readonly password = signal('');

  onSetupSubmit(): void {
    if (!this.name() || !this.email() || !this.password()) {
      this._toast.error('Faltan datos', 'Completa tu nombre, tu correo y tu contraseña.');
      return;
    }

    if (this.password().length < 8) {
      this._toast.error('Contraseña corta', 'La contraseña debe tener al menos 8 caracteres.');
      return;
    }

    this.isSubmitting.set(true);

    this.authService.createFirstAdmin({
      companyName: this.companyName(),
      name: this.name(),
      email: this.email(),
      password: this.password(),
    }).subscribe({
      next: async () => {
        await this.saveBusinessName();
        this.isSubmitting.set(false);
        this._toast.success('Cuenta creada', 'Ya puedes crear tu primer evento.');
        this._router.navigate(['/dashboard']);
      },
      error: (err) => {
        this.isSubmitting.set(false);
        const msg = err?.message || err?.error?.message || 'No se pudo crear la cuenta';
        this._toast.error('No se pudo crear la cuenta', msg);
      },
    });
  }

  /** El nombre del negocio es el de la marca blanca. Si falla, la cuenta ya existe: solo se avisa. */
  private async saveBusinessName(): Promise<void> {
    const name = this.companyName().trim();
    if (!name) return;
    try {
      const current = await this._branding.load();
      await this._settings.updateBranding({ ...current, name });
    } catch {
      this._toast.error('No se guardó el nombre del negocio', 'Ponlo en Configuración → Marca blanca.');
    }
  }
}
