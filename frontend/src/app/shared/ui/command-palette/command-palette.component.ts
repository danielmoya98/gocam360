import { Component, ElementRef, computed, effect, inject, model, signal, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { BrandingService } from '../../../core/services/branding.service';
import { TourService } from '../../../core/services/tour.service';
import { AuthService } from '../../../entities/session/auth.service';
import { EventsService } from '../../../pages/events/services/events.service';
import { NAV_ENTRIES } from '../../navigation';
import { ThemePreference, ThemeService } from '../../services/theme.service';
import { IconComponent, IconName } from '../icon/icon.component';
import { ApertureComponent } from '../aperture/aperture.component';

interface Command {
  id: string;
  group: 'Recientes' | 'Ir a' | 'Eventos' | 'Acciones';
  label: string;
  hint?: string;
  icon: IconName;
  keywords?: string;
  shortcut?: string;
  run: () => void;
}

const RECENT_KEY = 'gocam360_palette_recent';
const GROUP_ORDER: Command['group'][] = ['Recientes', 'Ir a', 'Eventos', 'Acciones'];

const normalize = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Paleta de comandos (Ctrl/⌘ + K): navegación, eventos, temas y acciones,
 * con teclado completo (↑ ↓ Enter Esc), recientes y atajos "g + tecla".
 */
@Component({
  selector: 'app-command-palette',
  imports: [IconComponent, ApertureComponent],
  host: {
    class: 'block',
    '(document:keydown)': 'onGlobalKey($event)',
  },
  templateUrl: './command-palette.component.html',
  styleUrl: './command-palette.component.css',
})
export class CommandPaletteComponent {
  protected readonly brand = inject(BrandingService).brand;
  private readonly _router = inject(Router);
  private readonly _auth = inject(AuthService);
  private readonly _events = inject(EventsService);
  private readonly _theme = inject(ThemeService);
  private readonly _tour = inject(TourService);

  readonly isOpen = model(false);

  protected readonly query = signal('');
  protected readonly active = signal(0);
  protected readonly loadingEvents = signal(false);
  private readonly _recent = signal<string[]>(this.readRecent());
  private _gPressedAt = 0;

  private readonly input = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');

  private readonly allCommands = computed<Command[]>(() => {
    const isSuper = this._auth.userRole() === 'SUPERADMIN';
    const nav: Command[] = NAV_ENTRIES.filter((e) => !e.superOnly || isSuper).map((e) => ({
      id: 'nav:' + e.route,
      group: 'Ir a',
      label: e.label,
      icon: e.icon,
      keywords: e.keywords,
      shortcut: e.key ? 'G ' + e.key.toUpperCase() : undefined,
      run: () => this._router.navigate([e.route]),
    }));

    const events: Command[] = (this._events.events() ?? [])
      .filter((ev) => ev.status !== 'EXPIRED')
      .slice(0, 30)
      .flatMap((ev) => [
        {
          id: 'wall:' + ev.id,
          group: 'Eventos' as const,
          label: `Proyectar muro · ${ev.name}`,
          hint: ev.accessCode,
          icon: 'monitor' as IconName,
          keywords: `muro live wall pantalla ${ev.accessCode}`,
          run: () => window.open(`/live-wall/${ev.qrToken || ev.id}`, '_blank'),
        },
        {
          id: 'gallery:' + ev.id,
          group: 'Eventos' as const,
          label: `Abrir galería · ${ev.name}`,
          hint: ev.accessCode,
          icon: 'image' as IconName,
          keywords: `galeria fotos album ${ev.accessCode}`,
          run: () => window.open(`/gallery/${ev.galleryToken}`, '_blank'),
        },
      ]);

    const themeCmd = (id: ThemePreference, label: string, icon: IconName): Command => ({
      id: 'theme:' + id,
      group: 'Acciones',
      label: `Tema: ${label}`,
      icon,
      keywords: 'tema color apariencia modo',
      run: () => this._theme.setTheme(id),
    });

    const actions: Command[] = [
      themeCmd('light', 'Claro', 'sun'),
      themeCmd('darkroom', 'Revelado', 'aperture'),
      {
        id: 'event-mode',
        group: 'Acciones',
        label: 'Activar o desactivar modo noche de evento',
        icon: 'zap',
        keywords: 'evento noche contraste grande salon operador',
        run: () => this._theme.toggleEventMode(),
      },
      {
        id: 'tour',
        group: 'Acciones',
        label: 'Iniciar recorrido guiado',
        icon: 'sparkles',
        keywords: 'tour ayuda tutorial',
        run: () => this._tour.startTour(undefined, true),
      },
      {
        id: 'logout',
        group: 'Acciones',
        label: 'Cerrar sesión',
        icon: 'logout',
        keywords: 'salir logout',
        run: () => this._auth.logout().subscribe({ complete: () => this._router.navigate(['/login']) }),
      },
    ];

    return [...nav, ...events, ...actions];
  });

  /** Resultados en orden de pantalla, agrupados. */
  protected readonly results = computed<Command[]>(() => {
    const all = this.allCommands();
    const words = normalize(this.query()).split(/\s+/).filter(Boolean);

    if (!words.length) {
      const byId = new Map(all.map((c) => [c.id, c]));
      const recent = this._recent()
        .map((id) => byId.get(id))
        .filter((c): c is Command => !!c)
        .map((c) => ({ ...c, group: 'Recientes' as const }));
      const recentIds = new Set(recent.map((c) => c.id));
      return [
        ...recent,
        ...all.filter((c) => c.group === 'Ir a' && !recentIds.has(c.id)),
        ...all.filter((c) => c.group === 'Acciones' && !recentIds.has(c.id)),
      ];
    }

    const matches = all.filter((c) => {
      const hay = normalize(`${c.label} ${c.keywords ?? ''} ${c.hint ?? ''}`);
      return words.every((w) => hay.includes(w));
    });
    return GROUP_ORDER.flatMap((g) => matches.filter((c) => c.group === g));
  });

  protected readonly groups = computed(() => {
    const res = this.results();
    return GROUP_ORDER.map((name) => ({
      name,
      items: res.map((cmd, index) => ({ cmd, index })).filter((x) => x.cmd.group === name),
    })).filter((g) => g.items.length);
  });

  protected readonly activeId = computed(() => {
    const cmd = this.results()[this.active()];
    return cmd ? 'cmd-' + this.domId(cmd.id) : null;
  });

  constructor() {
    // Al abrir: limpiar, enfocar y cargar eventos (una vez, en caché del servicio).
    effect(() => {
      if (!this.isOpen()) return;
      untracked(() => {
        this.query.set('');
        this.active.set(0);
        if (!this._events.events()) {
          this.loadingEvents.set(true);
          this._events.findAll().subscribe({
            complete: () => this.loadingEvents.set(false),
            error: () => this.loadingEvents.set(false),
          });
        }
      });
      queueMicrotask(() => this.input()?.nativeElement.focus());
    });

    // Mantener la opción activa dentro de la lista visible.
    effect(() => {
      const id = this.activeId();
      if (!id) return;
      queueMicrotask(() =>
        this.list()?.nativeElement.querySelector('#' + id)?.scrollIntoView({ block: 'nearest' })
      );
    });
  }

  protected domId(id: string): string {
    return id.replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  protected onQuery(value: string): void {
    this.query.set(value);
    this.active.set(0);
  }

  protected onKey(event: KeyboardEvent): void {
    const count = this.results().length;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.active.update((i) => (count ? (i + 1) % count : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.active.update((i) => (count ? (i - 1 + count) % count : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const cmd = this.results()[this.active()];
      if (cmd) this.execute(cmd);
    }
  }

  protected execute(cmd: Command): void {
    this.remember(cmd.id);
    this.close();
    cmd.run();
  }

  protected onGlobalKey(event: KeyboardEvent): void {
    // El autocompletado del navegador dispara keydown sin `key`.
    if (typeof event.key !== 'string') return;
    const key = event.key.toLowerCase();

    if ((event.ctrlKey || event.metaKey) && key === 'k') {
      event.preventDefault();
      this.isOpen.update((v) => !v);
      return;
    }
    if (this.isOpen()) {
      if (key === 'escape') this.close();
      return;
    }

    // Atajos "g + tecla" fuera de campos de texto.
    const target = event.target as HTMLElement | null;
    if (event.ctrlKey || event.metaKey || event.altKey || target?.closest('input, textarea, select, [contenteditable]')) return;
    if (key === 'g') {
      this._gPressedAt = Date.now();
      return;
    }
    if (Date.now() - this._gPressedAt < 900) {
      this._gPressedAt = 0;
      const isSuper = this._auth.userRole() === 'SUPERADMIN';
      const entry = NAV_ENTRIES.find((e) => e.key === key && (!e.superOnly || isSuper));
      if (entry) {
        event.preventDefault();
        this._router.navigate([entry.route]);
      }
    }
  }

  close(): void {
    this.isOpen.set(false);
  }

  private remember(id: string): void {
    if (id.startsWith('theme:') || id === 'logout') return;
    const next = [id, ...this._recent().filter((r) => r !== id)].slice(0, 4);
    this._recent.set(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* sin almacenamiento */
    }
  }

  private readRecent(): string[] {
    try {
      const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
      return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string').slice(0, 4) : [];
    } catch {
      return [];
    }
  }
}
