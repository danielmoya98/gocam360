import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BrandingService } from '../../core/services/branding.service';
import { MotionService } from '../../shared/motion/motion.service';
import { PointerTiltDirective } from '../../shared/motion/pointer-tilt.directive';
import { RevealDirective } from '../../shared/motion/reveal.directive';
import { ScrollProgressDirective } from '../../shared/motion/scroll-progress.directive';
import { BrandMarkComponent } from '../../shared/ui/brand-mark/brand-mark.component';
import { IconComponent, IconName } from '../../shared/ui/icon/icon.component';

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

interface Feature {
  icon: IconName;
  title: string;
  text: string;
}

/**
 * Página de venta del producto (/producto): oscura y cinematográfica,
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

  /** Muro 3D de la portada: 5 columnas que suben y bajan alternadas (la lista se repite para el bucle). */
  protected readonly heroColumns = [0, 1, 2, 3, 4].map((c) => {
    const imgs = pick(c * 6, 6).map((id) => u(id, 360, 480));
    return { imgs: [...imgs, ...imgs], reverse: c % 2 === 1, duration: 46 + c * 7 };
  });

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
    { title: 'Sale impresa en 10x15', text: 'A 300 dpi, con el texto del evento y, si quieres, un fondo temático detrás de los invitados.' },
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
  protected readonly wall = computed(() => {
    const ids = this._wallIds;
    const n = ids.length;
    const off = this._wallOffset();
    return Array.from({ length: 5 }, (_, i) => {
      const id = ids[(((i - off) % n) + n) % n];
      return { key: id + off, src: u(id, i === 0 ? 800 : 400, i === 0 ? 800 : 400), fresh: i === 0 && off > 0 };
    });
  });

  protected readonly img = {
    print: u(WEDDING[1], 900, 600),
    videos: [u(NEON[2], 480, 860), u(PARTY[3], 480, 860), u(WEDDING[4], 480, 860)],
    useCases: [
      { title: 'Bodas', text: 'La pareja se lleva el álbum completo y los invitados, su copia firmada con la fecha.', src: u(WEDDING[8], 900, 1200) },
      { title: 'XV y cumpleaños', text: 'Marcos con el nombre de la quinceañera y un muro que nadie deja de mirar.', src: u(NEON[0], 900, 1200) },
      { title: 'Empresas y marcas', text: 'Tu logo en cada foto y la lista de asistentes que pidieron contacto.', src: u(PARTY[7], 900, 1200) },
    ],
  };

  protected readonly features: Feature[] = [
    { icon: 'shield', title: 'Moderación antes del muro', text: 'Nada llega a la pantalla sin que lo apruebes, si así lo configuras.' },
    { icon: 'zip', title: 'Álbum completo para el anfitrión', text: 'Galería privada y descarga en ZIP, listas al terminar la fiesta.' },
    { icon: 'printer', title: 'Impresión sin clics', text: 'La laptop de la mesa imprime sola cada foto que entra a la cola.' },
    { icon: 'palette', title: 'Tu marca, no la nuestra', text: 'Tu logo, tus colores y tu WhatsApp en todo lo que ven los invitados.' },
    { icon: 'phone', title: 'Clientes desde la pista', text: 'Los invitados piden cotización para su propio evento desde el celular.' },
    { icon: 'refresh', title: 'Almacenamiento que se limpia solo', text: 'Las galerías vencidas se borran cada noche y no pagas de más.' },
  ];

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
      const timer = setInterval(() => this._wallOffset.update((v) => v + 1), 3000);
      destroyRef.onDestroy(() => clearInterval(timer));
    }
  }

  protected go(event: Event, id: string): void {
    event.preventDefault();
    this.motion.scrollTo('#' + id);
  }
}
