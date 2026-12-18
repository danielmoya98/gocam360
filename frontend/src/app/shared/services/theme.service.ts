import { Injectable, computed, effect, signal } from '@angular/core';

/** Modo de color efectivo (lo que leen los íconos sol/luna). */
export type Theme = 'light' | 'dark';

/** Lo que elige la persona en el panel: Claro o Revelado (oscuro con luz de seguridad roja). */
export type ThemePreference = 'light' | 'darkroom';

export interface ThemeOption {
  id: ThemePreference;
  label: string;
  hint: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  { id: 'light', label: 'Claro', hint: 'Papel blanco, ideal de día' },
  { id: 'darkroom', label: 'Revelado', hint: 'Cuarto oscuro con luz roja, para el salón' },
];

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly STORAGE_KEY = 'gocam360_theme';
  private readonly EVENT_MODE_KEY = 'gocam360_event_mode';

  readonly preference = signal<ThemePreference>(this.readPreference());

  /**
   * Modo "noche de evento": fuerza Revelado, sube el contraste y agranda botones, campos y filas
   * para operar en el salón con poca luz y con prisa. Independiente del tema elegido.
   */
  readonly eventMode = signal<boolean>(this.readEventMode());

  /** Modo efectivo: claro u oscuro (Revelado cuenta como oscuro). */
  readonly theme = computed<Theme>(() => {
    if (this.eventMode()) return 'dark';
    return this.preference() === 'light' ? 'light' : 'dark';
  });

  constructor() {
    effect(() => {
      const root = document.documentElement;
      root.classList.toggle('dark', this.theme() === 'dark');
      // El panel no tiene oscuro "liso": todo lo oscuro es Revelado (también el Modo evento).
      root.classList.toggle('theme-darkroom', this.theme() === 'dark');
      root.classList.toggle('event-mode', this.eventMode());
      root.style.colorScheme = this.theme();
      try {
        localStorage.setItem(this.STORAGE_KEY, this.preference());
        localStorage.setItem(this.EVENT_MODE_KEY, this.eventMode() ? '1' : '0');
      } catch {
        /* almacenamiento no disponible */
      }
    });
  }

  toggleEventMode(): void {
    this.eventMode.update((v) => !v);
  }

  /** Alterna Claro ↔ Revelado (botón sol/luna). */
  toggleTheme(): void {
    if (this.eventMode()) this.eventMode.set(false);
    this.setTheme(this.theme() === 'light' ? 'darkroom' : 'light');
  }

  /** Cambia de tema con un barrido animado (View Transitions) si el navegador lo permite. */
  setTheme(pref: ThemePreference): void {
    if (pref === this.preference()) return;
    const apply = () => this.preference.set(pref);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };

    if (!doc.startViewTransition || reduced) {
      apply();
      return;
    }
    document.documentElement.classList.add('theme-transition-active');
    doc.startViewTransition(apply).finished.finally(() =>
      document.documentElement.classList.remove('theme-transition-active')
    );
  }

  private readPreference(): ThemePreference {
    try {
      const saved = localStorage.getItem(this.STORAGE_KEY);
      // Temas que ya no existen: "Oscuro" pasa a Revelado; "Sistema" sigue al equipo una sola vez.
      if (saved === 'light') return 'light';
      if (saved === 'darkroom' || saved === 'dark') return 'darkroom';
    } catch {
      /* sin acceso */
    }
    return this.querySystemDark() ? 'darkroom' : 'light';
  }

  private readEventMode(): boolean {
    try {
      return localStorage.getItem(this.EVENT_MODE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private querySystemDark(): boolean {
    return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  }
}
