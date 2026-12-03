import { Injectable, computed, effect, signal } from '@angular/core';

/** Modo de color efectivo (lo que leen los íconos sol/luna). */
export type Theme = 'light' | 'dark';

/** Lo que elige la persona. "Revelado" es oscuro con luz de seguridad roja. */
export type ThemePreference = 'light' | 'dark' | 'darkroom' | 'system';

export interface ThemeOption {
  id: ThemePreference;
  label: string;
  hint: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  { id: 'light', label: 'Claro', hint: 'Papel blanco, ideal de día' },
  { id: 'dark', label: 'Oscuro', hint: 'Para salones con poca luz' },
  { id: 'darkroom', label: 'Revelado', hint: 'Cuarto oscuro con luz roja' },
  { id: 'system', label: 'Sistema', hint: 'Sigue la configuración del equipo' },
];

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly STORAGE_KEY = 'gocam360_theme';
  private readonly _systemDark = signal(this.querySystemDark());

  readonly preference = signal<ThemePreference>(this.readPreference());

  /** Modo efectivo: claro u oscuro (Revelado cuenta como oscuro). */
  readonly theme = computed<Theme>(() => {
    const p = this.preference();
    if (p === 'system') return this._systemDark() ? 'dark' : 'light';
    return p === 'light' ? 'light' : 'dark';
  });

  constructor() {
    if (typeof window !== 'undefined' && window.matchMedia) {
      window
        .matchMedia('(prefers-color-scheme: dark)')
        .addEventListener('change', (e) => this._systemDark.set(e.matches));
    }

    effect(() => {
      const root = document.documentElement;
      root.classList.toggle('dark', this.theme() === 'dark');
      root.classList.toggle('theme-darkroom', this.preference() === 'darkroom');
      root.style.colorScheme = this.theme();
      try {
        localStorage.setItem(this.STORAGE_KEY, this.preference());
      } catch {
        /* almacenamiento no disponible */
      }
    });
  }

  /** Alterna claro ↔ oscuro (botón sol/luna). */
  toggleTheme(): void {
    this.setTheme(this.theme() === 'light' ? 'dark' : 'light');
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
      if (saved === 'light' || saved === 'dark' || saved === 'darkroom' || saved === 'system') return saved;
    } catch {
      /* sin acceso */
    }
    return 'system';
  }

  private querySystemDark(): boolean {
    return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  }
}
