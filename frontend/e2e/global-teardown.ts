// Después de la suite: borra lo que crearon las pruebas (eventos "E2E …" con
// sus fotos, marcos e invitados), procesa la cola de purga para que Storage
// quede limpio y elimina los usuarios de prueba. E2E_KEEP=1 lo deja todo.
import { existsSync } from 'node:fs';
import { E2E_PREFIX, admin, clientAs, loadRun } from './lib/backend';
import { env, statePath } from './lib/env';

export default async function globalTeardown(): Promise<void> {
  if (process.env['E2E_KEEP'] === '1' || !existsSync(statePath('run.json'))) return;
  const run = loadRun();
  const log = (msg: string) => console.log(`[teardown] ${msg}`);

  // Marca blanca: si una prueba falló a mitad de camino, se deja como estaba.
  const branding = run['brandingBackup'] as Record<string, unknown> | undefined;
  if (branding) await admin.from('system_settings').update(branding).eq('id', 'global_config');

  const { data: events } = await admin.from('events').select('id').like('name', `${E2E_PREFIX} %`);
  const ids = (events ?? []).map((e) => e.id as string);
  if (ids.length) {
    await admin.from('event_frames').delete().in('event_id', ids);
    const { error } = await admin.from('events').delete().in('id', ids);
    log(error ? `eventos: ${error.message}` : `${ids.length} evento(s) borrados`);
  }
  await admin.from('frames').delete().in('created_by', [run.superAdmin.id, run.operator.id]);
  await admin.from('frames').delete().like('name', `${E2E_PREFIX}%`);
  // Invitados de prueba y sus sesiones anónimas (si no, las borra el cron a los 30 días).
  const { data: guests } = await admin.from('guests').select('auth_uid').like('name', `${E2E_PREFIX} %`);
  await admin.from('guests').delete().like('name', `${E2E_PREFIX} %`);
  for (const g of guests ?? []) if (g.auth_uid) await admin.auth.admin.deleteUser(g.auth_uid as string);
  // Visitantes que abrieron la página de invitado sin unirse: sesión anónima sin invitado.
  const startedAt = typeof run['startedAt'] === 'string' ? run['startedAt'] : null;
  if (startedAt) {
    const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
    const { data: bound } = await admin.from('guests').select('auth_uid').not('auth_uid', 'is', null);
    const keep = new Set((bound ?? []).map((g) => g.auth_uid as string));
    for (const u of list?.users ?? []) {
      if (u.is_anonymous && u.created_at >= startedAt && !keep.has(u.id)) await admin.auth.admin.deleteUser(u.id);
    }
  }
  await admin.from('crm_leads').delete().like('name', `${E2E_PREFIX} %`);

  // Borra ya los archivos (si no, lo hace el cron de las 04:00).
  try {
    const c = await clientAs(run.superAdmin);
    const { data: session } = await c.auth.getSession();
    const res = await fetch(`${env.supabaseUrl}/functions/v1/cloudinary-purge`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.session?.access_token}`, apikey: env.anonKey, 'Content-Type': 'application/json' },
      body: '{}',
    });
    log(`purga de archivos: HTTP ${res.status}`);
  } catch (e) {
    log(`purga de archivos no disponible: ${String(e)}`);
  }

  // Usuarios de este run y de runs anteriores que quedaron (E2E_KEEP=1 o cortes).
  const { data: staff } = await admin.from('users').select('id').like('email', 'e2e-%@gocam360.test');
  const userIds = new Set([run.superAdmin.id, run.operator.id, ...(staff ?? []).map((u) => u.id as string)]);
  await admin.from('frames').delete().in('created_by', [...userIds]);
  for (const id of userIds) {
    await admin.from('users').delete().eq('id', id);
    await admin.auth.admin.deleteUser(id);
  }
  log(`${userIds.size} usuario(s) de prueba eliminados`);
}
