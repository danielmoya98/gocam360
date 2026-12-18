import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { AuditLogsService } from './audit-logs.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { FakeSupabase } from '../../../../testing/fake-supabase';

describe('AuditLogsService (Supabase)', () => {
  let service: AuditLogsService;
  let fake: FakeSupabase;

  const rows = [
    {
      id: 'log-101',
      user_id: 'usr-1',
      user_email: 'admin@gocam360.test',
      action: 'INSERT',
      entity: 'events',
      details: 'Evento creado',
      ip_address: null,
      created_at: '2026-08-12T10:00:00Z',
    },
    { id: 'log-102', user_id: null, user_email: null, action: null, entity: null, details: null, created_at: '2026-08-12T11:30:00Z' },
  ];

  beforeEach(() => {
    fake = new FakeSupabase();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [AuditLogsService, { provide: SupabaseService, useValue: fake }],
    });
    service = TestBed.inject(AuditLogsService);
  });

  it('pide la página con count exacto, orden y rango', async () => {
    fake.onTable('audit_logs', { data: rows, count: 25 });

    const res = await firstValueFrom(service.loadLogs({ page: 2, limit: 10 }));

    const call = fake.callsTo('table', 'audit_logs')[0];
    expect(FakeSupabase.chainArgs(call, 'select')).toEqual(['*', { count: 'exact' }]);
    expect(FakeSupabase.chainArgs(call, 'order')).toEqual(['created_at', { ascending: false }]);
    expect(FakeSupabase.chainArgs(call, 'range')).toEqual([10, 19]);
    expect(FakeSupabase.chainArgs(call, 'or')).toBeUndefined();
    expect(res.meta).toEqual({ total: 25, page: 2, limit: 10, totalPages: 3 });
    expect(service.logs().length).toBe(2);
    expect(service.isLoading()).toBe(false);
  });

  it('mapea filas y completa valores faltantes', async () => {
    fake.onTable('audit_logs', { data: rows, count: 2 });

    const { data } = await firstValueFrom(service.loadLogs());

    expect(data[0]).toMatchObject({ userId: 'usr-1', userEmail: 'admin@gocam360.test', action: 'INSERT', entity: 'events' });
    expect(data[1]).toMatchObject({ userEmail: 'sistema@gocam360.com', action: 'SISTEMA', entity: 'GLOBAL', details: '' });
  });

  it('busca en acción, entidad, detalle y correo', async () => {
    fake.onTable('audit_logs', { data: [], count: 0 });

    const res = await firstValueFrom(service.loadLogs({ search: '  events ' }));

    const call = fake.callsTo('table', 'audit_logs')[0];
    expect(FakeSupabase.chainArgs(call, 'or')).toEqual([
      'action.ilike.%events%,entity.ilike.%events%,details.ilike.%events%,user_email.ilike.%events%',
    ]);
    expect(res.meta.totalPages).toBe(1);
  });

  it('ante un error limpia el estado y propaga', async () => {
    fake.onTable('audit_logs', { data: rows, count: 2 });
    await firstValueFrom(service.loadLogs());
    fake.onTable('audit_logs', { error: { message: 'permission denied for table audit_logs' } });

    await expect(firstValueFrom(service.loadLogs())).rejects.toThrow('permission denied');
    expect(service.logs()).toEqual([]);
    expect(service.meta().total).toBe(0);
    expect(service.isLoading()).toBe(false);
  });
});
