import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AVAILABLE_SECTIONS, ServerService } from './server.service';
import { SupabaseService } from './supabase.service';
import { OWN_SERVER } from './storage-media.service';
import { FakeSupabase } from '../../../testing/fake-supabase';

describe('ServerService', () => {
  function setup(result: unknown) {
    const fake = new FakeSupabase();
    const invoke = vi.fn().mockResolvedValue(result);
    const double = { from: fake.from.bind(fake), rpc: fake.rpc.bind(fake), client: { functions: { invoke } } };
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: double }] });
    return { fake, invoke, service: TestBed.inject(ServerService) };
  }

  it('la sección Servidor solo existe en el servidor propio', () => {
    expect(AVAILABLE_SECTIONS.some((s) => s.id === 'server')).toBe(OWN_SERVER);
  });

  it('agrega el nombre de cada evento al espacio usado', async () => {
    const { fake, invoke, service } = setup({
      data: { bytes: 300, files: 3, truncated: false, planUsedPercent: 1, topEvents: [{ eventId: 'a', bytes: 200, files: 2 }, { eventId: 'b', bytes: 100, files: 1 }] },
      error: null,
    });
    fake.onTable('events', { data: [{ id: 'a', name: 'Boda' }] });
    const usage = await service.mediaUsage();
    expect(invoke).toHaveBeenCalledWith('media-usage', { body: {} });
    expect(usage.topEvents.map((e) => e.name)).toEqual(['Boda', null]);
  });

  it('avisa si no se pudo leer el espacio', async () => {
    const { service } = setup({ data: null, error: new Error('502') });
    await expect(service.mediaUsage()).rejects.toThrow('No se pudo leer el espacio usado');
  });
});
