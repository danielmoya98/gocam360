import { Component, inject, signal } from '@angular/core';
import { BrandingService } from '../../core/services/branding.service';
import { BrandMarkComponent } from '../../shared/ui/brand-mark/brand-mark.component';
import { Router, RouterLink } from '@angular/router';
import { form, FormField, submit, required, email, minLength } from '@angular/forms/signals';
import { AuthService } from '../../entities/session/auth.service';
import { ThemeService } from '../../shared/services/theme.service';
import { ToastService } from '../../shared/services/toast.service';
import { HlmButtonDirective } from '../../shared/ui/button/hlm-button.directive';
import { HlmInputDirective } from '../../shared/ui/input/hlm-input.directive';
import { IconComponent } from '../../shared/ui/icon/icon.component';

export interface TestimonialSlide {
  quote: string;
  author: string;
  role: string;
  image: string;
}

export interface LoginDto {
  email: string;
  password: string;
}

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [RouterLink, FormField, HlmButtonDirective, HlmInputDirective, IconComponent, BrandMarkComponent],
  templateUrl: './login.page.html',
  styleUrl: './login.page.css',
})
export class LoginPage {
  protected readonly brand = inject(BrandingService).brand;
  protected readonly year = new Date().getFullYear();
  protected readonly authService = inject(AuthService);
  private readonly _router = inject(Router);
  private readonly _toast = inject(ToastService);
  protected readonly themeService = inject(ThemeService);

  protected readonly showPassword = signal(false);
  protected readonly activeSlideIndex = signal(0);

  protected readonly slides: TestimonialSlide[] = [
    {
      quote: "Cada foto que piden tus invitados entra a la cola y sale impresa en 10x15, sin que nadie tenga que tocar la impresora.",
      author: "Mesa de impresión",
      role: "Copias a 300 dpi con aviso por WhatsApp",
      image: "https://images.unsplash.com/photo-1511578314322-379afb476865?w=1200&auto=format&fit=crop&q=80",
    },
    {
      quote: "Un QR en cada mesa y un límite de copias por invitado: la fila avanza y el papel alcanza para toda la noche.",
      author: "Invitados sin app",
      role: "Entran con su nombre y su WhatsApp",
      image: "https://images.unsplash.com/photo-1492684223066-81342ee5ff30?w=1200&auto=format&fit=crop&q=80",
    },
    {
      quote: "El muro en vivo, la cola de impresión y la galería del anfitrión se manejan desde este mismo panel.",
      author: "Todo el evento en un lugar",
      role: "Muro, impresiones, galería y álbum en ZIP",
      image: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=1200&auto=format&fit=crop&q=80",
    },
  ];

  protected readonly credentials = signal<LoginDto>({
    email: '',
    password: '',
  });

  protected readonly loginForm = form(this.credentials, (s) => {
    required(s.email, { message: 'Por favor ingresa tu correo electrónico' });
    email(s.email, { message: 'Ingresa un correo electrónico válido' });
    required(s.password, { message: 'La contraseña es obligatoria' });
    minLength(s.password, 6, { message: 'Debe tener al menos 6 caracteres' });
  });

  onSubmit(): void {
    submit(this.loginForm, async () => {
      const { email, password } = this.credentials();
      this.authService.login({ email, password }).subscribe({
        next: () => {
          this._toast.success('Bienvenido de nuevo', 'Sesión iniciada correctamente');
          // El operador trabaja en la consola del evento; el dueño en el panel
          this._router.navigate([this.authService.userRole() === 'ADMIN' ? '/consola' : '/dashboard']);
        },
        error: (err) => {
          const errorMsg = err?.message || err?.error?.message || 'Credenciales inválidas o error de conexión con el servidor';
          this._toast.error('Error al iniciar sesión', errorMsg);
        },
      });
    });
  }
}
