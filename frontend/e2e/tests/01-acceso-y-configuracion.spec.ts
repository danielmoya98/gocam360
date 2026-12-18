// Configuración: login, primer admin, operadores y marca blanca.
import { admin, anonClient, clientAs, eventually, loadRun, newPassword, one, remember } from '../lib/backend';
import { expect, expectToast, loginUI, test } from '../lib/ui';

test.describe('Acceso', () => {
  test('el login rechaza una contraseña incorrecta y acepta la correcta', async ({ page }) => {
    const { superAdmin } = loadRun();
    await page.goto('/login');
    await page.getByPlaceholder('usuario@gocam360.io').fill(superAdmin.email);
    await page.getByPlaceholder('••••••••').fill('incorrecta-123');
    await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.waitForTimeout(1500);
    await expect(page).toHaveURL(/\/login/);

    await loginUI(page, superAdmin.email, superAdmin.password);
    await expect(page.getByRole('heading', { name: 'Resumen', exact: true })).toBeVisible();
  });

  test('el alta del primer admin queda cerrada cuando ya existe un SUPER_ADMIN', async () => {
    const { error } = await anonClient().rpc('setup_first_admin', {
      p_email: 'intruso@gocam360.test',
      p_password: newPassword(),
      p_full_name: 'Intruso',
      p_company_name: 'Intrusa SRL',
    });
    expect(error, 'setup_first_admin debería negarse').not.toBeNull();
    expect(await one('users', { email: 'intruso@gocam360.test' })).toBeNull();
  });

  test('un operador no ve la gestión de usuarios ni la auditoría', async ({ operatorPage: page }) => {
    await page.goto('/dashboard/users');
    await expect(page).not.toHaveURL(/\/dashboard\/users/);
    await page.goto('/dashboard/audit-logs');
    await expect(page).not.toHaveURL(/\/dashboard\/audit-logs/);
    // Y la base tampoco se lo da aunque lo pida directo.
    const c = await clientAs(loadRun().operator);
    const { data } = await c.from('audit_logs').select('id').limit(1);
    expect(data ?? []).toHaveLength(0);
  });
});

test.describe('Operadores', () => {
  test('el dueño crea, edita y elimina un operador desde el panel', async ({ superPage: page }) => {
    const { runId } = loadRun();
    const name = `E2E Operador UI ${runId}`;
    const password = newPassword();

    await page.goto('/dashboard/users');
    await page.getByRole('button', { name: 'Nuevo Administrador' }).click();
    await page.getByPlaceholder('Ej. Mathew Gulgowski').fill(name);
    const emailInput = page.getByPlaceholder('mathew.gulgowski@gocam.com');
    const email = `e2e-ui-${runId}@gocam360.test`;
    await emailInput.fill(email);

    // Sin contraseña no se crea (antes ponía una clave fija conocida).
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expectToast(page, 'Falta la contraseña');
    expect(await one('users', { email })).toBeNull();

    await page.getByPlaceholder('••••••••').fill(password);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expectToast(page, 'Administrador Creado');

    const row = await eventually(() => one('users', { email }), 'operador en public.users');
    expect(row['role']).toBe('ADMIN');
    expect(row['status']).toBe(true);
    // Entra con su contraseña y su perfil dice ADMIN.
    const c = await clientAs({ email, password });
    const { data: me } = await c.from('users').select('role').eq('id', row['id']).single();
    expect(me?.role).toBe('ADMIN');

    // Desactivar desde el panel → ya no puede usar el panel.
    await page.locator('app-search-input input').fill(email);
    await page.getByRole('button', { name: `Acciones de ${name}` }).first().click();
    await page.getByRole('button', { name: 'Editar Cuenta' }).click();
    await page.locator('#statusCheck').uncheck();
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await eventually(async () => (await one('users', { email }))?.['status'] === false, 'operador desactivado');

    // Eliminar desde el panel (RPC admin_delete_user): desaparece también de auth.
    await page.getByRole('button', { name: `Acciones de ${name}` }).first().click();
    await page.getByRole('button', { name: /Eliminar/ }).first().click();
    await page.getByRole('button', { name: 'Confirmar Eliminación' }).click();
    await eventually(async () => (await one('users', { email })) === null, 'operador eliminado');
    const { data: authUser } = await admin.auth.admin.getUserById(row['id']);
    expect(authUser.user).toBeNull();
  });
});

test.describe('Marca blanca', () => {
  test('el dueño cambia nombre y color y se ve en la página pública', async ({ superPage: page, browser }) => {
    const backup = await one('system_settings', { id: 'global_config' });
    const fields = ['brand_name', 'brand_tagline', 'brand_primary_color', 'brand_footer_text'] as const;
    remember('brandingBackup', Object.fromEntries(fields.map((f) => [f, backup?.[f] ?? null])));

    const { runId } = loadRun();
    const brand = `Cabina ${runId}`;
    await page.goto('/dashboard/settings');
    await page.getByPlaceholder('Mi Photo Booth', { exact: true }).fill(brand);
    await page.getByPlaceholder('#6C5CFF').fill('#12A150');
    await page.getByRole('button', { name: 'Guardar marca' }).click();
    await expectToast(page, /marca|Marca/);

    const { data } = await anonClient().rpc('get_public_branding');
    const b = (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
    expect(b['name'] ?? b['brand_name']).toBe(brand);
    expect(String(b['primary_color'] ?? b['brand_primary_color']).toUpperCase()).toBe('#12A150');

    // Visitante nuevo (sin caché): ve la marca en el login.
    const ctx = await browser.newContext();
    const visitor = await ctx.newPage();
    await visitor.goto('/login');
    await expect(visitor.getByText(brand, { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await expect.poll(() => visitor.title()).toContain(brand);
    await ctx.close();

    // Volver a como estaba.
    const restore = Object.fromEntries(fields.map((f) => [f, backup?.[f] ?? null]));
    const { error } = await admin.from('system_settings').update(restore).eq('id', 'global_config');
    expect(error).toBeNull();
    remember('brandingBackup', undefined);
  });
});
