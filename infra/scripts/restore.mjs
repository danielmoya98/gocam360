#!/usr/bin/env node
// Restaura gocam360 desde un respaldo del servicio `backup`.
//
//   node infra/scripts/restore.mjs                       lista los respaldos
//   node infra/scripts/restore.mjs ultimo --yes          restaura el más reciente
//   node infra/scripts/restore.mjs gocam360_2026-12-05_033000.tar --yes
//   ... --storage    además trae las fotos de la copia fuera del servidor
//
// Pasos: respaldo de seguridad del estado actual → detiene los servicios (menos
// db y backup) → roles + pg_restore → clave del Vault → reinicia db → (archivos)
// → levanta todo → migrate.mjs (migraciones nuevas y secretos de Vault).
// En un VPS nuevo: setup-env con el MISMO .env guardado, `docker compose up -d`
// una vez (para que cada servicio cree sus roles) y recién entonces restaurar.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoRoot, run, supabaseDir } from './lib.mjs';

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const target = args.find((a) => !a.startsWith('--'));
const backupsDir = join(repoRoot, 'infra', 'backups', 'db');

const compose = (...a) => {
  const res = spawnSync('docker', ['compose', ...a], { cwd: supabaseDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  if (res.status !== 0) throw new Error(`docker compose ${a.join(' ')} falló`);
  return res.stdout;
};
const inBackup = (...cmd) => run('docker', ['compose', 'exec', '-T', 'backup', ...cmd], { cwd: supabaseDir });

function listBackups() {
  const out = [];
  for (const kind of ['daily', 'weekly', 'monthly']) {
    const dir = join(backupsDir, kind);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.tar'))) {
      const st = statSync(join(dir, name));
      out.push({ kind, name, size: st.size, mtime: st.mtimeMs });
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

const backups = listBackups();
if (!target) {
  if (!backups.length) console.log('No hay respaldos en infra/backups/db. Crea uno: docker compose exec backup backup.sh');
  for (const b of backups) console.log(`${b.kind.padEnd(8)} ${b.name}  ${(b.size / 1048576).toFixed(1)} MB`);
  process.exit(0);
}

const chosen = target === 'ultimo' ? backups[0] : backups.find((b) => b.name === target);
if (!chosen) {
  console.error(`No encontré "${target}" en infra/backups/db. Lista: node infra/scripts/restore.mjs`);
  process.exit(1);
}

if (!flag('--yes')) {
  console.log(`Se va a REEMPLAZAR la base actual con ${chosen.kind}/${chosen.name}${flag('--storage') ? ' y traer los archivos de la copia externa' : ''}.`);
  console.log('Antes se guarda un respaldo del estado actual. La app queda detenida unos minutos.');
  console.log('Para continuar, repite el comando con --yes');
  process.exit(1);
}

const step = (msg) => console.log(`\n== ${msg}`);

step('Respaldo de seguridad del estado actual');
// El elegido se fija antes: la rotación del respaldo nuevo podría borrarlo.
inBackup('ln', '-f', `/backups/db/${chosen.kind}/${chosen.name}`, '/backups/restore-source.tar');
inBackup('backup.sh');

step('Deteniendo servicios (menos db y backup)');
const services = compose('config', '--services')
  .split(/\r?\n/)
  .filter((s) => s && !['db', 'backup'].includes(s));
compose('stop', ...services);

let restoreFailed = false;

try {
  step('Restaurando la base');
  inBackup('restore-db.sh', '/backups/restore-source.tar');

  step('Clave del Vault');
  const key = spawnSync('docker', ['compose', 'exec', '-T', 'backup', 'cat', '/backups/.restore/pgsodium_root.key'], {
    cwd: supabaseDir,
  });
  if (key.status !== 0 || key.stdout.length < 32) throw new Error('No se pudo leer la clave del Vault del respaldo');
  const current = spawnSync('docker', ['exec', 'supabase-db', 'cat', '/etc/postgresql-custom/pgsodium_root.key']);
  if (current.status === 0 && Buffer.compare(current.stdout, key.stdout) === 0) {
    console.log('La clave es la misma: no hace falta reiniciar la base.');
  } else {
    const tmp = mkdtempSync(join(tmpdir(), 'gocam-key-'));
    try {
      const file = join(tmp, 'pgsodium_root.key');
      writeFileSync(file, key.stdout, { mode: 0o600 });
      run('docker', ['cp', `"${file}"`, 'supabase-db:/etc/postgresql-custom/pgsodium_root.key']);
      run('docker', ['exec', '-u', 'root', 'supabase-db', 'sh', '-c',
        '"chown postgres:postgres /etc/postgresql-custom/pgsodium_root.key && chmod 640 /etc/postgresql-custom/pgsodium_root.key"']);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    compose('restart', 'db');
    console.log('Clave instalada y base reiniciada.');
  }

  if (flag('--storage')) {
    step('Fotos desde la copia externa');
    inBackup('restore-storage.sh');
  }
} catch (e) {
  // pg_restore corre en una sola transacción: si falló, la base sigue como estaba.
  console.error(`
La restauración falló: ${e.message}`);
  console.error('La base no se modificó (o quedó con el respaldo ya aplicado si falló un paso posterior).');
  console.error('Se vuelve a levantar todo. El respaldo de seguridad está en infra/backups/db/daily.');
  restoreFailed = true;
} finally {
  inBackup('rm', '-rf', '/backups/.restore', '/backups/restore-source.tar');
  step('Levantando todos los servicios');
  run('docker', ['compose', 'up', '-d'], { cwd: supabaseDir });
}
if (restoreFailed) process.exit(1);

step('Migraciones nuevas y secretos de Vault');
run('node', [`"${join(repoRoot, 'infra', 'scripts', 'migrate.mjs')}"`]);
console.log('\nRestauración terminada.');
