import { Component, computed, input, model, signal } from '@angular/core';
import type { FormValueControl } from '@angular/forms/signals';
import { IconComponent } from '../icon/icon.component';
import { DEFAULT_PHONE_COUNTRY, PHONE_COUNTRIES, PhoneCountry, joinPhone, splitPhone } from '../../utils/phone';

/**
 * Teléfono con código de país (Bolivia por defecto). Guarda el número en
 * formato internacional (+59171234567), listo para wa.me y para WhatsApp.
 * Se usa con `[formField]` (formularios con signals) o con `[(value)]`.
 */
@Component({
  selector: 'app-phone-input',
  imports: [IconComponent],
  template: `
    <div
      class="flex items-stretch h-9 rounded-md border border-border bg-card text-xs focus-within:ring-2 focus-within:ring-primary/20"
      [class.opacity-60]="disabled()"
    >
      <!-- El select nativo queda invisible encima: muestra la lista completa de países al tocar. -->
      <div class="relative shrink-0 flex items-center gap-1 pl-2.5 pr-2 border-r border-border text-foreground font-semibold tabular-nums">
        <span>{{ country().dial }}</span>
        <app-icon name="chevron-down" class="w-3 h-3 text-muted-foreground" />
        <select
          class="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          style="appearance: auto"
          [attr.aria-label]="'País del ' + label()"
          [disabled]="disabled()"
          [value]="country().iso"
          (change)="onCountry($any($event.target).value)"
        >
          @for (c of countries; track c.iso) {
            <option [value]="c.iso">{{ c.name }} {{ c.dial }}</option>
          }
        </select>
      </div>
      <input
        type="tel"
        inputmode="tel"
        autocomplete="tel-national"
        class="flex-1 min-w-0 bg-transparent px-2.5 text-foreground placeholder:text-muted-foreground focus:outline-none tabular-nums"
        [id]="inputId()"
        [attr.aria-label]="label()"
        [placeholder]="placeholder()"
        [disabled]="disabled()"
        [value]="number()"
        (input)="onNumber($any($event.target).value)"
        (blur)="touched.set(true)"
      />
    </div>
  `,
})
export class PhoneInputComponent implements FormValueControl<string> {
  readonly value = model<string>('');
  readonly touched = model<boolean>(false);
  readonly disabled = input<boolean>(false);
  readonly label = input<string>('teléfono');
  readonly placeholder = input<string>('71234567');
  readonly inputId = input<string | null>(null);

  protected readonly countries = PHONE_COUNTRIES;
  /** País elegido a mano; si no, el que se deduce del valor guardado. */
  private readonly _picked = signal<PhoneCountry | null>(null);
  private readonly _parsed = computed(() => splitPhone(this.value(), this._picked() ?? DEFAULT_PHONE_COUNTRY));
  protected readonly country = computed(() => (this.value() ? this._parsed().country : this._picked() ?? DEFAULT_PHONE_COUNTRY));
  protected readonly number = computed(() => this._parsed().number);

  protected onCountry(iso: string): void {
    const next = PHONE_COUNTRIES.find((c) => c.iso === iso) ?? DEFAULT_PHONE_COUNTRY;
    this._picked.set(next);
    this.value.set(joinPhone(next, this.number()));
  }

  protected onNumber(raw: string): void {
    // Si pegan un número con "+", se respeta su país.
    if (raw.trim().startsWith('+')) {
      const parsed = splitPhone(raw);
      this._picked.set(parsed.country);
      this.value.set(joinPhone(parsed.country, parsed.number));
      return;
    }
    this.value.set(joinPhone(this.country(), raw));
  }
}
