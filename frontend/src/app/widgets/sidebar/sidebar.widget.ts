import { AvatarComponent } from '../../shared/ui/avatar/avatar.component';
import { Component, ElementRef, afterEveryRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { BrandingService } from '../../core/services/branding.service';
import { BrandMarkComponent } from '../../shared/ui/brand-mark/brand-mark.component';
import { AuthService } from '../../entities/session/auth.service';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { navFor } from '../../shared/navigation';

@Component({
  selector: 'app-sidebar',
  host: {
    class: 'hidden md:block shrink-0 relative z-20 h-screen select-none',
    '(document:click)': 'showUserMenu.set(false)',
  },
  imports: [AvatarComponent, RouterLink, RouterLinkActive, IconComponent, BrandMarkComponent],
  templateUrl: './sidebar.widget.html',
  styleUrl: './sidebar.widget.css',
})
export class SidebarWidget {
  protected readonly brand = inject(BrandingService).brand;
  private readonly _authService = inject(AuthService);
  private readonly _router = inject(Router);

  readonly isCollapsed = input(false);
  readonly toggleCollapse = output<void>();

  protected readonly user = this._authService.currentUser;
  protected readonly showUserMenu = signal(false);
  protected readonly navGroups = computed(() =>
    navFor(this._authService.userRole(), ['Evento en curso', 'Negocio', 'Sistema'])
  );

  private readonly _nav = viewChild<ElementRef<HTMLElement>>('nav');
  /** Posición del indicador del ítem activo, medida del DOM después de cada render. */
  protected readonly indicator = signal({ top: 0, height: 36, visible: false, ready: false });

  constructor() {
    afterEveryRender({
      read: () => {
        const nav = this._nav()?.nativeElement;
        const active = nav?.querySelector<HTMLElement>('.nav-link.is-active');
        const cur = this.indicator();
        const next = active
          ? { top: active.offsetTop, height: active.offsetHeight, visible: true, ready: cur.visible }
          : { ...cur, visible: false };
        if (next.top !== cur.top || next.height !== cur.height || next.visible !== cur.visible || next.ready !== cur.ready) {
          this.indicator.set(next);
        }
      },
    });
  }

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
