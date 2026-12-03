import { Component, EventEmitter, Input, Output, inject, signal, computed, OnInit } from '@angular/core';
import { Router, NavigationEnd, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { filter } from 'rxjs/operators';
import { ThemeService } from '../../shared/services/theme.service';
import { NotificationsService, NotificationItemDto } from '../../shared/services/notifications.service';
import { AuthService } from '../../entities/session/auth.service';
import { TourService } from '../../core/services/tour.service';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { EmptyStateComponent } from '../../shared/ui/empty-state/empty-state.component';
import { NAV_ENTRIES } from '../../shared/navigation';

export interface BreadcrumbSegment {
  label: string;
  path: string;
}

@Component({
  selector: 'app-topbar',
  host: {
    class: 'block w-full shrink-0 relative z-10',
    '(document:click)': 'showNotifications.set(false)',
  },
  imports: [RouterLink, IconComponent, DatePipe, EmptyStateComponent],
  templateUrl: './topbar.widget.html',
  styleUrl: './topbar.widget.css',
})
export class TopbarWidget implements OnInit {
  private readonly _router = inject(Router);
  private readonly _notificationsService = inject(NotificationsService);
  private readonly _authService = inject(AuthService);
  private readonly _tourService = inject(TourService);

  protected readonly themeService = inject(ThemeService);

  @Input() isSidebarCollapsed = false;
  @Output() toggleSidebar = new EventEmitter<void>();
  @Output() toggleMobileDrawer = new EventEmitter<void>();
  @Output() openCommandPalette = new EventEmitter<void>();

  protected readonly showNotifications = signal(false);
  protected readonly breadcrumbs = signal<BreadcrumbSegment[]>([]);

  protected readonly notifications = this._notificationsService.notifications;
  protected readonly userRole = this._authService.userRole;

  protected readonly unreadCount = computed(
    () => this.notifications().filter((n) => !n.read).length
  );

  constructor() {
    this.updateBreadcrumbs(this._router.url);

    this._router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        this.updateBreadcrumbs(event.urlAfterRedirects || event.url);
      });
  }

  ngOnInit(): void {
    this._notificationsService.loadMyNotifications().subscribe();
  }

  private updateBreadcrumbs(url: string): void {
    const path = url.split(/[?#]/)[0];
    const match = NAV_ENTRIES.filter((e) => e.route !== '/dashboard' && path.startsWith(e.route))[0];
    this.breadcrumbs.set(
      match
        ? [{ label: 'Inicio', path: '/dashboard' }, { label: match.label, path: match.route }]
        : [{ label: 'Inicio', path: '/dashboard' }]
    );
  }

  toggleNotifications(event: Event): void {
    event.stopPropagation();
    this.showNotifications.update((v) => !v);
  }

  markAllAsRead(): void {
    this._notificationsService.markAllAsRead().subscribe();
  }

  onNotificationClick(item: NotificationItemDto): void {
    if (!item.read) {
      this._notificationsService.markAsRead(item.id).subscribe();
    }
    if (item.linkUrl) {
      this.showNotifications.set(false);
      this._router.navigate([item.linkUrl]);
    }
  }

  startGuidedTour(): void {
    this._tourService.startTour(undefined, true);
  }
}
