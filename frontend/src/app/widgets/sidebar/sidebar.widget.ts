import { Component, computed, inject, input, output, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { BrandingService } from '../../core/services/branding.service';
import { BrandMarkComponent } from '../../shared/ui/brand-mark/brand-mark.component';
import { AuthService } from '../../entities/session/auth.service';
import { THEME_OPTIONS, ThemePreference, ThemeService } from '../../shared/services/theme.service';
import { IconComponent, IconName } from '../../shared/ui/icon/icon.component';
import { navFor } from '../../shared/navigation';

@Component({
  selector: 'app-sidebar',
  host: {
    class: 'hidden md:block shrink-0 relative z-20 h-screen select-none',
    '(document:click)': 'showUserMenu.set(false)',
  },
  imports: [RouterLink, RouterLinkActive, IconComponent, BrandMarkComponent],
  templateUrl: './sidebar.widget.html',
  styleUrl: './sidebar.widget.css',
})
export class SidebarWidget {
  protected readonly brand = inject(BrandingService).brand;
  private readonly _authService = inject(AuthService);
  private readonly _router = inject(Router);
  protected readonly themeService = inject(ThemeService);

  readonly isCollapsed = input(false);
  readonly toggleCollapse = output<void>();

  protected readonly user = this._authService.currentUser;
  protected readonly showUserMenu = signal(false);
  protected readonly navGroups = computed(() =>
    navFor(this._authService.userRole(), ['Evento en curso', 'Negocio', 'Sistema'])
  );

  protected readonly themes: { id: ThemePreference; icon: IconName; label: string }[] = THEME_OPTIONS.map((t) => ({
    id: t.id,
    label: t.label,
    icon: ({ light: 'sun', dark: 'moon', darkroom: 'aperture', system: 'monitor' } as const)[t.id],
  }));

  protected tourId(route: string): string {
    return 'tour-nav-' + (route === '/dashboard' ? 'dashboard' : route.replace('/dashboard/', ''));
  }

  toggleUserMenu(event: Event): void {
    event.stopPropagation();
    this.showUserMenu.update((v) => !v);
  }

  navigateTo(path: string): void {
    this.showUserMenu.set(false);
    this._router.navigate([path]);
  }

  logout(): void {
    this._authService.logout().subscribe({
      next: () => this._router.navigate(['/login']),
      error: () => this._router.navigate(['/login']),
    });
  }
}
