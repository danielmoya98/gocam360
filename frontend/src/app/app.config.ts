import { ApplicationConfig, ErrorHandler, LOCALE_ID, provideBrowserGlobalErrorListeners } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeEs from '@angular/common/locales/es';
import { provideRouter, withViewTransitions } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';

import { routes } from './app.routes';
import { authInterceptor } from './core/interceptors/auth.interceptor';
import { GlobalErrorHandler } from './core/services/global-error-handler.service';

// Fechas y números del panel en español (DatePipe, DecimalPipe…).
registerLocaleData(localeEs);

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: LOCALE_ID, useValue: 'es' },
    { provide: ErrorHandler, useClass: GlobalErrorHandler },
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withViewTransitions({
        skipInitialTransition: true,
        // El nombre de transición de <main> solo vive mientras dura el cambio de página:
        // un elemento con view-transition-name encierra a sus hijos `fixed` (drawers y
        // modales quedaban recortados dentro del área de contenido).
        onViewTransitionCreated: ({ transition }) => {
          const root = document.documentElement;
          root.classList.add('vt-route');
          transition.finished.finally(() => root.classList.remove('vt-route'));
        },
      })
    ),
    provideHttpClient(
      withInterceptors([authInterceptor])
    )
  ]
};
