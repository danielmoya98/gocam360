import { Routes } from '@angular/router';
import { authGuard, roleGuard } from './shared/guards/auth.guard';
import { setupGuard, rootEntryGuard } from './shared/guards/setup.guard';

export const routes: Routes = [
  {
    // Primera vista: la landing. Si el sistema aún no tiene dueño, el guard lleva a /splash → /setup.
    path: '',
    pathMatch: 'full',
    canActivate: [rootEntryGuard],
    // Sin título fijo: la pestaña muestra el nombre de la marca (BrandingService).
    loadComponent: () => import('./pages/landing/landing.page').then((m) => m.LandingPage),
  },
  {
    path: 'splash',
    loadComponent: () => import('./pages/splash-loader/splash-loader.component').then((m) => m.SplashLoaderComponent),
  },
  {
    path: 'setup',
    canActivate: [setupGuard],
    loadComponent: () => import('./pages/setup/setup.page').then((m) => m.SetupPage),
  },
  { path: 'producto', redirectTo: '', pathMatch: 'full' },
  {
    path: 'privacidad',
    title: 'Política de privacidad',
    data: { doc: 'privacidad' },
    loadComponent: () => import('./pages/legal/legal.page').then((m) => m.LegalPage),
  },
  {
    path: 'terminos',
    title: 'Términos de uso',
    data: { doc: 'terminos' },
    loadComponent: () => import('./pages/legal/legal.page').then((m) => m.LegalPage),
  },
  {
    path: 'login',
    loadComponent: () => import('./pages/login/login.page').then((m) => m.LoginPage),
  },
  {
    path: 'recuperar',
    title: 'Recuperar contraseña',
    data: { mode: 'request' },
    loadComponent: () => import('./pages/password-recovery/password-recovery.page').then((m) => m.PasswordRecoveryPage),
  },
  {
    path: 'restablecer',
    title: 'Nueva contraseña',
    data: { mode: 'reset' },
    loadComponent: () => import('./pages/password-recovery/password-recovery.page').then((m) => m.PasswordRecoveryPage),
  },
  {
    path: 'guest/event-join',
    loadComponent: () => import('./pages/guest/guest-event-join.page').then((m) => m.GuestEventJoinPage),
  },
  {
    // Consola del operador: una pantalla para atender el evento, sin el panel
    path: 'consola',
    title: 'Consola del evento',
    canActivate: [authGuard, roleGuard(['SUPERADMIN', 'ADMIN'])],
    loadComponent: () => import('./pages/console/console.page').then((m) => m.ConsolePage),
  },
  {
    path: 'dashboard',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/dashboard/dashboard.page').then((m) => m.DashboardPage),
    children: [
      {
        path: 'users',
        canActivate: [roleGuard(['SUPERADMIN'])],
        loadComponent: () => import('./pages/users/users.page').then((m) => m.UsersPage),
      },
      {
        path: 'events',
        canActivate: [roleGuard(['SUPERADMIN', 'ADMIN'])],
        loadComponent: () => import('./pages/events/events.page').then((m) => m.EventsPage),
      },
      {
        path: 'events/:id',
        canActivate: [roleGuard(['SUPERADMIN', 'ADMIN'])],
        loadComponent: () => import('./pages/events/event-detail/event-detail.page').then((m) => m.EventDetailPage),
      },
      {
        path: 'prints',
        canActivate: [roleGuard(['SUPERADMIN', 'ADMIN'])],
        loadComponent: () => import('./pages/prints/prints.page').then((m) => m.PrintsPage),
      },
      {
        path: 'moderation',
        canActivate: [roleGuard(['SUPERADMIN', 'ADMIN'])],
        loadComponent: () => import('./pages/moderation/moderation.page').then((m) => m.ModerationPage),
      },
      {
        path: 'profile',
        loadComponent: () => import('./pages/profile/profile.page').then((m) => m.ProfilePage),
      },
      {
        path: 'settings',
        canActivate: [roleGuard(['SUPERADMIN'])],
        loadComponent: () => import('./pages/settings/settings.page').then((m) => m.SettingsPage),
      },
      {
        path: 'audit-logs',
        canActivate: [roleGuard(['SUPERADMIN'])],
        loadComponent: () => import('./pages/audit-logs/audit-logs.page').then((m) => m.AuditLogsPage),
      },
      {
        path: 'crm-leads',
        canActivate: [roleGuard(['SUPERADMIN'])],
        loadComponent: () => import('./pages/crm-leads/crm-leads.page').then((m) => m.CrmLeadsPage),
      },
      {
        path: 'guia-marcos',
        canActivate: [roleGuard(['SUPERADMIN'])],
        loadComponent: () => import('./pages/frames-guide/frames-guide.page').then((m) => m.FramesGuidePage),
      },
      {
        path: 'help-support',
        loadComponent: () => import('./pages/help-support/help-support.page').then((m) => m.HelpSupportPage),
      },
    ],
  },
  {
    path: 'live-wall/:id',
    loadComponent: () => import('./pages/live-wall/live-wall.page').then((m) => m.LiveWallPage),
  },
  {
    path: 'gallery/:token',
    loadComponent: () => import('./pages/gallery/gallery.page').then((m) => m.GalleryPage),
  },
  {
    path: '**',
    redirectTo: '',
  },
];
