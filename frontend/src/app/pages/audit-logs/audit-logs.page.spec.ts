import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuditLogsPage } from './audit-logs.page';
import { AuditLogsService } from './services/audit-logs.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { FakeSupabase } from '../../../testing/fake-supabase';

describe('AuditLogsPage Component Unit Tests', () => {
  let component: AuditLogsPage;
  let fixture: ComponentFixture<AuditLogsPage>;
  let fake: FakeSupabase;

  const mockLogs = [
    {
      id: 'log-1',
      user_email: 'superadmin@gocam360.io',
      action: 'AUTH_LOGIN',
      entity: 'User',
      details: 'Inicio de sesión exitoso',
      created_at: '2026-08-12T10:00:00Z',
    },
    {
      id: 'log-2',
      user_email: 'admin@gocam360.io',
      action: 'DELETE_USER',
      entity: 'User',
      details: 'Eliminación del administrador Carlos',
      created_at: '2026-08-12T11:00:00Z',
    },
    {
      id: 'log-3',
      user_email: 'operator@gocam360.io',
      action: 'UPDATE_EVENT',
      entity: 'Event',
      details: 'Actualización del evento L\'Oréal 360°',
      created_at: '2026-08-12T12:00:00Z',
    },
  ];

  beforeEach(async () => {
    fake = new FakeSupabase();
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [AuditLogsPage],
      providers: [
        AuditLogsService,
        { provide: SupabaseService, useValue: fake },
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AuditLogsPage);
    component = fixture.componentInstance;
  });

  const settle = async () => {
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();
  };

  it('should create the component and load logs on init', async () => {
    fake.onTable('audit_logs', { data: mockLogs, count: 3 });
    fixture.detectChanges();
    await settle();

    expect(fake.callsTo('table', 'audit_logs').length).toBe(1);
    expect(component).toBeTruthy();
    expect((component as any).filteredLogs().length).toBe(3);
    expect((component as any).paginatedLogs().length).toBe(3);
  });

  it('should filter logs by query reactively using computed signal', async () => {
    fake.onTable('audit_logs', { data: mockLogs, count: 3 });
    fixture.detectChanges();
    await settle();

    fake.onTable('audit_logs', { data: [mockLogs[1]], count: 1 });
    (component as any).onSearchChange('DELETE');
    await settle();

    const search = fake.callsTo('table', 'audit_logs')[1];
    expect(FakeSupabase.chainArgs(search, 'or')?.[0]).toContain('action.ilike.%DELETE%');

    const filtered = (component as any).filteredLogs();
    expect(filtered.length).toBe(1);
    expect(filtered[0].action).toBe('DELETE_USER');
  });

  it('should clear search filter on clearSearch() and trigger fresh load', async () => {
    fake.onTable('audit_logs', { data: mockLogs, count: 3 }, { sticky: true });
    fixture.detectChanges();
    await settle();

    (component as any).clearSearch();
    await settle();

    expect(fake.callsTo('table', 'audit_logs').length).toBe(2);
    expect((component as any).filteredLogs().length).toBe(3);
    expect((component as any).filterQuery()).toBe('');
  });

  it('should handle pagination math correctly with computed totalPages', async () => {
    fake.onTable('audit_logs', { data: mockLogs, count: 25 });
    fixture.detectChanges();
    await settle();

    expect((component as any).totalPages()).toBe(3);
  });
});
