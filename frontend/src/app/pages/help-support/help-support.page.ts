import { Component, computed, inject, signal } from '@angular/core';
import { BrandingService } from '../../core/services/branding.service';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { HlmButtonDirective } from '../../shared/ui/button/hlm-button.directive';
import { SearchInputComponent } from '../../shared/ui/search-input/search-input.component';
import { PageHeaderComponent } from '../../shared/ui/page-header/page-header.component';
import { SegmentedPillsComponent, SegmentedOption } from '../../shared/ui/segmented-pills/segmented-pills.component';
import { ToastService } from '../../shared/services/toast.service';

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  category: 'SETUP' | 'HARDWARE' | 'PRINTS' | 'MOBILE';
  isOpen?: boolean;
}

@Component({
  selector: 'app-help-support-page',
  standalone: true,
  imports: [
    IconComponent,
    HlmButtonDirective,
    SearchInputComponent,
    PageHeaderComponent,
    SegmentedPillsComponent,
  ],
  templateUrl: './help-support.page.html',
  styleUrl: './help-support.page.css',
})
export class HelpSupportPage {
  private readonly _branding = inject(BrandingService);
  protected readonly brand = this._branding.brand;
  protected readonly supportLink = computed(() => {
    const url = this._branding.supportWhatsappUrl();
    return url ? `${url}?text=${encodeURIComponent(`Hola ${this.brand().name}, necesito ayuda con el panel.`)}` : null;
  });
  private readonly _toast = inject(ToastService);

  protected readonly searchQuery = signal('');
  protected readonly selectedCategory = signal<string>('ALL');
  protected readonly openFaqIds = signal<string[]>(['f1', 'f2']);

  protected readonly categoryOptions: SegmentedOption[] = [
    { label: 'Todas', value: 'ALL' },
    { label: 'Eventos', value: 'SETUP' },
    { label: 'Impresoras', value: 'PRINTS' },
    { label: 'Invitados y muro', value: 'MOBILE' },
  ];

  protected readonly faqs = signal<FaqItem[]>([
    {
      id: 'f1',
      question: '¿Cómo entran los invitados al evento?',
      answer: 'Escanean el QR del evento con su celular, escriben su nombre y su WhatsApp, y ya pueden tomar fotos y pedir su impresión. No descargan nada. El evento debe estar en Activo.',
      category: 'MOBILE',
    },
    {
      id: 'f2',
      question: '¿Cómo conecto la impresora?',
      answer: 'Conecta la impresora por USB a la laptop de la mesa de fotos y abre ahí el agente de impresión (carpeta print-agent, comando npm start). En la consola del evento, el recuadro Impresora debe decir Lista.',
      category: 'PRINTS',
    },
    {
      id: 'f3',
      question: '¿Cómo pongo un marco a las fotos?',
      answer: 'Abre el evento, entra a la pestaña Marcos y sube un PNG con fondo transparente. Hace falta uno vertical y uno horizontal. La Guía de marcos explica cómo hacerlo en Canva.',
      category: 'SETUP',
    },
    {
      id: 'f4',
      question: '¿Dónde veo a los invitados que pidieron cotización?',
      answer: 'En Clientes potenciales. Ahí están su nombre y su WhatsApp, y puedes escribirles con un clic.',
      category: 'SETUP',
    },
    {
      id: 'f5',
      question: '¿Cómo proyecto el muro en vivo?',
      answer: 'En la lista de eventos, pulsa Muro en vivo y abre esa página en el proyector o el televisor del salón, en pantalla completa (F11). Las fotos nuevas aparecen solas.',
      category: 'MOBILE',
    },
  ]);

  protected filteredFaqs(): FaqItem[] {
    let list = this.faqs();
    const query = this.searchQuery().toLowerCase();
    const cat = this.selectedCategory();

    if (cat !== 'ALL') {
      list = list.filter((f) => f.category === cat);
    }

    if (query) {
      list = list.filter((f) => f.question.toLowerCase().includes(query) || f.answer.toLowerCase().includes(query));
    }

    return list;
  }

  toggleFaq(id: string): void {
    this.openFaqIds.update((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  }

  onSearchChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.searchQuery.set(input.value);
  }

  clearFilters(): void {
    this.searchQuery.set('');
    this.selectedCategory.set('ALL');
  }
}
