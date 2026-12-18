import { computed, signal } from '@angular/core';
import { PublicEventDto, PublicFrameDto } from '../../shared/models/event.model';
import { fetchFresh, renderStripFinal, renderStripPreview, StripSlot } from '../../shared/models/photo-strip';
import { MyPhotoDto } from './services/guest-experience.service';

/** Diseño de tira: uno de los marcos de tira que el dueño subió al evento. */
export interface StripDesign {
  key: string;
  frameId: string | null;
  name: string;
  slots: StripSlot[];
  overlayUrl: string | null;
  previewUrl: string | null;
}

export type StripPhase = 'design' | 'camera' | 'pick' | 'review';

const COUNTDOWN = 3;
const MAX_SIDE = 1600;

/**
 * Lógica de la tira de fotos del invitado (vive en la página del invitado para
 * compartir sus estilos). Dos formas de llenar la tira:
 *  - ráfaga: la cámara en vivo hace una cuenta regresiva y toma las fotos seguidas;
 *  - elegir: fotos que ya subió al evento o del carrete del celular.
 * La vista previa se arma en el navegador; la tira final la arma el
 * servicio media del servidor propio o, en la nube, también el navegador (`renderFinal`).
 */
export class StripBuilder {
  readonly phase = signal<StripPhase>('design');
  readonly designKey = signal<string>('');
  readonly shots = signal<(string | null)[]>([]);
  readonly preview = signal<string>('');

  // Cámara
  readonly stream = signal<MediaStream | null>(null);
  readonly facing = signal<'user' | 'environment'>('user');
  readonly countdown = signal<number | null>(null);
  readonly flash = signal(false);
  readonly shooting = signal(false);
  readonly cameraError = signal<string | null>(null);
  private video: HTMLVideoElement | null = null;
  private cancelled = false;

  // Elegir
  readonly picked = signal<string[]>([]); // ids de "Mis fotos" en orden
  readonly loadingPick = signal(false);
  readonly pickError = signal<string | null>(null);

  /** Solo los marcos de tira que subió el dueño al evento (no hay diseño sin marco). */
  readonly designs = computed<StripDesign[]>(() =>
    this.frames()
      .filter((f) => f.layout === 'STRIP' && (f.slots?.length ?? 0) >= 2)
      .map((f) => ({
        key: f.id,
        frameId: f.id,
        name: f.name,
        slots: f.slots!,
        overlayUrl: f.overlayUrl || null,
        previewUrl: f.previewUrl || f.overlayUrl || null,
      }))
  );
  readonly design = computed(() => this.designs().find((d) => d.key === this.designKey()) ?? this.designs()[0] ?? null);
  readonly count = computed(() => this.design()?.slots.length ?? 0);
  readonly filled = computed(() => this.shots().filter(Boolean).length);
  readonly ready = computed(() => this.filled() === this.count());

  constructor(
    private readonly event: () => PublicEventDto | null,
    private readonly frames: () => PublicFrameDto[],
    private readonly accent: () => string
  ) {}

  /** Abre el armador: por defecto el primer marco de tira del evento. */
  open(): void {
    this.designKey.set(this.designs()[0]?.key ?? '');
    this.shots.set(Array(this.count()).fill(null));
    this.picked.set([]);
    this.preview.set('');
    this.phase.set('design');
  }

  close(): void {
    this.stopCamera();
    this.phase.set('design');
    this.shots.set([]);
    this.preview.set('');
  }

  selectDesign(key: string): void {
    const prev = this.shots().filter(Boolean) as string[];
    this.designKey.set(key);
    const n = this.count();
    // Conserva las fotos que ya tenía (en orden) y deja huecos si faltan
    this.shots.set(Array.from({ length: n }, (_, i) => prev[i] ?? null));
    this.picked.update((ids) => ids.slice(0, n));
    if (this.phase() === 'review') void this.refreshPreview();
  }

  async refreshPreview(): Promise<void> {
    const ev = this.event();
    const d = this.design();
    if (!d) return;
    this.preview.set(
      await renderStripPreview({
        photos: this.shots(),
        slots: d.slots,
        overlayUrl: d.overlayUrl,
        eventName: ev?.name,
        dateText: formatDate(ev?.eventDate),
        accent: this.accent(),
        width: 360,
      })
    );
  }

  /** Tira terminada (620×1844) para la nube, donde no hay servicio media que la arme. */
  async renderFinal(): Promise<string> {
    const d = this.design();
    if (!d) throw new Error('Elige un diseño de tira.');
    try {
      return await renderStripFinal({ photos: this.shots(), slots: d.slots, overlayUrl: d.overlayUrl });
    } catch {
      throw new Error('No pudimos armar tu tira. Revisa tu internet e inténtalo de nuevo.');
    }
  }

  // ---------------------------------------------------------------- Ráfaga
  async startBurst(): Promise<void> {
    this.shots.set(Array(this.count()).fill(null));
    this.phase.set('camera');
    await this.openCamera();
  }

  private async openCamera(): Promise<void> {
    this.stopTracks();
    this.cameraError.set(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      this.cameraError.set('Este navegador no permite usar la cámara aquí. Elige tus fotos en su lugar.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: this.facing(), width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      this.stream.set(stream);
    } catch {
      this.cameraError.set('No pudimos abrir la cámara. Revisa el permiso del navegador o elige tus fotos.');
    }
  }

  async flipCamera(): Promise<void> {
    this.facing.update((f) => (f === 'user' ? 'environment' : 'user'));
    await this.openCamera();
  }

  videoReady(el: HTMLVideoElement): void {
    this.video = el;
    void el.play().catch(() => undefined);
  }

  /** Cuenta regresiva y foto, una tras otra, hasta llenar la tira. */
  async shoot(): Promise<void> {
    if (this.shooting() || !this.video) return;
    this.shooting.set(true);
    this.cancelled = false;
    const shots = [...this.shots()];
    for (let i = 0; i < shots.length; i++) {
      if (shots[i]) continue;
      for (let s = COUNTDOWN; s > 0; s--) {
        this.countdown.set(s);
        await wait(900);
        if (this.cancelled) return this.endShooting();
      }
      this.countdown.set(null);
      shots[i] = this.grabFrame();
      this.shots.set([...shots]);
      this.flash.set(true);
      await wait(180);
      this.flash.set(false);
      await wait(700);
      if (this.cancelled) return this.endShooting();
    }
    this.endShooting();
    this.stopCamera();
    await this.refreshPreview();
    this.phase.set('review');
  }

  private endShooting(): void {
    this.shooting.set(false);
    this.countdown.set(null);
  }

  private grabFrame(): string {
    const v = this.video!;
    const scale = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.round(v.videoWidth * scale);
    const h = Math.round(v.videoHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    // La cámara frontal se muestra en espejo, pero la foto se guarda sin espejo
    // (como la cámara del celular): así los textos de carteles y ropa se leen bien.
    canvas.getContext('2d')!.drawImage(v, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.9);
  }

  cancelCamera(): void {
    this.cancelled = true;
    this.stopCamera();
    this.phase.set(this.filled() ? 'review' : 'design');
    if (this.filled()) void this.refreshPreview();
  }

  stopCamera(): void {
    this.cancelled = true;
    this.stopTracks();
    this.video = null;
  }

  private stopTracks(): void {
    this.stream()?.getTracks().forEach((t) => t.stop());
    this.stream.set(null);
  }

  // ---------------------------------------------------------------- Elegir
  startPick(): void {
    this.picked.set([]);
    this.shots.set(Array(this.count()).fill(null));
    this.phase.set('pick');
  }

  togglePick(photo: MyPhotoDto): void {
    this.picked.update((ids) => {
      if (ids.includes(photo.id)) return ids.filter((id) => id !== photo.id);
      if (ids.length >= this.count()) return ids;
      return [...ids, photo.id];
    });
  }

  pickIndex(id: string): number {
    return this.picked().indexOf(id) + 1;
  }

  /** Fotos del carrete del celular: llenan los huecos libres en orden. */
  async addFiles(files: FileList | null): Promise<void> {
    if (!files?.length) return;
    this.loadingPick.set(true);
    this.pickError.set(null);
    try {
      const shots = [...this.shots()];
      for (const file of Array.from(files)) {
        const slot = shots.findIndex((s) => !s);
        if (slot < 0) break;
        shots[slot] = await toJpeg(file);
      }
      this.shots.set(shots);
      if (shots.every(Boolean)) await this.toReview();
    } catch {
      this.pickError.set('No pudimos abrir una de las fotos. Prueba con otra.');
    } finally {
      this.loadingPick.set(false);
    }
  }

  /** Usa las fotos marcadas de "Mis fotos" (se descargan y se suben de nuevo para la tira). */
  async confirmPicked(myPhotos: MyPhotoDto[]): Promise<void> {
    const chosen = this.picked().map((id) => myPhotos.find((p) => p.id === id)).filter(Boolean) as MyPhotoDto[];
    this.loadingPick.set(true);
    this.pickError.set(null);
    try {
      const shots = [...this.shots()];
      for (const p of chosen) {
        const slot = shots.findIndex((s) => !s);
        if (slot < 0) break;
        const res = await fetchFresh(p.originalPath || p.storagePath);
        shots[slot] = await toJpeg(await res.blob());
      }
      this.shots.set(shots);
      await this.toReview();
    } catch {
      this.pickError.set('No pudimos descargar una de tus fotos. Revisa la conexión o elígelas del celular.');
    } finally {
      this.loadingPick.set(false);
    }
  }

  private async toReview(): Promise<void> {
    await this.refreshPreview();
    this.phase.set('review');
  }

  /** Quita una foto para volver a tomarla o elegirla. */
  clearShot(i: number): void {
    this.shots.update((s) => s.map((x, k) => (k === i ? null : x)));
    void this.refreshPreview();
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function formatDate(d?: string | Date): string {
  if (!d) return '';
  const date = typeof d === 'string' ? new Date(`${d.slice(0, 10)}T12:00:00`) : d;
  return isNaN(date.getTime()) ? '' : date.toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Archivo o blob → JPEG en data URL, con el lado mayor ≤ 1600 px. */
async function toJpeg(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.9);
}
