import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RealtimeChannel } from '@supabase/supabase-js';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { STATUSES } from '../../shared/utils/audit-labels';
import { PageHeaderComponent } from '../../shared/ui/page-header/page-header.component';
import { ToastService } from '../../shared/services/toast.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state/empty-state.component';
import { ApertureComponent } from '../../shared/ui/aperture/aperture.component';
import {
  ModerationEventDto,
  ModerationPhotoDto,
  ModerationService,
  ModerationStatus,
} from './services/moderation.service';

@Component({
  selector: 'app-moderation-page',
  standalone: true,
  imports: [IconComponent, PageHeaderComponent, DatePipe, EmptyStateComponent, ApertureComponent],
  templateUrl: './moderation.page.html',
})
export class ModerationPage implements OnInit, OnDestroy {
  private readonly _service = inject(ModerationService);
  private readonly _toast = inject(ToastService);
  private channel: RealtimeChannel | null = null;

  protected readonly statusLabel = STATUSES;
  protected readonly events = signal<ModerationEventDto[]>([]);
  protected readonly selectedEventId = signal<string | null>(null);
  protected readonly tab = signal<ModerationStatus>('PENDING_REVIEW');
  protected readonly photos = signal<ModerationPhotoDto[]>([]);
  protected readonly isLoading = signal(false);
  protected readonly busyIds = signal<Set<string>>(new Set());
  protected readonly preview = signal<ModerationPhotoDto | null>(null);

  protected readonly selectedEvent = computed(
    () => this.events().find((e) => e.id === this.selectedEventId()) ?? null
  );

  protected readonly tabs: { id: ModerationStatus; label: string }[] = [
    { id: 'PENDING_REVIEW', label: 'Pendientes' },
    { id: 'APPROVED', label: 'Aprobadas' },
    { id: 'REJECTED', label: 'Rechazadas' },
  ];

  async ngOnInit(): Promise<void> {
    try {
      const events = await this._service.loadEvents();
      this.events.set(events);
      const first = events.find((e) => e.status === 'ACTIVE') ?? events[0];
      if (first) await this.selectEvent(first.id);
    } catch (err: any) {
      this._toast.error('Moderación', err?.message || 'No se pudieron cargar los eventos.');
    }
  }

  ngOnDestroy(): void {
    if (this.channel) this._service.unsubscribe(this.channel);
  }

  async selectEvent(eventId: string): Promise<void> {
    this.selectedEventId.set(eventId);
    if (this.channel) this._service.unsubscribe(this.channel);
    this.channel = this._service.subscribe(eventId, (row, type) => this.onRealtime(row, type));
    await this.reload();
  }

  async setTab(tab: ModerationStatus): Promise<void> {
    this.tab.set(tab);
    await this.reload();
  }

  async reload(): Promise<void> {
    const eventId = this.selectedEventId();
    if (!eventId) return;
    this.isLoading.set(true);
    try {
      this.photos.set(await this._service.loadPhotos(eventId, this.tab()));
    } catch (err: any) {
      this._toast.error('Moderación', err?.message || 'No se pudieron cargar las fotos.');
    } finally {
      this.isLoading.set(false);
    }
  }

  async moderate(ids: string[], status: ModerationStatus): Promise<void> {
    if (!ids.length) return;
    this.busyIds.update((s) => new Set([...s, ...ids]));
    try {
      await this._service.setStatus(ids, status);
      // Sale de la pestaña actual de inmediato; Realtime confirma el cambio.
      this.photos.update((list) => list.filter((p) => !ids.includes(p.id)));
      if (this.preview() && ids.includes(this.preview()!.id)) this.preview.set(null);
    } catch (err: any) {
      this._toast.error('No se pudo moderar', err?.message || 'Intenta de nuevo.');
    } finally {
      this.busyIds.update((s) => new Set([...s].filter((id) => !ids.includes(id))));
    }
  }

  approveAll(): void {
    this.moderate(
      this.photos().map((p) => p.id),
      'APPROVED'
    );
  }

  async toggleModeration(): Promise<void> {
    const ev = this.selectedEvent();
    if (!ev) return;
    const enabled = !ev.moderationEnabled;
    try {
      await this._service.setModeration(ev.id, enabled);
      this.events.update((list) => list.map((e) => (e.id === ev.id ? { ...e, moderationEnabled: enabled } : e)));
      this._toast.success(
        'Moderación',
        enabled ? 'Las nuevas fotos esperarán tu aprobación.' : 'Las nuevas fotos se publican directamente en el muro.'
      );
    } catch (err: any) {
      this._toast.error('Moderación', err?.message || 'No se pudo cambiar la configuración.');
    }
  }

  isBusy(id: string): boolean {
    return this.busyIds().has(id);
  }

  onEventSelectChange(event: Event): void {
    this.selectEvent((event.target as HTMLSelectElement).value);
  }

  private onRealtime(row: any, type: string): void {
    if (!row?.id) return;
    const inList = this.photos().some((p) => p.id === row.id);

    if (type === 'DELETE' || row.status !== this.tab()) {
      if (inList) this.photos.update((list) => list.filter((p) => p.id !== row.id));
      return;
    }
    if (!inList) {
      const mapped = this._service.mapRow(row);
      this.photos.update((list) =>
        this.tab() === 'PENDING_REVIEW' ? [...list, mapped] : [mapped, ...list]
      );
    }
  }
}
