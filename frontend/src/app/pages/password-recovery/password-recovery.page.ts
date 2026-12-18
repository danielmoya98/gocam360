import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { SupabaseService } from '../../core/services/supabase.service';
import { BrandingService } from '../../core/services/branding.service';
import { BrandMarkComponent } from '../../shared/ui/brand-mark/brand-mark.component';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { ToastService } from '../../shared/services/toast.service';

type Step = 'request' | 'sent' | 'checking' | 'reset' | 'invalid' | 'done';

/**
 * Recuperación de contraseña del equipo (dueño y operadores; los invitados no
 * tienen contraseña).
 *  - /recuperar: pide el correo y Supabase Auth manda el enlace (SMTP del servidor).
 *  - /restablecer: llega desde el correo (#access_token…&type=recovery) o desde un
 *    enlace generado por el dueño (?token_hash=…&type=recovery) y fija la nueva clave.
 */
@Component({
  selector: 'app-password-recovery',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BrandMarkComponent, IconComponent],
  template: `
    <main class="min-h-dvh grid place-items-center bg-background text-foreground px-4 py-10">
      <div class="w-full max-w-sm space-y-6">
        <div class="flex items-center gap-3">
          <app-brand-mark size="md" />
          <div>
            <p class="font-display text-[15px] font-bold leading-tight">{{ brand().name }}</p>
            <p class="text-[11px] text-muted-foreground">Panel de control</p>
          </div>
        </div>

        <section class="surface rounded-2xl p-6 space-y-5" aria-live="polite">
          @switch (step()) {
            @case ('request') {
              <header class="space-y-1">
                <h1 class="font-display text-xl font-bold">Recuperar contraseña</h1>
                <p class="text-xs text-muted-foreground">Escribe el correo de tu cuenta del panel y te enviamos un enlace para elegir una nueva.</p>
              </header>
              <form class="space-y-3" (submit)="requestLink(); $event.preventDefault()">
                <label class="block space-y-1">
                  <span class="text-xs font-semibold">Correo electrónico</span>
                  <input #email type="email" required autocomplete="email" [value]="emailValue()"
                    (input)="emailValue.set(email.value)"
                    class="w-full h-10 px-3 rounded-lg bg-card border border-border text-sm focus:outline-none focus:border-brand"
                    placeholder="tu@correo.com" />
                </label>
                <button type="submit" [disabled]="busy() || !emailOk()"
                  class="w-full h-10 rounded-lg bg-brand text-white text-sm font-bold disabled:opacity-50 cursor-pointer">
                  {{ busy() ? 'Enviando…' : 'Enviar enlace' }}
                </button>
              </form>
            }
            @case ('sent') {
              <header class="space-y-2">
                <app-icon name="check" class="w-6 h-6 text-emerald-400" />
                <h1 class="font-display text-xl font-bold">Revisa tu correo</h1>
                <p class="text-xs text-muted-foreground leading-relaxed">
                  Si <strong class="text-foreground">{{ emailValue() }}</strong> es una cuenta del panel, te llegará un enlace en unos minutos.
                  Vale por 1 hora y sirve una sola vez. Revisa también la carpeta de spam.
                </p>
                <p class="text-xs text-muted-foreground leading-relaxed">
                  ¿No llega? Si eres operador, pídele al dueño un enlace desde <em>Equipo</em>; te lo puede mandar por WhatsApp.
                </p>
              </header>
            }
            @case ('checking') {
              <p class="text-sm text-muted-foreground">Comprobando el enlace…</p>
            }
            @case ('invalid') {
              <header class="space-y-2">
                <h1 class="font-display text-xl font-bold">El enlace ya no sirve</h1>
                <p class="text-xs text-muted-foreground leading-relaxed">Venció (dura 1 hora) o ya se usó. Pide uno nuevo.</p>
              </header>
              <a routerLink="/recuperar" class="block text-center w-full h-10 leading-10 rounded-lg bg-brand text-white text-sm font-bold">Pedir otro enlace</a>
            }
            @case ('reset') {
              <header class="space-y-1">
                <h1 class="font-display text-xl font-bold">Nueva contraseña</h1>
                <p class="text-xs text-muted-foreground">Para <strong class="text-foreground">{{ accountEmail() }}</strong>. Mínimo 8 caracteres.</p>
              </header>
              <form class="space-y-3" (submit)="savePassword(); $event.preventDefault()">
                <label class="block space-y-1">
                  <span class="text-xs font-semibold">Nueva contraseña</span>
                  <input #pw type="password" autocomplete="new-password" minlength="8" required
                    (input)="password.set(pw.value)"
                    class="w-full h-10 px-3 rounded-lg bg-card border border-border text-sm focus:outline-none focus:border-brand" />
                </label>
                <div class="h-1 rounded-full bg-muted overflow-hidden" aria-hidden="true">
                  <div class="h-full transition-all" [style.width.%]="strength() * 25"
                    [class]="strength() >= 3 ? 'bg-emerald-400' : strength() === 2 ? 'bg-amber-400' : 'bg-rose-400'"></div>
                </div>
                <label class="block space-y-1">
                  <span class="text-xs font-semibold">Repetir contraseña</span>
                  <input #pw2 type="password" autocomplete="new-password" required
                    (input)="confirm.set(pw2.value)"
                    class="w-full h-10 px-3 rounded-lg bg-card border border-border text-sm focus:outline-none focus:border-brand" />
                </label>
                @if (confirm() && confirm() !== password()) {
                  <p class="text-[11px] text-rose-400">Las contraseñas no coinciden.</p>
                }
                <button type="submit" [disabled]="busy() || !canSave()"
                  class="w-full h-10 rounded-lg bg-brand text-white text-sm font-bold disabled:opacity-50 cursor-pointer">
                  {{ busy() ? 'Guardando…' : 'Guardar contraseña' }}
                </button>
              </form>
            }
            @case ('done') {
              <header class="space-y-2">
                <app-icon name="check" class="w-6 h-6 text-emerald-400" />
                <h1 class="font-display text-xl font-bold">Contraseña actualizada</h1>
                <p class="text-xs text-muted-foreground">Ya puedes entrar con tu nueva contraseña.</p>
              </header>
              <a routerLink="/login" class="block text-center w-full h-10 leading-10 rounded-lg bg-brand text-white text-sm font-bold">Iniciar sesión</a>
            }
          }
        </section>

        <a routerLink="/login" class="block text-center text-xs text-muted-foreground hover:text-foreground">Volver a iniciar sesión</a>
      </div>
    </main>
  `,
})
export class PasswordRecoveryPage implements OnInit {
  protected readonly brand = inject(BrandingService).brand;
  private readonly _supabase = inject(SupabaseService);
  private readonly _route = inject(ActivatedRoute);
  private readonly _toast = inject(ToastService);

  protected readonly step = signal<Step>('request');
  protected readonly busy = signal(false);
  protected readonly emailValue = signal('');
  protected readonly accountEmail = signal('');
  protected readonly password = signal('');
  protected readonly confirm = signal('');

  protected readonly emailOk = computed(() => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.emailValue().trim()));
  protected readonly strength = computed(() => {
    const p = this.password();
    let s = 0;
    if (p.length >= 8) s++;
    if (p.length >= 12) s++;
    if (/[A-Z]/.test(p) && /[a-z]/.test(p)) s++;
    if (/\d/.test(p) && /[^A-Za-z0-9]/.test(p)) s++;
    return s;
  });
  protected readonly canSave = computed(() => this.password().length >= 8 && this.password() === this.confirm());

  async ngOnInit(): Promise<void> {
    if (this._route.snapshot.data['mode'] !== 'reset') return;
    this.step.set('checking');
    const params = this._route.snapshot.queryParamMap;
    const tokenHash = params.get('token_hash');
    if (tokenHash) {
      // Enlace generado por el dueño (sin correo).
      const { data, error } = await this._supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
      return this.afterVerify(error ? null : data.user?.email ?? null);
    }
    // Enlace del correo: supabase-js toma la sesión del #fragmento (detectSessionInUrl).
    const hashError = new URLSearchParams(window.location.hash.slice(1)).get('error_description');
    const { data } = await this._supabase.auth.getSession();
    const user = data.session?.user;
    this.afterVerify(!hashError && user && !user.is_anonymous ? user.email ?? null : null);
  }

  private afterVerify(email: string | null): void {
    if (!email) {
      this.step.set('invalid');
      return;
    }
    this.accountEmail.set(email);
    this.step.set('reset');
    // Quita el token de la barra de direcciones.
    history.replaceState(null, '', '/restablecer');
  }

  async requestLink(): Promise<void> {
    if (!this.emailOk() || this.busy()) return;
    this.busy.set(true);
    const { error } = await this._supabase.auth.resetPasswordForEmail(this.emailValue().trim().toLowerCase(), {
      redirectTo: `${window.location.origin}/restablecer`,
    });
    this.busy.set(false);
    // Mismo mensaje exista o no la cuenta (no revela qué correos están registrados).
    if (error && /rate|limit|seconds/i.test(error.message)) {
      this._toast.error('Espera un momento', 'Ya pediste un enlace hace poco. Inténtalo de nuevo en un minuto.');
      return;
    }
    if (error) {
      // El servidor no pudo mandar el correo (SMTP sin configurar o caído).
      console.warn('[recuperar]', error.message);
      this._toast.error('No se pudo enviar el correo', 'Inténtalo más tarde o pídele al dueño un enlace desde Equipo.');
      return;
    }
    this.step.set('sent');
  }

  async savePassword(): Promise<void> {
    if (!this.canSave() || this.busy()) return;
    this.busy.set(true);
    const { error } = await this._supabase.auth.updateUser({ password: this.password() });
    this.busy.set(false);
    if (error) {
      const msg = /different from the old/i.test(error.message)
        ? 'La nueva contraseña debe ser distinta de la anterior.'
        : /weak|least/i.test(error.message)
          ? 'La contraseña es muy débil: usa al menos 8 caracteres.'
          : error.message;
      this._toast.error('No se pudo guardar', msg);
      return;
    }
    // Cierra la sesión de recuperación: se entra de nuevo con la clave nueva.
    await this._supabase.auth.signOut({ scope: 'local' });
    localStorage.removeItem('gocam360_token');
    this.step.set('done');
    this._toast.success('Contraseña actualizada', 'Inicia sesión con tu nueva contraseña.');
  }
}
