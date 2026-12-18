import { afterNextRender, Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PageHeaderComponent } from '../../shared/ui/page-header/page-header.component';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { FRAME_SPECS } from '../../shared/models/frame-check';
import { downloadFrameTemplate, FRAME_TEMPLATES, FrameTemplate, frameTemplatePreview, SAFE_MARGIN } from '../../shared/models/frame-templates';

/**
 * Guía para el dueño: cómo diseñar en Canva marcos verticales, horizontales y
 * tiras que el sistema acepte a la primera. Los errores del validador de subida
 * (shared/models/frame-check.ts) enlazan a estas secciones por su id.
 */
@Component({
  selector: 'app-frames-guide-page',
  standalone: true,
  imports: [PageHeaderComponent, IconComponent, RouterLink],
  styles: `
    .guide h2 { scroll-margin-top: 1rem; }
    .step { counter-increment: step; }
    .step::before {
      content: counter(step);
      flex: none;
      display: grid;
      place-items: center;
      width: 1.75rem;
      height: 1.75rem;
      border-radius: 9999px;
      font-size: 0.8rem;
      font-weight: 700;
      background: color-mix(in srgb, var(--brand, #6c5cff) 14%, transparent);
      color: var(--brand, #6c5cff);
    }
  `,
  template: `
    <div class="guide h-full overflow-y-auto no-scrollbar pb-10 space-y-6 animate-in fade-in duration-300">
      <app-page-header title="Guía de marcos en Canva"
        subtitle="Cómo diseñar marcos verticales, horizontales y tiras para que se suban sin problemas y se impriman bien." />

      <nav aria-label="Secciones de la guía" class="flex flex-wrap gap-2">
        @for (s of sections; track s.id) {
          <button type="button" class="ui-btn-secondary" (click)="go(s.id)">{{ s.label }}</button>
        }
      </nav>

      <!-- Formatos -->
      <section class="surface p-5 space-y-4" aria-labelledby="formatos">
        <h2 id="formatos" class="font-display text-xl font-bold text-foreground">1. Elige el formato</h2>
        <p class="text-sm text-muted-foreground max-w-[70ch]">
          Cada evento necesita al menos un marco <strong class="text-foreground">vertical</strong> y uno <strong class="text-foreground">horizontal</strong>:
          el invitado solo ve los marcos de la orientación de su foto, y sin marco no se puede imprimir. Si el evento ofrece tiras, sube también al menos una tira.
        </p>
        <div class="overflow-x-auto">
          <table class="ui-table w-full text-sm">
            <thead>
              <tr><th class="text-left px-4">Formato</th><th class="text-left px-4">Tamaño en Canva</th><th class="text-left px-4">Papel</th><th class="text-left px-4">Ventanas</th></tr>
            </thead>
            <tbody>
              <tr><td class="px-4 font-semibold text-foreground">Vertical</td><td class="px-4 tabular-nums">{{ specs.PORTRAIT.w }} × {{ specs.PORTRAIT.h }} px</td><td class="px-4">10 x 15 cm</td><td class="px-4">1</td></tr>
              <tr><td class="px-4 font-semibold text-foreground">Horizontal</td><td class="px-4 tabular-nums">{{ specs.LANDSCAPE.w }} × {{ specs.LANDSCAPE.h }} px</td><td class="px-4">15 x 10 cm</td><td class="px-4">1</td></tr>
              <tr><td class="px-4 font-semibold text-foreground">Tira</td><td class="px-4 tabular-nums">{{ specs.STRIP.w }} × {{ specs.STRIP.h }} px</td><td class="px-4">5 x 15 cm (se imprimen dos por hoja)</td><td class="px-4">2 a 6</td></tr>
            </tbody>
          </table>
        </div>
        <p class="text-xs text-muted-foreground">Son 300 puntos por pulgada: el tamaño de la impresora DNP. Un tamaño menor se imprime borroso.</p>
      </section>

      <!-- Plantillas -->
      <section class="surface p-5 space-y-4" aria-labelledby="plantillas">
        <h2 id="plantillas" class="font-display text-xl font-bold text-foreground">2. Descarga la plantilla guía</h2>
        <p class="text-sm text-muted-foreground max-w-[70ch]">
          Súbela a Canva y ponla encima de tu diseño, con algo de transparencia, para ver dónde va la foto y qué bordes evitar.
          <strong class="text-foreground">Bórrala antes de descargar el marco.</strong>
          Si solo quieres probar el evento, también puedes subirla tal cual como marco: sus ventanas ya son transparentes.
        </p>
        <div class="grid gap-4 grid-cols-2 md:grid-cols-4">
          @for (t of templates; track t.id) {
            <figure class="rounded-xl border border-border bg-card p-3 flex flex-col items-center gap-3">
              <img [src]="preview(t)" [alt]="'Plantilla ' + t.label" class="h-48 w-auto rounded border border-border" />
              <figcaption class="text-xs font-semibold text-foreground text-center">{{ t.label }}</figcaption>
              <button type="button" class="ui-btn-secondary" (click)="download(t)" [attr.aria-label]="'Descargar plantilla ' + t.label">
                <app-icon name="download" class="w-3.5 h-3.5" /><span>Descargar</span>
              </button>
            </figure>
          }
        </div>
      </section>

      <!-- Crear en Canva -->
      <section class="surface p-5 space-y-4" aria-labelledby="crear">
        <h2 id="crear" class="font-display text-xl font-bold text-foreground">3. Crea el diseño en Canva</h2>
        <ol class="space-y-3 text-sm text-muted-foreground max-w-[75ch] [counter-reset:step]">
          <li class="step flex gap-3"><span>En Canva: <strong class="text-foreground">Crear un diseño → Tamaño personalizado</strong>, unidad <strong class="text-foreground">px</strong>, y escribe el tamaño del formato (por ejemplo 1240 × 1844 para vertical).</span></li>
          <li class="step flex gap-3"><span>Sube la plantilla guía (<em>Subidos → Subir archivos</em>), arrástrala al diseño, ajústala a toda la página y bájale la transparencia al 50 %.</span></li>
          <li class="step flex gap-3"><span><strong class="text-foreground">No le pongas color de fondo a la página.</strong> Arma el marco con elementos alrededor de la ventana: franjas, formas, flores, texto, el logo.</span></li>
          <li class="step flex gap-3"><span>Escribe nombres, fecha o hashtag en la zona de abajo (o arriba), dentro del área segura.</span></li>
          <li class="step flex gap-3"><span>Borra la plantilla guía y descarga como se explica en el paso 6.</span></li>
        </ol>
      </section>

      <!-- Ventana -->
      <section class="surface p-5 space-y-3" aria-labelledby="ventana">
        <h2 id="ventana" class="font-display text-xl font-bold text-foreground">4. La ventana de la foto debe quedar vacía</h2>
        <p class="text-sm text-muted-foreground max-w-[70ch]">
          El sistema pone la foto del invitado <strong class="text-foreground">detrás</strong> del marco: solo se ve por las partes transparentes.
        </p>
        <ul class="space-y-2 text-sm max-w-[75ch]">
          <li class="flex gap-2 text-muted-foreground"><app-icon name="check" class="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" /><span>Bien: la ventana no tiene nada; en Canva se ve el cuadriculado o blanco de la página vacía.</span></li>
          <li class="flex gap-2 text-muted-foreground"><app-icon name="x" class="w-4 h-4 text-rose-400 shrink-0 mt-0.5" /><span>Mal: un rectángulo blanco o una foto de ejemplo en la ventana. Sale así en la impresión, tapando al invitado.</span></li>
          <li class="flex gap-2 text-muted-foreground"><app-icon name="x" class="w-4 h-4 text-rose-400 shrink-0 mt-0.5" /><span>Mal: color o imagen de fondo en toda la página. Al subirlo el sistema avisa "No tiene partes transparentes".</span></li>
          <li class="flex gap-2 text-muted-foreground"><app-icon name="alert" class="w-4 h-4 text-amber-400 shrink-0 mt-0.5" /><span>Si usaste un elemento para marcar la ventana (un rectángulo, un "marco" de foto de Canva o la plantilla), bórralo antes de descargar.</span></li>
        </ul>
        <p class="text-xs text-muted-foreground">Consejo: la ventana debería ocupar al menos la mitad del marco para que la gente se vea grande.</p>
      </section>

      <!-- Zona segura -->
      <section class="surface p-5 space-y-3" aria-labelledby="zona-segura">
        <h2 id="zona-segura" class="font-display text-xl font-bold text-foreground">5. Respeta la zona segura</h2>
        <p class="text-sm text-muted-foreground max-w-[70ch]">
          La impresora puede recortar unos milímetros de cada lado. Deja los <strong class="text-foreground">{{ safe }} px</strong> del borde (la franja roja de la plantilla)
          sin textos, logos ni detalles importantes. Los colores y adornos sí pueden llegar hasta el borde.
        </p>
        <p class="text-sm text-muted-foreground max-w-[70ch]">
          Si el evento usa <strong class="text-foreground">"Texto en la impresión"</strong> (se escribe solo, arriba o abajo de cada foto),
          deja libre esa franja del marco para que no se encimen.
        </p>
      </section>

      <!-- Exportar -->
      <section class="surface p-5 space-y-3" aria-labelledby="exportar">
        <h2 id="exportar" class="font-display text-xl font-bold text-foreground">6. Descarga como PNG transparente</h2>
        <ol class="space-y-3 text-sm text-muted-foreground max-w-[75ch] [counter-reset:step]">
          <li class="step flex gap-3"><span><strong class="text-foreground">Compartir → Descargar</strong>.</span></li>
          <li class="step flex gap-3"><span>Tipo de archivo: <strong class="text-foreground">PNG</strong> (no JPG ni PDF: no guardan la transparencia).</span></li>
          <li class="step flex gap-3"><span>Marca <strong class="text-foreground">"Fondo transparente"</strong>. Esta opción es de Canva Pro: sin ella el marco tapa la foto.</span></li>
          <li class="step flex gap-3"><span>Deja el tamaño en <strong class="text-foreground">1x</strong> (el mismo del diseño) y descarga.</span></li>
        </ol>
      </section>

      <!-- Tiras -->
      <section class="surface p-5 space-y-3" aria-labelledby="tiras">
        <h2 id="tiras" class="font-display text-xl font-bold text-foreground">7. Tiras de fotos</h2>
        <ul class="space-y-2 text-sm text-muted-foreground max-w-[75ch] list-disc pl-5">
          <li>Diseño de <strong class="text-foreground">{{ specs.STRIP.w }} × {{ specs.STRIP.h }} px</strong>, con <strong class="text-foreground">entre 2 y 6 ventanas</strong> transparentes, una debajo de otra.</li>
          <li>Separa las ventanas al menos <strong class="text-foreground">20 px</strong> con algo de color: si se tocan, el sistema las cuenta como una sola.</li>
          <li>Las ventanas pueden tener distinto tamaño; el sistema las detecta solas al subir y te dice cuántas encontró.</li>
          <li>Deja un pie con nombres, fecha o logo, como en las cabinas de fotos.</li>
          <li>Se imprimen dos tiras iguales en una hoja 10x15 y la impresora las corta (en la DNP, papel "2x6").</li>
        </ul>
      </section>

      <!-- Subir -->
      <section class="surface p-5 space-y-3" aria-labelledby="subir">
        <h2 id="subir" class="font-display text-xl font-bold text-foreground">8. Súbelo al evento</h2>
        <p class="text-sm text-muted-foreground max-w-[70ch]">
          Entra al evento (<a routerLink="/dashboard/events" class="underline underline-offset-2">Eventos</a> → el evento → pestaña <strong class="text-foreground">Marcos</strong>)
          y usa <strong class="text-foreground">Subir marco de Canva</strong>. Antes de guardarlo verás el marco sobre una foto de ejemplo y,
          si algo está mal, qué corregir. Arriba de la pestaña verás si el evento todavía necesita un marco vertical, horizontal o de tira.
        </p>
      </section>
    </div>
  `,
})
export class FramesGuidePage {
  protected readonly specs = FRAME_SPECS;
  protected readonly templates = FRAME_TEMPLATES;
  protected readonly safe = SAFE_MARGIN;
  protected readonly sections = [
    { id: 'formatos', label: 'Formatos' },
    { id: 'plantillas', label: 'Plantillas' },
    { id: 'crear', label: 'Crear en Canva' },
    { id: 'ventana', label: 'Ventana' },
    { id: 'zona-segura', label: 'Zona segura' },
    { id: 'exportar', label: 'Descargar' },
    { id: 'tiras', label: 'Tiras' },
    { id: 'subir', label: 'Subir' },
  ];
  private readonly previews = new Map<string, string>();

  constructor() {
    const fragment = inject(ActivatedRoute).snapshot.fragment;
    afterNextRender(() => {
      if (fragment) this.go(fragment);
    });
  }

  protected go(id: string): void {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  protected preview(t: FrameTemplate): string {
    if (!this.previews.has(t.id)) this.previews.set(t.id, frameTemplatePreview(t));
    return this.previews.get(t.id)!;
  }

  protected download(t: FrameTemplate): void {
    downloadFrameTemplate(t);
  }
}
