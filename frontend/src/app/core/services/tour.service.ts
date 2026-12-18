import { Injectable, inject } from '@angular/core';
import { driver, DriveStep } from 'driver.js';
import { Router } from '@angular/router';
import { AuthService } from '../../entities/session/auth.service';
import { UserRole } from '../../shared/models/user.model';
import { BrandingService } from './branding.service';

@Injectable({
  providedIn: 'root',
})
export class TourService {
  private readonly _auth = inject(AuthService);
  private readonly _router = inject(Router);
  private readonly _branding = inject(BrandingService);

  startTour(role?: UserRole, force = true): void {
    const activeRole = role || this._auth.userRole();
    const isSuperAdmin = activeRole === 'SUPERADMIN';

    // Si ya completó el tour y no es forzado, no lanzar automáticamente
    if (!force && localStorage.getItem(`gocam360_tour_completed_${activeRole}`) === 'true') {
      return;
    }

    const steps: DriveStep[] = isSuperAdmin
      ? [
          {
            element: '#tour-brand-header',
            popover: {
              title: `Bienvenido a ${this._branding.brand().name}`,
              description:
                'Desde aquí manejas tus eventos, las fotos, las impresiones y el muro en vivo. Te mostramos lo principal.',
              side: 'bottom',
              align: 'start',
            },
          },
          {
            element: '#tour-nav-dashboard',
            popover: {
              title: 'Resumen',
              description:
                'Cómo van tus eventos: fotos, impresiones, espacio usado y actividad de la semana.',
              side: 'right',
              align: 'start',
            },
          },
          {
            element: '#tour-nav-events',
            popover: {
              title: 'Eventos',
              description:
                'Crea el evento, asígnalo a un operador, sube sus marcos y define cuántas fotos e impresiones tiene cada invitado.',
              side: 'right',
              align: 'start',
            },
          },
          {
            element: '#tour-nav-prints',
            popover: {
              title: 'Impresiones',
              description:
                'La cola de fotos 10x15. Suena cuando llega un pedido y puedes avisar al invitado por WhatsApp cuando su foto está lista.',
              side: 'right',
              align: 'start',
            },
          },
          {
            element: '#tour-nav-users',
            popover: {
              title: 'Equipo',
              description:
                'Crea las cuentas de tus operadores. Cada uno ve solo los eventos que le asignas.',
              side: 'right',
              align: 'start',
            },
          },
          {
            element: '#tour-nav-crm',
            popover: {
              title: 'Clientes potenciales',
              description:
                'Los invitados que pidieron una cotización. Escríbeles por WhatsApp o descarga la lista.',
              side: 'right',
              align: 'start',
            },
          },
          {
            element: '#tour-nav-audit',
            popover: {
              title: 'Auditoría',
              description:
                'Quién hizo qué y cuándo: cuentas, eventos, marcos y configuración.',
              side: 'right',
              align: 'start',
            },
          },
          {
            element: '#tour-nav-settings',
            popover: {
              title: 'Configuración',
              description:
                'Tu marca, los valores de los eventos nuevos, los mensajes de WhatsApp y la limpieza de galerías vencidas.',
              side: 'right',
              align: 'start',
            },
          },
          {
            element: '#tour-user-footer',
            popover: {
              title: 'Tu cuenta',
              description:
                'Cambia tu foto y tu contraseña, o cierra sesión.',
              side: 'top',
              align: 'start',
            },
          },
        ]
      : [
          {
            element: '#tour-brand-header',
            popover: {
              title: 'Tu panel',
              description:
                'Desde aquí manejas las fotos y las impresiones durante el evento.',
              side: 'bottom',
              align: 'start',
            },
          },
          {
            element: '#tour-nav-dashboard',
            popover: {
              title: 'Inicio',
              description:
                'Las fotos y los pedidos de impresión de tus eventos.',
              side: 'right',
              align: 'start',
            },
          },
          {
            element: '#tour-nav-events',
            popover: {
              title: 'Tus eventos',
              description:
                'Muestra el QR de las mesas, abre el muro en vivo y comparte el álbum con el anfitrión.',
              side: 'right',
              align: 'start',
            },
          },
          {
            element: '#tour-nav-prints',
            popover: {
              title: 'Impresiones',
              description:
                'Los pedidos de los invitados. Suena cuando llega uno nuevo y avisas por WhatsApp cuando la foto está lista.',
              side: 'right',
              align: 'start',
            },
          },
          {
            element: '#tour-user-footer',
            popover: {
              title: 'Tu cuenta',
              description:
                'Cambia tus datos y tu contraseña, o cierra sesión.',
              side: 'top',
              align: 'start',
            },
          },
        ];

    const driverObj = driver({
      showProgress: true,
      animate: !matchMedia('(prefers-reduced-motion: reduce)').matches,
      allowClose: true,
      popoverClass: 'driverjs-theme',
      overlayColor: '#07060F',
      overlayOpacity: 0.72,
      stagePadding: 6,
      stageRadius: 12,
      nextBtnText: 'Siguiente →',
      prevBtnText: '← Anterior',
      doneBtnText: 'Empezar',
      progressText: 'Paso {{current}} de {{total}}',
      steps,
      onDestroyStarted: () => {
        localStorage.setItem(`gocam360_tour_completed_${activeRole}`, 'true');
        driverObj.destroy();
      },
    });

    driverObj.drive();
  }
}
