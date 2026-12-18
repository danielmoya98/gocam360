import { Component, inject, signal, computed, OnInit, OnDestroy } from '@angular/core';
import { BrandingService } from '../../core/services/branding.service';
import { BrandMarkComponent } from '../../shared/ui/brand-mark/brand-mark.component';
import { ApertureComponent } from '../../shared/ui/aperture/aperture.component';
import { ActivatedRoute } from '@angular/router';
import { DatePipe } from '@angular/common';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { ToastService } from '../../shared/services/toast.service';
import { GuestExperienceService, MyPhotoDto, PublicEventError } from './services/guest-experience.service';
import { PublicEventDto, PublicFrameDto } from '../../shared/models/event.model';
import { CloudinaryService } from '../../core/services/cloudinary.service';
import { StripBuilder } from './strip-builder';
import { DEFAULT_PHONE_COUNTRY, PHONE_COUNTRIES, joinPhone, splitPhone } from '../../shared/utils/phone';

export type StepType = 'STEP_1_CODE' | 'STEP_2_GUEST_INFO' | 'LOADING_EVENT' | 'WELCOME' | 'FRAME' | 'STRIP' | 'MY_PHOTOS' | 'SUCCESS';
export type { PublicEventDto, PublicFrameDto, MyPhotoDto };

@Component({
  selector: 'app-guest-event-join-page',
  standalone: true,
  imports: [IconComponent, BrandMarkComponent, ApertureComponent],
  templateUrl: './guest-event-join.page.html',
  styleUrl: './guest-event-join.page.css',
})
export class GuestEventJoinPage implements OnInit, OnDestroy {
  protected readonly brand = inject(BrandingService).brand;
  private readonly _route = inject(ActivatedRoute);
  private readonly _guestService = inject(GuestExperienceService);
  private readonly _toast = inject(ToastService);
  private readonly _cloudinary = inject(CloudinaryService);

  protected readonly currentStep = signal<StepType>('STEP_1_CODE');
  protected readonly currentGuestId = signal<string | null>(null);
  protected readonly displayEventCode = signal('');
  protected readonly guestName = signal('');
  protected readonly guestPhone = signal('');
  /** Por qué no se pudo entrar con el código (se muestra junto al campo, no solo en un aviso). */
  protected readonly codeNotice = signal<{ reason: 'NOT_FOUND' | 'DRAFT' | 'FINISHED'; galleryToken: string | null } | null>(null);
  protected readonly phoneCountries = PHONE_COUNTRIES;
  protected readonly phoneCountry = signal(DEFAULT_PHONE_COUNTRY);

  protected selectPhoneCountry(iso: string): void {
    this.phoneCountry.set(PHONE_COUNTRIES.find((c) => c.iso === iso) ?? DEFAULT_PHONE_COUNTRY);
  }

  /** WhatsApp completo en formato internacional (+59171234567). Si escribió con "+", se respeta su país. */
  private fullGuestPhone(): string {
    const raw = this.guestPhone().trim();
    if (raw.startsWith('+')) {
      const p = splitPhone(raw);
      return joinPhone(p.country, p.number);
    }
    return joinPhone(this.phoneCountry(), raw);
  }

  // Control de cuotas de fotos e impresiones del invitado
  protected readonly photosUploaded = signal(0);
  protected readonly printsRequested = signal(0);

  // Orientación detectada de la foto tomada
  protected readonly detectedOrientation = signal<'PORTRAIT' | 'LANDSCAPE' | 'SQUARE'>('PORTRAIT');

  // Lista de fotos subidas por el invitado
  protected readonly myPhotosList = signal<MyPhotoDto[]>([]);
  protected readonly isLoadingMyPhotos = signal(false);
  protected readonly requestingPrintPhotoId = signal<string | null>(null);

  protected readonly remainingPhotos = computed(() => {
    const max = this.eventData()?.maxPhotosPerGuest ?? 10;
    return Math.max(0, max - this.photosUploaded());
  });

  protected readonly remainingPrints = computed(() => {
    const max = this.eventData()?.maxPrintsPerGuest ?? 1;
    return Math.max(0, max - this.printsRequested());
  });

  /** Color del evento (lo elige el operador) y el color de texto legible encima. */
  protected readonly eventColor = computed(() => {
    const c = this.eventData()?.primaryColor || this.brand().primaryColor || '#6C5CFF';
    return /^#[0-9a-f]{6}$/i.test(c) ? c : '#6C5CFF';
  });
  protected readonly eventInk = computed(() => {
    const hex = this.eventColor().slice(1);
    const [r, g, b] = [0, 2, 4].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Contraste contra blanco vs. contra casi negro: gana el mayor.
    return (1.05 / (lum + 0.05)) >= ((lum + 0.05) / 0.06) ? '#FFFFFF' : '#0B0A14';
  });
  /** Cuadritos del rollo de fotos (solo si el cupo es chico; si no, va en texto). */
  protected readonly photoDots = computed(() => {
    const max = this.eventData()?.maxPhotosPerGuest ?? 10;
    if (max > 24) return [];
    return Array.from({ length: max }, (_, i) => i < this.photosUploaded());
  });
  protected readonly firstName = computed(() => this.guestName().trim().split(/\s+/)[0] || '');
  protected readonly orientationLabel = computed(() =>
    ({ LANDSCAPE: 'Horizontal', PORTRAIT: 'Vertical', SQUARE: 'Cuadrada' })[this.detectedOrientation()],
  );

  protected readonly isAutoTyping = signal(false);
  protected readonly isValidatingCode = signal(false);
  protected readonly isSubmitting = signal(false);
  protected readonly isUploading = signal(false);
  protected readonly isCrmSubmitted = signal(false);

  protected readonly eventData = signal<PublicEventDto | null>(null);
  protected readonly framesList = signal<PublicFrameDto[]>([]);

  // Marcos filtrados dinámicamente según la orientación de la foto capturada
  protected readonly compatibleFrames = computed(() => {
    const all = this.framesList();
    const ori = this.detectedOrientation();
    // Solo marcos de la misma orientación (o cuadrados): uno vertical sobre una
    // foto horizontal sale estirado en la impresión. Sin compatibles, sin marco.
    return all.filter(
      (f) => f.layout !== 'STRIP' && (!f.orientation || f.orientation === ori || f.orientation === 'SQUARE')
    );
  });

  protected readonly selectedPhotoUrl = signal<string>('https://images.unsplash.com/photo-1511578314322-379afb476865?w=800&auto=format&fit=crop&q=80');
  protected readonly selectedFrameId = signal<string | null>(null);

  private autoTypeTimeout: any;

  ngOnInit(): void {
    const codeParam = this._route.snapshot.queryParamMap.get('code') || this._route.snapshot.queryParamMap.get('event');
    if (codeParam) {
      this.startAutoTypeAnimation(codeParam.toUpperCase());
    }
  }

  ngOnDestroy(): void {
    this.strip.stopCamera();
    if (this.autoTypeTimeout) {
      clearTimeout(this.autoTypeTimeout);
    }
  }

  startAutoTypeAnimation(code: string): void {
    this.isAutoTyping.set(true);
    let i = 0;
    const typeNextChar = () => {
      if (i <= code.length) {
        this.displayEventCode.set(code.substring(0, i));
        i++;
        this.autoTypeTimeout = setTimeout(typeNextChar, 100);
      } else {
        this.isAutoTyping.set(false);
        // Autovalidar código tras completar animación
        this.validateEventCode();
      }
    };
    typeNextChar();
  }

  onManualCodeInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.displayEventCode.set(target.value.toUpperCase().trim());
    this.codeNotice.set(null);
  }

  // Paso 1: Validar Código de Evento
  validateEventCode(): void {
    const code = this.displayEventCode().trim();
    if (!code) {
      this._toast.error('Código requerido', 'Ingresa el código único del evento.');
      return;
    }

    this.isValidatingCode.set(true);
    this.codeNotice.set(null);
    this._guestService.getPublicEvent(code).subscribe({
      next: (data) => {
        this.isValidatingCode.set(false);
        this.eventData.set(data);
        if (data.frames?.length) {
          this.framesList.set(data.frames);
          this.selectedFrameId.set(data.frames[0].id);
        }
        // Transición suave al Paso 2: Registro de Invitado
        this.currentStep.set('STEP_2_GUEST_INFO');
        this._toast.success('Evento Encontrado', `Bienvenido a "${data.name}"`);
      },
      error: (err) => {
        this.isValidatingCode.set(false);
        const reason = err instanceof PublicEventError ? err.reason : 'NOT_FOUND';
        this.codeNotice.set({ reason, galleryToken: err instanceof PublicEventError ? err.galleryToken : null });
        if (reason === 'NOT_FOUND') this._toast.error('Evento no encontrado', 'Revisa el código del QR de tu mesa.');
      },
    });
  }

  // Paso 2: Registro de Invitado (Nombre + Teléfono)
  onGuestRegisterSubmit(): void {
    const code = this.displayEventCode().trim();
    const name = this.guestName().trim();
    const rawPhone = this.guestPhone().trim();

    if (!name) {
      this._toast.error('Nombre requerido', 'Por favor ingresa tu nombre completo.');
      return;
    }
    if (!rawPhone) {
      this._toast.error('Teléfono requerido', 'Ingresa tu número de WhatsApp para avisarte sobre tus fotos.');
      return;
    }

    const fullPhone = this.fullGuestPhone();

    this.isSubmitting.set(true);

    this._guestService.joinEvent({ eventCode: code, guestName: name, guestPhone: fullPhone }).subscribe({
      next: (res) => {
        if (res?.guestId) {
          this.currentGuestId.set(res.guestId);
        }
        if (res?.photosUploaded !== undefined) {
          this.photosUploaded.set(res.photosUploaded);
        }
        if (res?.printsRequested !== undefined) {
          this.printsRequested.set(res.printsRequested);
        }
        this.isSubmitting.set(false);
        this.currentStep.set('WELCOME');
        this._toast.success('Conectado', `¡Hola ${name}! Todo listo para tus fotos.`);
      },
      error: (err) => {
        this.isSubmitting.set(false);
        this._toast.error('Error de Conexión', err?.message || 'No se pudo registrar al invitado');
      },
    });
  }

  /**
   * Redimensiona a 2400 px en el lado largo (suficiente para 10x15 a 300 dpi
   * = 1844×1240 con margen para recorte) y detecta la orientación.
   */
  private compressAndDetectOrientation(file: File, maxLongSide = 2400, quality = 0.9): Promise<{ base64: string; orientation: 'PORTRAIT' | 'LANDSCAPE' | 'SQUARE' }> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event: any) => {
        const img = new Image();
        img.src = event.target.result;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;

          // Detectar orientación
          const isLandscape = width > height;
          const orientation: 'PORTRAIT' | 'LANDSCAPE' | 'SQUARE' = Math.abs(width - height) < 40
            ? 'SQUARE'
            : isLandscape
            ? 'LANDSCAPE'
            : 'PORTRAIT';

          const longSide = Math.max(width, height);
          if (longSide > maxLongSide) {
            const scale = maxLongSide / longSide;
            width = Math.round(width * scale);
            height = Math.round(height * scale);
          }

          canvas.width = width;
          canvas.height = height;

          const ctx = canvas.getContext('2d');
          if (!ctx) return reject('No se pudo preparar la foto.');

          ctx.drawImage(img, 0, 0, width, height);
          const base64 = canvas.toDataURL('image/jpeg', quality);
          resolve({ base64, orientation });
        };
        img.onerror = (err) => reject(err);
      };
      reader.onerror = (err) => reject(err);
    });
  }

  async onFileSelected(event: Event): Promise<void> {
    const target = event.target as HTMLInputElement;
    if (target.files && target.files[0]) {
      try {
        const { base64, orientation } = await this.compressAndDetectOrientation(target.files[0]);
        this.detectedOrientation.set(orientation);
        this.selectedPhotoUrl.set(base64);

        // Seleccionar automáticamente el primer marco compatible
        // (o ninguno: no debe quedar el marco de la foto anterior).
        const comp = this.compatibleFrames();
        this.selectedFrameId.set(comp.length > 0 ? comp[0].id : null);

        this.currentStep.set('FRAME');
      } catch {
        this._toast.error('Error', 'No se pudo procesar la imagen seleccionada.');
      }
    }
  }

  selectedOverlayUrl(): string {
    const frameId = this.selectedFrameId();
    if (!frameId) return '';
    const frame = this.framesList().find((f) => f.id === frameId);
    return frame?.overlayUrl || '';
  }

  discardPhoto(): void {
    this.selectedPhotoUrl.set('');
    this.selectedFrameId.set(null);
    this.currentStep.set('WELCOME');
    this._toast.info('Foto Descartada', 'Puedes tomar o elegir otra fotografía.');
  }

  // 1. Guardar la foto sólo en la Galería Digital (Sin Imprimir)
  async savePhotoDigitalOnly(): Promise<void> {
    if (this.remainingPhotos() <= 0) {
      this._toast.error('Límite de fotos alcanzado', 'Has alcanzado el número máximo de fotografías permitidas para este evento.');
      return;
    }

    const guestId = this.currentGuestId();
    const eventId = this.eventData()?.id;

    if (!guestId || !eventId) {
      this._toast.error('Error de Sesión', 'No se encontró el registro del invitado. Por favor reingresa.');
      return;
    }

    this.isUploading.set(true);
    const payload = {
      eventId,
      guestId,
      frameId: this.selectedFrameId() || undefined,
      photoBase64: this.selectedPhotoUrl(),
    };

    this._guestService.uploadPhotoOnly(payload).subscribe({
      next: () => {
        this.isUploading.set(false);
        this.photosUploaded.update((n) => n + 1);
        this._toast.success(
          'Foto Guardada',
          this.eventData()?.moderationEnabled
            ? 'Tu foto se guardó y aparecerá en el Muro en Vivo cuando el operador la apruebe.'
            : 'Tu foto ya está en el álbum y en el muro en vivo.'
        );
        this.openMyPhotos();
      },
      error: (err) => {
        this.isUploading.set(false);
        this._toast.error('Error al guardar', err?.message || 'No se pudo guardar la fotografía.');
      },
    });
  }

  // 2. Cargar las fotos subidas por el invitado y navegar al paso MY_PHOTOS
  openMyPhotos(): void {
    const guestId = this.currentGuestId();
    const eventId = this.eventData()?.id;

    if (!guestId || !eventId) {
      this.currentStep.set('WELCOME');
      return;
    }

    this.isLoadingMyPhotos.set(true);
    this.currentStep.set('MY_PHOTOS');

    this._guestService.getMyPhotos(eventId, guestId).subscribe({
      next: (photos) => {
        this.myPhotosList.set(photos || []);
        this.isLoadingMyPhotos.set(false);
      },
      error: () => {
        this.isLoadingMyPhotos.set(false);
      },
    });
  }

  // 3. Solicitar la impresión de una foto que el invitado ya subió previamente
  requestPrintForExistingPhoto(photoId: string): void {
    if (this.remainingPrints() <= 0) {
      this._toast.error('Límite de impresiones alcanzado', 'No te quedan impresiones en papel disponibles para este evento.');
      return;
    }

    const guestId = this.currentGuestId();
    const eventId = this.eventData()?.id;

    if (!guestId || !eventId) {
      this._toast.error('Error de Sesión', 'Reingresa al evento para continuar.');
      return;
    }

    this.requestingPrintPhotoId.set(photoId);

    this._guestService.requestPrintForPhoto({ photoId, guestId, eventId }).subscribe({
      next: () => {
        this.requestingPrintPhotoId.set(null);
        this.printsRequested.update((n) => n + 1);
        this._toast.success('Solicitud de Impresión Enviada', 'Tu foto está en la cola de impresión.');

        this.myPhotosList.update((list) =>
          list.map((p) => (p.id === photoId ? { ...p, isPendingPrint: true, hasPrintRequest: true } : p))
        );
      },
      error: (err) => {
        this.requestingPrintPhotoId.set(null);
        this._toast.error('Error al enviar', err?.message || 'No se pudo solicitar la impresión.');
      },
    });
  }

  async sendToPrintQueue(): Promise<void> {
    if (!this.selectedFrameId()) {
      this._toast.error('Elige un marco', 'Solo se imprimen fotos con un marco del evento.');
      return;
    }
    if (this.remainingPhotos() <= 0) {
      this._toast.error('Límite de fotos alcanzado', 'Has alcanzado el número máximo de fotografías permitidas para este evento.');
      return;
    }
    if (this.remainingPrints() <= 0) {
      this._toast.error('Sin impresiones disponibles', 'Ya consumiste tus impresiones en papel. Puedes guardarla en la galería digital.');
      return;
    }

    const guestId = this.currentGuestId();
    const eventId = this.eventData()?.id;

    if (!guestId || !eventId) {
      this._toast.error('Error de Sesión', 'No se encontró el registro del invitado. Por favor reingresa.');
      return;
    }

    this.isUploading.set(true);
    const payload = {
      eventId,
      guestId,
      frameId: this.selectedFrameId(),
      photoBase64: this.selectedPhotoUrl(),
    };

    this._guestService.uploadPhoto(payload).subscribe({
      next: () => {
        this.isUploading.set(false);
        this.photosUploaded.update((n) => n + 1);
        this.printsRequested.update((n) => n + 1);
        this.currentStep.set('SUCCESS');
        this._toast.success('Foto Enviada', 'Tu foto está en la cola de impresión.');
      },
      error: (err) => {
        this.isUploading.set(false);
        this._toast.error('Error al enviar', err?.message || 'No se pudo procesar la orden.');
      },
    });
  }

  // ------------------------------------------------------------------
  // Tira de fotos: una tira = una foto y una impresión
  // ------------------------------------------------------------------
  protected readonly strip = new StripBuilder(
    () => this.eventData(),
    () => this.framesList(),
    () => this.eventColor()
  );
  protected readonly canMakeStrips = computed(
    () =>
      this.eventData()?.stripsEnabled === true &&
      // Las tiras siempre llevan un marco de tira que subió el dueño
      this.framesList().some((f) => f.layout === 'STRIP' && (f.slots?.length ?? 0) >= 2)
  );
  /** Fotos propias que se pueden usar en una tira (no tiras ni rechazadas). */
  protected readonly pickablePhotos = computed(() =>
    this.myPhotosList().filter((p) => !p.isStrip && !p.isRejected)
  );

  openStrip(): void {
    if (this.remainingPhotos() <= 0) {
      this._toast.error('Límite de fotos alcanzado', 'Ya usaste todas tus fotos de este evento.');
      return;
    }
    this.strip.open();
    this.currentStep.set('STRIP');
    const guestId = this.currentGuestId();
    const eventId = this.eventData()?.id;
    if (guestId && eventId) {
      this._guestService.getMyPhotos(eventId, guestId).subscribe({
        next: (photos) => this.myPhotosList.set(photos || []),
        error: () => undefined,
      });
    }
  }

  closeStrip(): void {
    this.strip.close();
    this.currentStep.set('WELCOME');
  }

  async saveStrip(print: boolean): Promise<void> {
    const guestId = this.currentGuestId();
    const eventId = this.eventData()?.id;
    if (!guestId || !eventId) {
      this._toast.error('Error de sesión', 'Reingresa al evento para continuar.');
      return;
    }
    if (!this.strip.ready()) return;
    if (print && this.remainingPrints() <= 0) {
      this._toast.error('Sin impresiones disponibles', 'Puedes guardar la tira en el álbum digital.');
      return;
    }

    this.isUploading.set(true);
    try {
      await this._guestService.uploadStrip({
        eventId,
        guestId,
        frameId: this.strip.design()?.frameId ?? null,
        // Servidor propio: suben las fotos y la tira la arma el servicio media. Nube: sube la tira armada.
        photosBase64:
          this._cloudinary.provider === 'storage' ? (this.strip.shots() as string[]) : [await this.strip.renderFinal()],
        print,
      });
      this.photosUploaded.update((n) => n + 1);
      if (print) this.printsRequested.update((n) => n + 1);
      this.strip.close();
      if (print) {
        this.currentStep.set('SUCCESS');
      } else {
        this._toast.success('Tira guardada', 'Está en tu álbum y en el muro del salón.');
        this.openMyPhotos();
      }
    } catch (err: any) {
      // "Failed to fetch" = el navegador no llegó al servidor (p. ej. el celular abre
      // la página pero la API apunta a localhost): mensaje entendible para el invitado.
      const offline = err instanceof TypeError || /failed to fetch|fetch failed|network/i.test(err?.message || '');
      this._toast.error(
        'No se pudo guardar la tira',
        offline ? 'No hay conexión con el servidor de fotos. Revisa tu internet e inténtalo de nuevo.' : err?.message || 'Inténtalo de nuevo.'
      );
    } finally {
      this.isUploading.set(false);
    }
  }

  takeAnotherPhoto(): void {
    this.currentStep.set('WELCOME');
  }

  /**
   * Consentimiento: "Pide una cotización" solo abre la confirmación; los datos se envían
   * al CRM únicamente cuando el invitado acepta que el negocio lo contacte.
   */
  protected readonly isCrmConfirming = signal(false);
  protected readonly isCrmSending = signal(false);

  askCrmQuote(): void {
    this.isCrmConfirming.set(true);
  }

  cancelCrmQuote(): void {
    this.isCrmConfirming.set(false);
  }

  sendCrmQuote(): void {
    if (this.isCrmSending()) return;
    this.isCrmSending.set(true);
    this._guestService.sendCrmQuote({
      name: this.guestName(),
      phone: this.fullGuestPhone(),
      eventId: this.eventData()?.id,
      notes: 'Pidió cotización desde la página del invitado y aceptó ser contactado por WhatsApp.',
    }).subscribe({
      next: () => {
        this.isCrmSending.set(false);
        this.isCrmConfirming.set(false);
        this.isCrmSubmitted.set(true);
        this._toast.success('Solicitud enviada', 'Te escribiremos por WhatsApp con la cotización.');
      },
      error: () => {
        this.isCrmSending.set(false);
        this._toast.error('No se pudo enviar', 'Revisa tu conexión e inténtalo de nuevo.');
      },
    });
  }

  openLiveWallFromGuest(): void {
    const ev = this.eventData();
    const token = ev?.qrToken || this.displayEventCode() || 'live';
    window.open(`/live-wall/${token}`, '_blank');
  }

  openGalleryFromGuest(): void {
    const ev = this.eventData();
    const token = ev?.galleryToken || ev?.qrToken || this.displayEventCode() || '';
    window.open(`/gallery/${token}`, '_blank');
  }
}
