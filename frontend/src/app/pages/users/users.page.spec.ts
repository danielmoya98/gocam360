import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../entities/session/auth.service';
import { UsersPage } from './users.page';
import { UsersService } from './services/users.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { FakeSupabase } from '../../../testing/fake-supabase';

describe('UsersPage Component Unit Tests', () => {
  let component: UsersPage;
  let fixture: ComponentFixture<UsersPage>;
  let fake: FakeSupabase;

  const mockAdmins = [
    {
      id: 'usr-1',
      full_name: 'Gabriel SuperAdmin',
      email: 'gabriel@gocam360.io',
      role: 'SUPER_ADMIN',
      status: true,
      last_login_at: '2026-08-10T12:00:00Z',
      created_at: '2026-08-01T10:00:00Z',
    },
    {
      id: 'usr-2',
      full_name: 'Sofía Admin',
      email: 'sofia@gocam360.io',
      role: 'ADMIN',
      status: true,
      last_login_at: '2026-08-11T15:00:00Z',
      created_at: '2026-08-02T11:00:00Z',
    },
    {
      id: 'usr-3',
      full_name: 'Diego Inactivo',
      email: 'diego@gocam360.io',
      role: 'ADMIN',
      status: false,
      last_login_at: null,
      created_at: '2026-08-03T09:00:00Z',
    },
  ];

  beforeEach(async () => {
    fake = new FakeSupabase();
    localStorage.clear();
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [UsersPage],
      providers: [
        UsersService,
        { provide: SupabaseService, useValue: fake },
        { provide: AuthService, useValue: { currentUser: signal(null) } },
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(UsersPage);
    component = fixture.componentInstance;
  });

  /** Primer render (ngOnInit → findAll) y espera a que la consulta resuelva. */
  async function init() {
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();
  }

  it('should create the component and fetch users on init', async () => {
    fake.onTable('users', { data: mockAdmins });
    await init();

    expect(fake.callsTo('table', 'users').length).toBe(1);
    expect(component).toBeTruthy();
    expect((component as any).totalAdminsCount()).toBe(3);
    expect((component as any).activeAdminsCount()).toBe(2);
    expect((component as any).inactiveAdminsCount()).toBe(1);
    expect((component as any).superAdminsCount()).toBe(1);
  });

  it('should filter admins reactively by search query', async () => {
    fake.onTable('users', { data: mockAdmins });
    await init();

    (component as any).onSearchInput('Sofía');
    await fixture.whenStable();

    const filtered = (component as any).filteredAdmins();
    expect(filtered.length).toBe(1);
    expect(filtered[0].fullName).toBe('Sofía Admin');
  });

  it('should filter admins by status (ACTIVE / INACTIVE)', async () => {
    fake.onTable('users', { data: mockAdmins });
    await init();

    (component as any).setStatusFilter('INACTIVE');
    await fixture.whenStable();

    let filtered = (component as any).filteredAdmins();
    expect(filtered.length).toBe(1);
    expect(filtered[0].email).toBe('diego@gocam360.io');

    (component as any).setStatusFilter('ACTIVE');
    await fixture.whenStable();

    filtered = (component as any).filteredAdmins();
    expect(filtered.length).toBe(2);
  });

  it('should filter admins by role (SUPER_ADMIN / ADMIN)', async () => {
    fake.onTable('users', { data: mockAdmins });
    await init();

    (component as any).setRoleFilter('SUPER_ADMIN');
    await fixture.whenStable();

    const filtered = (component as any).filteredAdmins();
    expect(filtered.length).toBe(1);
    expect(filtered[0].email).toBe('gabriel@gocam360.io'); // el servicio normaliza SUPER_ADMIN → SUPERADMIN
  });

  it('should handle select all and bulk delete selections', async () => {
    fake.onTable('users', { data: mockAdmins });
    await init();

    expect((component as any).isAllSelected()).toBe(false);

    (component as any).toggleSelectAll();
    expect((component as any).selectedAdminIds().length).toBe(3);
    expect((component as any).isAllSelected()).toBe(true);

    (component as any).toggleSelectAdmin('usr-1');
    expect((component as any).selectedAdminIds().length).toBe(2);
  });

  it('should handle API error state gracefully', async () => {
    fake.onTable('users', { error: { message: 'Internal Server Error' } });
    await init();

    expect((component as any).hasError()).toBe(true);
    expect((component as any).isLoading()).toBe(false);
  });
});
