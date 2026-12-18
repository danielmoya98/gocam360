import { Component, DestroyRef, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BrandingService } from '../../core/services/branding.service';
import { ThemeService } from '../../shared/services/theme.service';
import { AuthService } from '../../entities/session/auth.service';
import { MotionService } from '../../shared/motion/motion.service';
import { PointerTiltDirective } from '../../shared/motion/pointer-tilt.directive';
import { RevealDirective } from '../../shared/motion/reveal.directive';
import { ScrollProgressDirective } from '../../shared/motion/scroll-progress.directive';
import { BrandMarkComponent } from '../../shared/ui/brand-mark/brand-mark.component';
import { IconComponent } from '../../shared/ui/icon/icon.component';

/** Foto de Unsplash recortada al tamaño pedido. */
const u = (id: string, w: number, h: number) =>
  `https://images.unsplash.com/${id}?w=${w}&h=${h}&fit=crop&auto=format&q=70`;

const NEON = [
  'photo-1533461502717-83546f485d24',
  'photo-1583120371797-60dfd58f573a',
  'photo-1570341395883-6a8e5a601d93',
  'photo-1583244532610-2a234e7c3eca',
  'photo-1613698808499-f772ccb4f527',
  'photo-1548366565-6bbab241282d',
  'photo-1591624739238-f2b789898aa7',
  'photo-1556402592-2cd4af071087',
  'photo-1694877164163-bd51561f794a',
  'photo-1782059498017-cadc35784ca0',
];
const PARTY = [
  'photo-1616189221668-386d14f76678',
  'photo-1773040835786-bc72d16c3e40',
  'photo-1699730164892-d7c433524ff3',
  'photo-1681641090195-5adb0c54eeb0',
  'photo-1574309122960-34273ebda15e',
  'photo-1787990670296-cd8e9b34d3d3',
  'photo-1763651959357-7382188b500f',
  'photo-1616189221633-c3e3acb720af',
  'photo-1699730185428-d11054059c7f',
  'photo-1621374798732-33cc0c4a6f1b',
];
const WEDDING = [
  'photo-1648154164366-d067faecdc51',
  'photo-1629219219925-ea8de62f2d68',
  'photo-1591980339459-9c60eddf146e',
  'photo-1482575832494-771f74bf6857',
  'photo-1541020230467-e33e4f96f7fc',
  'photo-1652492892191-487055a9b6bd',
  'photo-1651065698103-a23acb606d97',
  'photo-1679599441409-5f814f7392ab',
  'photo-1764593823614-7d9fd7148a35',
  'photo-1708569176813-746f00614012',
];

/** Intercala las listas para que cada columna o fila mezcle estilos. */
const MIX = NEON.flatMap((id, i) => [id, PARTY[i], WEDDING[i]]);
const pick = (start: number, n: number, step = 1) =>
  Array.from({ length: n }, (_, i) => MIX[(start + i * step) % MIX.length]);

/**
 * Página de venta del producto (ruta raíz `/`; /producto redirige aquí): oscura y cinematográfica,
 * con scroll suave (Lenis), parallax 3D ligado al scroll y al puntero,
 * y apariciones de entrada/salida. Usa la marca blanca para nombre y contacto.
 */
@Component({
  selector: 'app-landing-page',
  imports: [RouterLink, BrandMarkComponent, IconComponent, RevealDirective, ScrollProgressDirective, PointerTiltDirective],
  templateUrl: './landing.page.html',
  styleUrl: './landing.page.css',
  host: { class: 'block' },
})
export class LandingPage {
  private readonly _branding = inject(BrandingService);
  protected readonly motion = inject(MotionService);
  protected readonly brand = this._branding.brand;
  protected readonly instagramUrl = this._branding.instagramUrl;
  protected readonly year = new Date().getFullYear();

  private readonly _theme = inject(ThemeService);
  protected readonly isLoggedIn = inject(AuthService).isAuthenticated;
  /** La landing es negra por defecto; claro solo si la persona lo eligió (se guarda con el tema del panel). */
  protected readonly landingTheme = computed<'light' | 'dark'>(() => (this._theme.preference() === 'light' ? 'light' : 'dark'));
  protected toggleTheme(): void {
    this._theme.setTheme(this.landingTheme() === 'light' ? 'darkroom' : 'light');
  }

  /** Portada estilo plataforma de streaming: una foto grande que se funde con el fondo y cuatro franjas verticales. */
  protected readonly heroBackdrop = u(WEDDING[0], 1600, 1100);
  protected readonly heroStrips = [
    { src: u(NEON[4], 520, 1100), glow: '#ff4fd8', label: 'XV años' },
    { src: u(WEDDING[8], 520, 1100), glow: '#ffb547', label: 'Bodas' },
    { src: u(NEON[6], 520, 1100), glow: '#2ee6ff', label: 'Fiestas' },
    { src: u(PARTY[4], 520, 1100), glow: '#7c8cff', label: 'Cumpleaños' },
  ];
  protected readonly heroKinds = ['Bodas', 'XV años', 'Cumpleaños', 'Empresas', 'Graduaciones'];

  /** Tres filas de marquesina en sentidos opuestos. */
  protected readonly marquee = [0, 1, 2].map((r) => {
    const imgs = pick(r * 9 + 2, 9, 1).map((id) => u(id, r === 1 ? 520 : 420, r === 1 ? 380 : 520));
    return { imgs: [...imgs, ...imgs], reverse: r === 1, wide: r === 1 };
  });

  /** Carrusel 3D que gira detrás del celular en "Cómo funciona". */
  protected readonly carousel = pick(4, 10, 3).map((id) => u(id, 300, 420));

  protected readonly steps = [
    { title: 'Escanean el QR de la mesa', text: 'Sin descargar nada. Escriben su nombre y su WhatsApp y ya están dentro del evento.' },
    { title: 'Se toman la foto con el marco', text: 'El marco del evento se elige solo, según la foto sea vertical u horizontal.' },
    { title: 'Aparece en la pantalla del salón', text: 'El muro se actualiza en segundos. Si activas la moderación, solo entra lo que apruebas.' },
    { title: 'Sale impresa al momento', text: 'Con el nombre del evento en la foto y, si quieres, un fondo especial detrás de los invitados.' },
    { title: 'Les llega un WhatsApp', text: 'Cuando la copia está lista, el invitado recibe un mensaje para pasar a retirarla.' },
  ];
  protected readonly activeStep = signal(0);
  protected onStoryProgress(p: number): void {
    this.activeStep.set(Math.min(this.steps.length - 1, Math.floor(p * this.steps.length * 0.999)));
  }

  protected readonly screens = {
    join: u(NEON[3], 500, 1000),
    camera: u(WEDDING[5], 500, 900),
    wall: [PARTY[0], NEON[1], WEDDING[2], PARTY[4], NEON[6], WEDDING[7]].map((id) => u(id, 240, 300)),
    print: u(PARTY[5], 600, 420),
  };

  /** Muro en vivo: cada pocos segundos "llega" una foto nueva y empuja a las demás. */
  private readonly _wallIds = [PARTY[1], WEDDING[0], NEON[4], PARTY[6], WEDDING[3], NEON[8], PARTY[2], WEDDING[6]];
  private readonly _wallOffset = signal(0);
  /** Una sola URL por foto (sirve para la ficha grande y las chicas): se descarga una vez y queda en caché. */
  private readonly _wallSrc = (id: string) => u(id, 600, 600);
  private _wallIdAt(i: number, off: number): string {
    const n = this._wallIds.length;
    return this._wallIds[(((i - off) % n) + n) % n];
  }
  protected readonly wall = computed(() => {
    const off = this._wallOffset();
    return Array.from({ length: 5 }, (_, i) => {
      const id = this._wallIdAt(i, off);
      return { key: id + off, src: this._wallSrc(id), fresh: i === 0 && off > 0 };
    });
  });
  /** El muro rota solo mientras se ve en pantalla y la pestaña está visible. */
  private readonly _wallScene = viewChild<ElementRef<HTMLElement>>('wallScene');
  private _wallVisible = false;

  /** Precarga y decodifica la foto que entra antes de mostrarla (sin tirón al aparecer). */
  private async rotateWall(): Promise<void> {
    if (!this._wallVisible || document.visibilityState !== 'visible') return;
    const next = this._wallOffset() + 1;
    const img = new Image();
    img.src = this._wallSrc(this._wallIdAt(0, next));
    await img.decode().catch(() => undefined);
    this._wallOffset.set(next);
  }

  protected readonly img = {
    print: u(WEDDING[1], 900, 600),
    useCases: [
      { title: 'Bodas', text: 'La pareja se lleva el álbum completo y los invitados, su copia firmada con la fecha.', src: u(WEDDING[8], 900, 1200) },
      { title: 'XV y cumpleaños', text: 'Marcos con el nombre de la quinceañera y un muro que nadie deja de mirar.', src: u(NEON[0], 900, 1200) },
      { title: 'Empresas y marcas', text: 'Tu logo en cada foto y los datos de quienes quieren saber más.', src: u(PARTY[7], 900, 1200) },
      { title: 'Otros eventos', text: 'Graduaciones, aniversarios, baby showers, fiestas de fin de año: cualquier celebración con invitados.', src: u(PARTY[9], 900, 1200) },
    ],
  };

  protected readonly contactUrl = computed(() => {
    const wa = this._branding.supportWhatsappUrl();
    const text = `Hola ${this.brand().name}, quiero una demo del photo booth con impresión para mi evento.`;
    return wa ? `${wa}?text=${encodeURIComponent(text)}` : null;
  });

  /** La barra superior se vuelve sólida al bajar. */
  protected readonly scrolled = signal(false);

  constructor() {
    const destroyRef = inject(DestroyRef);
    this.motion.enableSmoothScroll(destroyRef);
    this.motion.onFrame(() => this.scrolled.set(window.scrollY > 40), destroyRef);
    if (!this.motion.reduced()) {
      const timer = setInterval(() => void this.rotateWall(), 3000);
      destroyRef.onDestroy(() => clearInterval(timer));
      afterNextRender(() => {
        const el = this._wallScene()?.nativeElement;
        if (!el || typeof IntersectionObserver === 'undefined') {
          this._wallVisible = true;
          return;
        }
        const io = new IntersectionObserver(([e]) => (this._wallVisible = e.isIntersecting));
        io.observe(el);
        destroyRef.onDestroy(() => io.disconnect());
      });
    }
  }

  protected go(event: Event, id: string): void {
    event.preventDefault();
    this.motion.scrollTo('#' + id);
  }
}
