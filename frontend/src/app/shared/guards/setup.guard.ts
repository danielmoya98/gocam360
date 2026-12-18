import { CanActivateFn, Router } from '@angular/router';
import { inject } from '@angular/core';
import { map, catchError, of } from 'rxjs';
import { AuthService } from '../../entities/session/auth.service';

/**
 * Guard de la ruta raíz (la landing):
 * - Si la base aún no tiene SuperAdmin: lleva a /splash, que guía a /setup.
 * - Si ya está instalado: muestra la landing (desde ahí se entra al login o al panel).
 * Ante un error de red se muestra la landing igual.
 */
export const rootEntryGuard: CanActivateFn = () => {
  const authService = inject(AuthService);
  const router = inject(Router);

  if (authService.isAuthenticated()) return true;

  return authService.checkSetupStatus().pipe(
    map((res) => (res.isInstalled ? true : router.createUrlTree(['/splash']))),
    catchError(() => of(true))
  );
};

/**
 * Guard de protección de la ruta /setup:
 * Impide que un usuario acceda a /setup si el sistema ya fue instalado.
 */
export const setupGuard: CanActivateFn = () => {
  const authService = inject(AuthService);
  const router = inject(Router);

  return authService.checkSetupStatus().pipe(
    map((res) => {
      if (res.isInstalled) {
        router.navigate(['/login']);
        return false;
      }
      return true;
    }),
    catchError(() => {
      return of(true);
    })
  );
};
