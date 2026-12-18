// Recuperación de contraseña del equipo: enlace generado por el dueño (sin correo),
// elegir la clave nueva, enlace de un solo uso y pedido por correo desde el login.
import { admin, clientAs, eventually, loadRun, newPassword, saveRun } from '../lib/backend';
import { expect, loginUI, pageWith, test } from '../lib/ui';

test('el dueño genera un enlace y el operador elige una contraseña nueva', async ({ superPage: page, browser }) => {
  const run = loadRun();
  const op = run.operator;

  await page.goto('/dashboard/users');
  await page.getByRole('button', { name: `Acciones de ${op.fullName}` }).click();
  await page.getByRole('button', { name: 'Enlace para nueva contraseña' }).click();
  const dialog = page.getByRole('dialog', { name: 'Enlace para nueva contraseña' });
  await expect(dialog).toBeVisible();
  const link = await dialog.getByLabel('Enlace de recuperación').inputValue();
  expect(link).toMatch(/\/restablecer\?token_hash=[^&]+&type=recovery$/);
  await expect(dialog.getByRole('link', { name: 'Enviar por WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=/);

  // Queda en la bitácora.
  await eventually(async () => {
    const { data } = await admin.from('audit_logs').select('id').eq('action', 'PASSWORD_LINK').ilike('details', `%${op.email}%`);
    return (data?.length ?? 0) > 0;
  }, 'bitácora del enlace');

  // El operador abre el enlace en su propio navegador (sin sesión).
  const fresh = await pageWith(browser);
  await fresh.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(fresh.getByRole('heading', { name: 'Nueva contraseña' })).toBeVisible();
  await expect(fresh.getByText(op.email)).toBeVisible();
  expect(new URL(fresh.url()).search).toBe(''); // el token sale de la barra de direcciones

  const nueva = newPassword();
  await fresh.getByLabel('Nueva contraseña').fill(nueva);
  await fresh.getByLabel('Repetir contraseña').fill(nueva);
  await fresh.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(fresh.getByRole('heading', { name: 'Contraseña actualizada', level: 1 })).toBeVisible();

  // Entra con la nueva; la vieja ya no sirve.
  await loginUI(fresh, op.email, nueva);
  await expect(clientAs({ email: op.email, password: op.password })).rejects.toThrow();
  saveRun({ ...run, operator: { ...op, password: nueva } });
  await fresh.context().close();

  // El mismo enlace no sirve dos veces.
  const again = await pageWith(browser);
  await again.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(again.getByRole('heading', { name: 'El enlace ya no sirve' })).toBeVisible();
  await again.context().close();
});

test('"¿Olvidaste tu contraseña?" pide el correo y no revela si la cuenta existe', async ({ browser }) => {
  const page = await pageWith(browser);
  await page.goto('/login');
  await page.getByRole('link', { name: '¿Olvidaste tu contraseña?' }).click();
  await expect(page.getByRole('heading', { name: 'Recuperar contraseña' })).toBeVisible();

  // Un correo que no existe da la misma respuesta que uno real.
  const recover = page.waitForResponse((r) => r.url().includes('/auth/v1/recover'));
  await page.getByPlaceholder('tu@correo.com').fill('nadie-e2e@gocam360.test');
  await page.getByRole('button', { name: 'Enviar enlace' }).click();
  expect((await recover).status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Revisa tu correo' })).toBeVisible();
  await page.context().close();
});

test('un enlace inventado o vencido muestra cómo pedir otro', async ({ browser }) => {
  const page = await pageWith(browser);
  await page.goto('/restablecer?token_hash=0000inventado&type=recovery');
  await expect(page.getByRole('heading', { name: 'El enlace ya no sirve' })).toBeVisible();
  await page.getByRole('link', { name: 'Pedir otro enlace' }).click();
  await expect(page).toHaveURL(/\/recuperar$/);
  await page.context().close();
});

test('solo el dueño puede generar enlaces', async () => {
  const run = loadRun();
  const op = await clientAs(run.operator);
  const { error } = await op.functions.invoke('admin-recovery-link', {
    body: { userId: run.superAdmin.id, origin: 'http://localhost:4201' },
  });
  expect(error).toBeTruthy();
  expect((error as { context?: Response }).context?.status).toBe(403);
});
