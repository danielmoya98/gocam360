import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { SetupPage } from './setup.page';
import { AuthService } from '../../entities/session/auth.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { FakeSupabase } from '../../../testing/fake-supabase';

describe('SetupPage', () => {
  let fake: FakeSupabase;
  const navigate = vi.fn();

  function submit(companyName: string): void {
    const page = TestBed.createComponent(SetupPage).componentInstance as any;
    page.companyName.set(companyName);
    page.name.set('Ana');
    page.email.set('ana@negocio.test');
    page.password.set('clave-de-prueba');
    page.onSetupSubmit();
  }

  beforeEach(() => {
    navigate.mockReset();
    fake = new FakeSupabase();
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: fake },
        { provide: Router, useValue: { navigate } },
        { provide: AuthService, useValue: { isLoading: () => false, createFirstAdmin: () => of({}) } },
      ],
    });
  });

  it('guarda el nombre del negocio como marca y conserva el resto', async () => {
    fake.onRpc('get_public_branding', { data: { name: 'gocam360', tagline: 'Lema', primary_color: '#112233' } });
    fake.onTable('system_settings', { data: { brand_name: 'Fotos Ana' } });
    submit('  Fotos Ana ');
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(['/dashboard']));

    const [call] = fake.callsTo('table', 'system_settings');
    expect(FakeSupabase.chainArgs(call, 'update')?.[0]).toMatchObject({
      brand_name: 'Fotos Ana', brand_tagline: 'Lema', brand_primary_color: '#112233',
    });
  });

  it('sin nombre de negocio no toca la marca', async () => {
    submit('   ');
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(fake.callsTo('table', 'system_settings')).toHaveLength(0);
  });

  it('si la marca no se guarda, igual entra al panel', async () => {
    fake.onTable('system_settings', { error: { message: 'permission denied' } });
    submit('Fotos Ana');
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(['/dashboard']));
  });
});
