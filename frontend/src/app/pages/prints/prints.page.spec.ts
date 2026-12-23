import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { PrintsPage } from './prints.page';
import { PrintsService } from './services/prints.service';
import { EventsService } from '../events/services/events.service';
import { ToastService } from '../../shared/services/toast.service';

describe('PrintsPage en vivo', () => {
  let live: (isNew: boolean) => void;
  const oldPrint = { id: 'p1', status: 'PENDING' };
  const newPrint = { id: 'p2', status: 'PENDING' };
  const findAll = vi.fn();
  const toast = { info: vi.fn(), success: vi.fn(), error: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    // Sin forzar devuelve la copia guardada, como el servicio real.
    findAll.mockImplementation((_id: string | undefined, force: boolean) => of(force ? [newPrint, oldPrint] : [oldPrint]));
    TestBed.overrideComponent(PrintsPage, { set: { template: '', imports: [] } });
    TestBed.configureTestingModule({
      imports: [PrintsPage],
      providers: [
        {
          provide: PrintsService,
          useValue: {
            prints: signal([oldPrint]),
            findAll,
            subscribeToPrints: (cb: (isNew: boolean) => void) => ((live = cb), { unsubscribe: vi.fn() }),
          },
        },
        { provide: EventsService, useValue: { events: signal([]), findAll: () => of([]) } },
        { provide: ToastService, useValue: toast },
      ],
    });
  });

  const start = () => {
    const page = TestBed.createComponent(PrintsPage);
    page.detectChanges();
    const c = page.componentInstance as any;
    c.isSoundEnabled.set(false);
    toast.info.mockClear();
    return c;
  };

  it('un pedido nuevo avisa y aparece en la lista', () => {
    const c = start();
    c.printRequests.set([oldPrint]);
    live(true);
    expect(toast.info).toHaveBeenCalledWith('Nueva Solicitud', expect.any(String));
    expect(c.printRequests().map((p: any) => p.id)).toEqual(['p2', 'p1']);
  });

  it('un cambio de estado actualiza la lista sin avisar', () => {
    const c = start();
    live(false);
    expect(toast.info).not.toHaveBeenCalled();
    expect(findAll).toHaveBeenLastCalledWith(undefined, true);
  });
});
