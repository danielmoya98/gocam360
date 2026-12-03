import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BrandingService } from '../../core/services/branding.service';
import { BrandMarkComponent } from '../../shared/ui/brand-mark/brand-mark.component';
import { IconComponent, IconName } from '../../shared/ui/icon/icon.component';

/** Foto de Unsplash recortada al tamaño pedido. */
const u = (id: string, w: number, h: number) =>
  `https://images.unsplash.com/${id}?w=${w}&h=${h}&fit=crop&auto=format&q=70`;

const PHOTOS = {
  hero: 'photo-1655459765544-39065b741a9e',
  couple: 'photo-1708569176813-746f00614012',
  boothBw: 'photo-1623344106769-2c464a579b15',
  wall: [
    'photo-1699730185428-d11054059c7f',
    'photo-1764593823614-7d9fd7148a35',
    'photo-1708569176813-746f00614012',
    'photo-1621374798732-33cc0c4a6f1b',
    'photo-1714972383523-7c636d2f0e9b',
    'photo-1779893529781-3ae4c32c43c0',
    'photo-1704455308461-1e18a7e11d28',
  ],
  video: 'photo-1758810409996-583f3bad7d51',
  gallery: 'photo-1551225471-e45c367f3b89',
  wedding: 'photo-1764593823614-7d9fd7148a35',
  birthday: 'photo-1699730185428-d11054059c7f',
  corporate: 'photo-1545128485-c400e7702796',
};

interface Feature {
  icon: IconName;
  title: string;
  text: string;
}

/**
 * Página de venta del producto (/producto). Usa la marca blanca para el
 * nombre, el WhatsApp de contacto y las redes.
 */
@Component({
  selector: 'app-landing-page',
  imports: [RouterLink, BrandMarkComponent, IconComponent],
  templateUrl: './landing.page.html',
  styleUrl: './landing.page.css',
  host: { class: 'block' },
})
export class LandingPage {
  private readonly _branding = inject(BrandingService);
  protected readonly brand = this._branding.brand;
  protected readonly instagramUrl = this._branding.instagramUrl;
  protected readonly year = new Date().getFullYear();

  protected readonly img = {
    hero: u(PHOTOS.hero, 1800, 1200),
    print: u(PHOTOS.boothBw, 900, 600),
    phone: u(PHOTOS.couple, 600, 900),
    video: u(PHOTOS.video, 1200, 900),
    gallery: u(PHOTOS.gallery, 1200, 900),
    wedding: u(PHOTOS.wedding, 900, 1100),
    birthday: u(PHOTOS.birthday, 900, 1100),
    corporate: u(PHOTOS.corporate, 900, 1100),
  };

  /** Muro en vivo: cada pocos segundos "llega" una foto nueva, como en el evento real. */
  private readonly _wallOffset = signal(0);
  protected readonly wall = computed(() => {
    const ids = PHOTOS.wall;
    const off = this._wallOffset();
    return Array.from({ length: 5 }, (_, i) => {
      // La foto nueva entra arriba a la izquierda y empuja a las demás.
      const n = ids.length;
      const id = ids[(((i - off) % n) + n) % n];
      return { key: id, src: u(id, 600, 760), fresh: i === 0 && off > 0 };
    });
  });

  protected readonly contactUrl = computed(() => {
    const wa = this._branding.supportWhatsappUrl();
    const text = `Hola ${this.brand().name}, quiero una demo del photo booth con impresión para mi evento.`;
    return wa ? `${wa}?text=${encodeURIComponent(text)}` : null;
  });

  protected readonly steps = [
    { title: 'Escanean el QR de la mesa', text: 'Sin descargar nada. Escriben su nombre y su WhatsApp y ya están dentro.' },
    { title: 'Toman la foto con el marco del evento', text: 'El marco se elige solo según la foto sea vertical u horizontal.' },
    { title: 'La foto aparece en el muro', text: 'La pantalla del salón se actualiza en segundos, con moderación si la quieres.' },
    { title: 'Sale impresa en 10x15', text: 'A 300 dpi, con el texto del evento y, si quieres, fondo temático.' },
    { title: 'Les avisamos por WhatsApp', text: 'Cuando la copia está lista, el invitado recibe un mensaje para retirarla.' },
  ];

  protected readonly features: Feature[] = [
    { icon: 'shield', title: 'Moderación antes del muro', text: 'Nada llega a la pantalla sin que lo apruebes, si así lo configuras.' },
    { icon: 'zip', title: 'Álbum completo para el anfitrión', text: 'Galería privada y descarga en ZIP, listas al terminar la fiesta.' },
    { icon: 'printer', title: 'Agente de impresión', text: 'La laptop de la mesa imprime sola: sin clics por cada foto.' },
    { icon: 'palette', title: 'Tu marca, no la nuestra', text: 'Tu logo, tus colores y tu WhatsApp en todo lo que ven los invitados.' },
    { icon: 'phone', title: 'Clientes desde la pista de baile', text: 'Los invitados piden cotización para su propio evento desde el celular.' },
    { icon: 'refresh', title: 'Almacenamiento que se limpia solo', text: 'Las galerías vencidas se borran cada noche y no pagas de más.' },
  ];

  constructor() {
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduced) {
      const timer = setInterval(() => this._wallOffset.update((v) => v + 1), 3200);
      inject(DestroyRef).onDestroy(() => clearInterval(timer));
    }
  }
}
