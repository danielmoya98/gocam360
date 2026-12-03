import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { PageHeaderComponent } from '../../shared/ui/page-header/page-header.component';
import { ToastService } from '../../shared/services/toast.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state/empty-state.component';
import { ApertureComponent } from '../../shared/ui/aperture/aperture.component';
import { MAX_VIDEO_BYTES, VideoEventDto, VideoItemDto, VideosService } from './services/videos.service';

interface UploadTask {
  key: string;
  name: string;
  progress: number;
  error?: string;
}

@Component({
  selector: 'app-videos-page',
  standalone: true,
  imports: [IconComponent, PageHeaderComponent, DatePipe, EmptyStateComponent, ApertureComponent],
  templateUrl: './videos.page.html',
})
export class VideosPage implements OnInit {
  private readonly _service = inject(VideosService);
  private readonly _toast = inject(ToastService);

  protected readonly events = signal<VideoEventDto[]>([]);
  protected readonly selectedEventId = signal<string | null>(null);
  protected readonly videos = signal<VideoItemDto[]>([]);
  protected readonly isLoading = signal(false);
  protected readonly uploads = signal<UploadTask[]>([]);
  protected readonly label = signal('');
  protected readonly isDragging = signal(false);
  protected readonly shareVideo = signal<VideoItemDto | null>(null);
  protected readonly playing = signal<VideoItemDto | null>(null);
  protected readonly maxMb = MAX_VIDEO_BYTES / 1048576;

  protected readonly selectedEvent = computed(
    () => this.events().find((e) => e.id === this.selectedEventId()) ?? null
  );
  protected readonly effectLabel = computed(() => {
    const fx = this.selectedEvent()?.videoEffect;
    return fx === 'SLOWMO' ? 'Cámara lenta' : fx === 'BOOMERANG' ? 'Boomerang' : 'Normal';
  });

  async ngOnInit(): Promise<void> {
    try {
      const events = await this._service.loadEvents();
      this.events.set(events);
      const first = events.find((e) => e.status === 'ACTIVE') ?? events[0];
      if (first) await this.selectEvent(first.id);
    } catch (err: any) {
      this._toast.error('Videos 360°', err?.message || 'No se pudieron cargar los eventos.');
    }
  }

  async selectEvent(eventId: string): Promise<void> {
    this.selectedEventId.set(eventId);
    await this.reload();
  }

  onEventSelectChange(event: Event): void {
    this.selectEvent((event.target as HTMLSelectElement).value);
  }

  async reload(): Promise<void> {
    const ev = this.selectedEvent();
    if (!ev) return;
    this.isLoading.set(true);
    try {
      this.videos.set(await this._service.loadVideos(ev));
    } catch (err: any) {
      this._toast.error('Videos 360°', err?.message || 'No se pudieron cargar los videos.');
    } finally {
      this.isLoading.set(false);
    }
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.uploadFiles(Array.from(input.files ?? []));
    input.value = '';
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(false);
    this.uploadFiles(Array.from(event.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('video/')));
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(true);
  }

  /** Sube de a uno (los videos pesan; en paralelo saturan el WiFi del salón). */
  async uploadFiles(files: File[]): Promise<void> {
    const ev = this.selectedEvent();
    if (!ev || files.length === 0) return;

    const tasks = files.map((f, i) => ({ key: `${Date.now()}-${i}`, name: f.name, progress: 0 }));
    this.uploads.update((list) => [...list, ...tasks]);
    const label = this.label();

    for (const [i, file] of files.entries()) {
      const key = tasks[i].key;
      try {
        const video = await this._service.upload(ev, file, label, (p) =>
          this.uploads.update((list) => list.map((t) => (t.key === key ? { ...t, progress: p } : t)))
        );
        this.videos.update((list) => [video, ...list]);
        this.uploads.update((list) => list.filter((t) => t.key !== key));
        if (files.length === 1) this.shareVideo.set(video); // QR listo para el invitado
      } catch (err: any) {
        this.uploads.update((list) =>
          list.map((t) => (t.key === key ? { ...t, error: err?.message || 'Error al subir' } : t))
        );
      }
    }
  }

  dismissUpload(key: string): void {
    this.uploads.update((list) => list.filter((t) => t.key !== key));
  }

  shareUrl(video: VideoItemDto): string {
    const ev = this.selectedEvent();
    return ev ? this._service.shareUrl(ev, video.id) : '';
  }

  qrUrl(video: VideoItemDto): string {
    return this._service.qrImageUrl(this.shareUrl(video));
  }

  async copyLink(video: VideoItemDto): Promise<void> {
    await navigator.clipboard.writeText(this.shareUrl(video));
    this._toast.success('Enlace copiado', 'Compártelo por WhatsApp o pégalo donde quieras.');
  }

  async rename(video: VideoItemDto): Promise<void> {
    const label = prompt('Nombre o mesa para este video', video.label);
    if (label === null) return;
    try {
      await this._service.rename(video.id, label);
      this.videos.update((list) => list.map((v) => (v.id === video.id ? { ...v, label: label.trim() || 'Video 360°' } : v)));
    } catch (err: any) {
      this._toast.error('Videos 360°', err?.message || 'No se pudo renombrar.');
    }
  }

  async remove(video: VideoItemDto): Promise<void> {
    if (!confirm(`¿Eliminar "${video.label}"? Se borra de la galería, del muro y de Cloudinary.`)) return;
    try {
      await this._service.remove(video.id);
      this.videos.update((list) => list.filter((v) => v.id !== video.id));
      if (this.shareVideo()?.id === video.id) this.shareVideo.set(null);
      this._toast.success('Video eliminado', 'Se quitó de la galería y del muro.');
    } catch (err: any) {
      this._toast.error('Videos 360°', err?.message || 'No se pudo eliminar.');
    }
  }

  formatDuration(seconds: number | null): string {
    if (!seconds) return '';
    const s = Math.round(seconds);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
}
