import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { UsersService } from './users.service';
import { SupabaseService } from '../../../core/services/supabase.service';
import { FakeSupabase } from '../../../../testing/fake-supabase';

describe('UsersService (Supabase)', () => {
  let service: UsersService;
  let fake: FakeSupabase;

  const rows = [
    {
      id: '11111111-1111-4111-a111-111111111111',
      full_name: 'Gabriel Dueño',
      email: 'gabriel@gocam360.test',
      role: 'SUPER_ADMIN',
      status: true,
      last_login_at: '2026-08-10T12:00:00Z',
      created_at: '2026-08-01T10:00:00Z',
    },
    {
      id: '22222222-2222-4222-a222-222222222222',
      full_name: 'Sofía Operadora',
      email: 'sofia@gocam360.test',
      role: 'ADMIN',
      status: false,
      last_login_at: null,
      created_at: '2026-08-02T11:00:00Z',
    },
  ];

  beforeEach(() => {
    fake = new FakeSupabase();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [UsersService, { provide: SupabaseService, useValue: fake }],
    });
    service = TestBed.inject(UsersService);
  });

  it('lista public.users ordenados por fecha y normaliza el rol', async () => {
    fake.onTable('users', { data: rows });

    const users = await firstValueFrom(service.findAll());

    const call = fake.callsTo('table', 'users')[0];
    expect(FakeSupabase.chainArgs(call, 'select')).toEqual(['*']);
    expect(FakeSupabase.chainArgs(call, 'order')).toEqual(['created_at', { ascending: false }]);
    expect(users.map((u) => u.role)).toEqual(['SUPERADMIN', 'ADMIN']);
    expect(users[0].fullName).toBe('Gabriel Dueño');
    expect(users[1].status).toBe(false);
    expect(service.users()?.length).toBe(2);
  });

  it('usa la caché salvo que se pida refrescar', async () => {
    fake.onTable('users', { data: rows }, { sticky: true });

    await firstValueFrom(service.findAll());
    await firstValueFrom(service.findAll());
    expect(fake.callsTo('table', 'users').length).toBe(1);

    await firstValueFrom(service.findAll(true));
    expect(fake.callsTo('table', 'users').length).toBe(2);
  });

  it('propaga el error de la base', async () => {
    fake.onTable('users', { error: { message: 'permission denied for table users' } });

    await expect(firstValueFrom(service.findAll())).rejects.toThrow('permission denied');
  });

  it('crea operadores con la RPC create_operator_user (rol SQL)', async () => {
    fake.onTable('users', { data: [] });
    await firstValueFrom(service.findAll());
    fake.onRpc('create_operator_user', { data: { ...rows[1], status: true } });

    const created = await firstValueFrom(
      service.create({ fullName: '  Sofía Operadora ', email: ' sofia@gocam360.test ', password: 'secreta123', role: 'ADMIN' }),
    );

    expect(fake.callsTo('rpc', 'create_operator_user')[0].args).toEqual({
      p_email: 'sofia@gocam360.test',
      p_password: 'secreta123',
      p_full_name: 'Sofía Operadora',
      p_role: 'ADMIN',
    });
    expect(created.id).toBe(rows[1].id);
    expect(service.users()?.[0].id).toBe(rows[1].id);
    // Sin status=false no hace un UPDATE extra.
    expect(fake.callsTo('table', 'users').length).toBe(1);
  });

  it('desactiva al operador recién creado si se pidió inactivo', async () => {
    fake.onRpc('create_operator_user', { data: { ...rows[1], status: true } });

    const created = await firstValueFrom(
      service.create({ fullName: 'Sofía', email: 'sofia@gocam360.test', password: 'secreta123', role: 'SUPERADMIN', status: false }),
    );

    expect(fake.callsTo('rpc', 'create_operator_user')[0].args?.['p_role']).toBe('SUPER_ADMIN');
    const update = fake.callsTo('table', 'users')[0];
    expect(FakeSupabase.chainArgs(update, 'update')).toEqual([{ status: false }]);
    expect(FakeSupabase.chainArgs(update, 'eq')).toEqual(['id', rows[1].id]);
    expect(created.status).toBe(false);
  });

  it('actualiza con admin_update_user y solo manda contraseñas de 8+ caracteres', async () => {
    fake.onTable('users', { data: rows });
    await firstValueFrom(service.findAll());
    fake.onRpc('admin_update_user', { data: { ...rows[1], full_name: 'Sofía R.' } }, { sticky: true });

    await firstValueFrom(service.update(rows[1].id, { fullName: ' Sofía R. ', status: true, password: 'corta' }));
    expect(fake.callsTo('rpc', 'admin_update_user')[0].args).toEqual({
      p_user_id: rows[1].id,
      p_full_name: 'Sofía R.',
      p_role: null,
      p_status: true,
      p_password: null,
    });
    expect(service.users()?.find((u) => u.id === rows[1].id)?.fullName).toBe('Sofía R.');

    await firstValueFrom(service.update(rows[1].id, { role: 'SUPERADMIN', password: 'larga1234' }));
    const second = fake.callsTo('rpc', 'admin_update_user')[1].args;
    expect(second?.['p_role']).toBe('SUPER_ADMIN');
    expect(second?.['p_password']).toBe('larga1234');
  });

  it('elimina uno o varios con admin_delete_user y actualiza la lista', async () => {
    fake.onTable('users', { data: rows });
    await firstValueFrom(service.findAll());
    fake.onRpc('admin_delete_user', { data: null }, { sticky: true });

    await firstValueFrom(service.remove(rows[0].id));
    expect(service.users()?.map((u) => u.id)).toEqual([rows[1].id]);

    const res = await firstValueFrom(service.bulkRemove([rows[1].id, 'otro']));
    expect(res).toEqual({ deleted: [rows[1].id, 'otro'], failed: [] });
    expect(fake.callsTo('rpc', 'admin_delete_user').map((c) => c.args?.['p_user_id'])).toEqual([
      rows[0].id,
      rows[1].id,
      'otro',
    ]);
    expect(service.users()).toEqual([]);
  });

  it('la eliminación masiva sigue después de un error y lo informa', async () => {
    fake.onRpc('admin_delete_user', { data: null });
    fake.onRpc('admin_delete_user', { error: { message: 'Ana tiene 1 evento(s) pendiente(s) o en curso' } });
    fake.onRpc('admin_delete_user', { data: null });

    const res = await firstValueFrom(service.bulkRemove(['a', 'b', 'c']));
    expect(res.deleted).toEqual(['a', 'c']);
    expect(res.failed).toEqual([{ id: 'b', message: 'Ana tiene 1 evento(s) pendiente(s) o en curso' }]);
    expect(fake.callsTo('rpc', 'admin_delete_user').length).toBe(3);
  });
});
