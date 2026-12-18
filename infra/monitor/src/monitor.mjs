// Monitor del servidor de gocam360: cada minuto mide el VPS (CPU, RAM, disco,
// carga, tiempo encendido) y cada contenedor del stack (estado, salud, CPU, RAM,
// reinicios), lo guarda en public.system_metrics y avisa a los SUPER_ADMIN cuando
// algo se rompe. Sin dependencias: lee /proc, statfs y el socket de Docker (solo GET).
import { readFileSync, readdirSync, statSync, statfsSync } from 'node:fs';
import { request } from 'node:http';
import { hostname } from 'node:os';
import { join } from 'node:path';

const cfg = {
  restUrl: (process.env.REST_URL || 'http://rest:3000').replace(/\/$/, ''),
  serviceKey: process.env.SERVICE_ROLE_KEY || '',
  intervalMs: Math.max(15, Number(process.env.MONITOR_INTERVAL_SECONDS || 60)) * 1000,
  dockerSocket: process.env.DOCKER_SOCKET || '/var/run/docker.sock',
  project: process.env.COMPOSE_PROJECT || '',
  backupsDir: process.env.BACKUPS_DIR || '/backups',
  memAlert: Number(process.env.MEM_ALERT_PERCENT || 90),
  cpuAlert: Number(process.env.CPU_ALERT_PERCENT || 90),
  webhook: process.env.ALERT_WEBHOOK_URL || '',
};
if (!cfg.serviceKey) {
  console.error('Falta SERVICE_ROLE_KEY');
  process.exit(1);
}

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------------------------------------------------------------------------
// Host (/proc del contenedor = kernel del VPS)
// ---------------------------------------------------------------------------
function cpuTimes() {
  const lines = readFileSync('/proc/stat', 'utf8').split('\n');
  const f = lines[0].trim().split(/\s+/).slice(1).map(Number);
  const idle = f[3] + (f[4] || 0);
  const total = f.slice(0, 8).reduce((a, b) => a + b, 0);
  return { idle, total, cores: lines.filter((l) => /^cpu\d+ /.test(l)).length };
}

function meminfo() {
  const m = {};
  for (const line of readFileSync('/proc/meminfo', 'utf8').split('\n')) {
    const r = /^(\w+):\s+(\d+)/.exec(line);
    if (r) m[r[1]] = Number(r[2]) * 1024;
  }
  return m;
}

function dirBytes(dir) {
  let total = 0;
  let files = 0;
  try {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const s = statSync(p);
      if (s.isDirectory()) {
        const sub = dirBytes(p);
        total += sub.bytes;
        files += sub.files;
      } else {
        total += s.size;
        files++;
      }
    }
  } catch {
    /* carpeta inexistente o sin permiso */
  }
  return { bytes: total, files };
}

let prevCpu = cpuTimes();
function hostMetrics() {
  const now = cpuTimes();
  const dTotal = now.total - prevCpu.total;
  const cpuPercent = dTotal > 0 ? Math.round((1 - (now.idle - prevCpu.idle) / dTotal) * 1000) / 10 : 0;
  prevCpu = now;

  const mem = meminfo();
  const memTotal = mem.MemTotal || 0;
  const memUsed = memTotal - (mem.MemAvailable ?? mem.MemFree ?? 0);
  const [load1, load5, load15] = readFileSync('/proc/loadavg', 'utf8').split(' ').map(Number);
  const uptimeSeconds = Math.round(Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]));

  const fs = statfsSync('/');
  const diskTotal = fs.blocks * fs.bsize;
  const diskUsed = (fs.blocks - fs.bfree) * fs.bsize;
  const diskAvail = fs.bavail * fs.bsize;
  const backups = dirBytes(cfg.backupsDir);

  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
  return {
    cpuPercent,
    cores: now.cores,
    load1,
    load5,
    load15,
    memTotal,
    memUsed,
    memUsedPercent: pct(memUsed, memTotal),
    swapTotal: mem.SwapTotal || 0,
    swapUsed: (mem.SwapTotal || 0) - (mem.SwapFree || 0),
    diskTotal,
    diskUsed,
    diskFree: diskAvail,
    diskUsedPercent: pct(diskUsed, diskUsed + diskAvail),
    backupsBytes: backups.bytes,
    backupsFiles: backups.files,
    uptimeSeconds,
    kernel: readFileSync('/proc/sys/kernel/osrelease', 'utf8').trim(),
  };
}

// ---------------------------------------------------------------------------
// Docker (solo lectura)
// ---------------------------------------------------------------------------
function docker(path) {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: cfg.dockerSocket, path, method: 'GET', timeout: 15_000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(new Error(`docker ${path} → ${res.statusCode}`));
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error(`docker ${path}: timeout`)));
    req.on('error', reject);
    req.end();
  });
}

async function composeProject() {
  if (cfg.project) return cfg.project;
  const me = await docker(`/containers/${hostname()}/json`);
  return me.Config?.Labels?.['com.docker.compose.project'] || '';
}

async function containerMetrics(project) {
  const filters = encodeURIComponent(JSON.stringify({ label: [`com.docker.compose.project=${project}`] }));
  const list = await docker(`/containers/json?all=1&filters=${filters}`);
  return Promise.all(
    list.map(async (c) => {
      const service = c.Labels?.['com.docker.compose.service'] || c.Names?.[0]?.replace(/^\//, '');
      const out = { service, name: c.Names?.[0]?.replace(/^\//, ''), state: c.State, status: c.Status };
      try {
        const info = await docker(`/containers/${c.Id}/json`);
        out.health = info.State?.Health?.Status ?? null;
        out.restarts = info.RestartCount ?? 0;
        out.startedAt = info.State?.StartedAt ?? null;
        if (c.State === 'running') {
          const s = await docker(`/containers/${c.Id}/stats?stream=false`);
          const cpuDelta = s.cpu_stats.cpu_usage.total_usage - s.precpu_stats.cpu_usage.total_usage;
          const sysDelta = (s.cpu_stats.system_cpu_usage || 0) - (s.precpu_stats.system_cpu_usage || 0);
          const cpus = s.cpu_stats.online_cpus || s.cpu_stats.cpu_usage.percpu_usage?.length || 1;
          out.cpuPercent = sysDelta > 0 ? Math.round((cpuDelta / sysDelta) * cpus * 1000) / 10 : 0;
          const cache = s.memory_stats.stats?.inactive_file ?? s.memory_stats.stats?.total_inactive_file ?? 0;
          out.memBytes = Math.max(0, (s.memory_stats.usage || 0) - cache);
          out.memLimit = s.memory_stats.limit || 0;
          const net = Object.values(s.networks || {});
          out.netRx = net.reduce((a, n) => a + n.rx_bytes, 0);
          out.netTx = net.reduce((a, n) => a + n.tx_bytes, 0);
        }
      } catch (e) {
        out.error = e.message;
      }
      return out;
    }),
  );
}

// ---------------------------------------------------------------------------
// Base de datos (PostgREST interno con la service key)
// ---------------------------------------------------------------------------
async function rest(path, init = {}) {
  const res = await fetch(`${cfg.restUrl}${path}`, {
    ...init,
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
      ...(init.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`REST ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

// ---------------------------------------------------------------------------
// Avisos (campana del panel + webhook opcional), como máximo cada 6 h por motivo
// ---------------------------------------------------------------------------
const lastAlert = new Map();
const streaks = new Map();
const streak = (key, on) => {
  const n = on ? (streaks.get(key) || 0) + 1 : 0;
  streaks.set(key, n);
  return n;
};

async function alert(key, title, message, type = 'WARNING', link = '/dashboard') {
  const last = lastAlert.get(key) || 0;
  if (Date.now() - last < 6 * 3600_000) return;
  try {
    const admins = await rest('/users?select=id&role=eq.SUPER_ADMIN&status=is.true', { headers: { Prefer: '' } });
    if (admins?.length) {
      await rest('/notifications', {
        method: 'POST',
        body: JSON.stringify(admins.map((a) => ({ user_id: a.id, title, message, type, link_url: link }))),
      });
    }
    if (cfg.webhook) {
      const text = `gocam360 · ${title}: ${message}`;
      await fetch(cfg.webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, content: text }) });
    }
    lastAlert.set(key, Date.now());
    log('Aviso:', title, '-', message);
  } catch (e) {
    log('No se pudo avisar:', e.message);
  }
}

const SERVICE_NAMES = {
  db: 'Base de datos',
  auth: 'Inicio de sesión',
  rest: 'API de datos',
  realtime: 'Tiempo real',
  storage: 'Archivos',
  media: 'Efectos e impresión',
  functions: 'Funciones',
  caddy: 'Entrada web',
  backup: 'Respaldos',
  'api-gw': 'Puerta de la API',
  kong: 'Puerta de la API',
  imgproxy: 'Miniaturas',
  supavisor: 'Conexiones a la base',
};

async function checkAlerts(host, containers) {
  if (streak('mem', host.memUsedPercent >= cfg.memAlert) === 5) {
    await alert('mem', 'Memoria del servidor casi llena', `La RAM está al ${host.memUsedPercent} % hace 5 minutos. Si sigue así el sistema se pondrá lento: revisa la sección Servidor del dashboard.`);
  }
  if (streak('cpu', host.cpuPercent >= cfg.cpuAlert) === 10) {
    await alert('cpu', 'Procesador al máximo', `El procesador está al ${host.cpuPercent} % hace 10 minutos.`);
  }
  for (const c of containers) {
    const name = SERVICE_NAMES[c.service];
    if (!name) continue; // solo los servicios que importan para un evento
    const down = c.state !== 'running' || c.health === 'unhealthy';
    if (streak(`svc:${c.service}`, down) === 2) {
      if (c.service === 'backup' && c.state === 'running') {
        // "unhealthy" en respaldos = el último respaldo falló o tiene más de 26 h; no afecta al evento.
        await alert(
          'svc:backup',
          'Respaldo atrasado',
          'El último respaldo de la base falló o tiene más de un día (pasa si el equipo estuvo apagado a la hora programada). Se intenta solo en unos minutos; también puedes usar "Respaldar ahora" en Configuración → Respaldos.',
          'WARNING',
          '/dashboard/settings#respaldos',
        );
      } else {
        await alert(`svc:${c.service}`, `Servicio con problemas: ${name}`, `"${name}" está ${c.health === 'unhealthy' ? 'respondiendo con errores' : 'detenido'}. Puede afectar el evento en curso.`, 'ERROR');
      }
    }
  }
}

// ---------------------------------------------------------------------------
async function tick(project) {
  const host = hostMetrics();
  let containers = [];
  try {
    containers = await containerMetrics(project);
  } catch (e) {
    log('Docker no disponible:', e.message);
  }
  await rest('/system_metrics', { method: 'POST', body: JSON.stringify({ host, containers }) });
  await checkAlerts(host, containers);
}

async function main() {
  let project = '';
  try {
    project = await composeProject();
  } catch (e) {
    log('No se pudo leer el proyecto de Docker Compose:', e.message);
  }
  log(`gocam360 monitor · cada ${cfg.intervalMs / 1000} s · proyecto "${project || '?'}"`);
  await new Promise((r) => setTimeout(r, 2000)); // primera medición de CPU con 2 s de base
  for (;;) {
    const started = Date.now();
    try {
      await tick(project);
    } catch (e) {
      log('Error en la medición:', e.message);
    }
    await new Promise((r) => setTimeout(r, Math.max(1000, cfg.intervalMs - (Date.now() - started))));
  }
}

main();
