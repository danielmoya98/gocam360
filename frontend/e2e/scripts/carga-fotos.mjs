// Prueba de carga del servicio media: N fotos seguidas (como invitados en fila).
// Por foto: un invitado anónimo se une (join_event), sube a Storage, inserta la fila, pide
// la foto, la miniatura y el JPG de impresión 10x15. Mide tiempos y
// la RAM/CPU del contenedor gocam360-media. Al final borra el evento y purga.
//
//   cd frontend/e2e
//   node scripts/carga-fotos.mjs            (50 fotos)
//   node scripts/carga-fotos.mjs 100
//
// Usa la clave service_role de infra/supabase/.env: solo contra el stack local.
import { createClient } from '@supabase/supabase-js';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const dotenv = Object.fromEntries(
  (existsSync(`${root}infra/supabase/.env`) ? readFileSync(`${root}infra/supabase/.env`, 'utf8') : '')
    .split(/\r?\n/)
    .map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l.trim()))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^(['"])(.*)\1$/, '$2')]),
);
const URL_BASE = (process.env.E2E_SUPABASE_URL ?? dotenv.SUPABASE_PUBLIC_URL ?? 'http://localhost:8000').replace(/\/$/, '');
const KEY = process.env.E2E_SERVICE_ROLE_KEY ?? dotenv.SERVICE_ROLE_KEY;
const SECRET = dotenv.INTERNAL_FN_SECRET;
const ANON = process.env.E2E_ANON_KEY ?? dotenv.ANON_KEY;
if (!KEY) throw new Error('Falta SERVICE_ROLE_KEY (infra/supabase/.env)');

const N = Number(process.argv[2] ?? 50);
const photos = [readFileSync(fileURLToPath(new URL('../fixtures/retrato.jpg', import.meta.url))),
  readFileSync(fileURLToPath(new URL('../fixtures/paisaje.jpg', import.meta.url)))];
const db = createClient(URL_BASE, KEY, { auth: { persistSession: false, autoRefreshToken: false } });

// Muestras de RAM/CPU del contenedor media cada ~1 s.
const samples = [];
let sampling = true;
function toMiB(s) {
  const m = /([\d.]+)\s*([KMG]i?B)/.exec(s);
  if (!m) return 0;
  return Number(m[1]) * ({ KiB: 1 / 1024, MiB: 1, GiB: 1024, kB: 1 / 1000, MB: 1, GB: 1000 }[m[2]] ?? 1);
}
async function sampleLoop() {
  while (sampling) {
    const out = await new Promise((res) =>
      execFile('docker', ['stats', '--no-stream', '--format', '{{.MemUsage}}|{{.CPUPerc}}', 'gocam360-media'], (e, o) => res(e ? '' : o)));
    const [mem, cpu] = out.trim().split('|');
    if (mem) samples.push({ mem: toMiB(mem.split('/')[0]), cpu: parseFloat(cpu) });
  }
}

async function timed(fn) {
  const t = performance.now();
  const r = await fn();
  return [performance.now() - t, r];
}
async function get(url, expectType) {
  const r = await fetch(url);
  const buf = Buffer.from(await r.arrayBuffer());
  if (r.status !== 200 || !(r.headers.get('content-type') ?? '').startsWith(expectType)) {
    throw new Error(`${url} → HTTP ${r.status} ${r.headers.get('content-type')}`);
  }
  return buf.length;
}
const pct = (arr, p) => [...arr].sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor((arr.length - 1) * p))];
const fmt = (ms) => `${(ms / 1000).toFixed(2)} s`;

const code = `CG${Date.now().toString(36).toUpperCase().slice(-8)}`; // ^[A-Z0-9]{4,12}$
const { data: ev, error: evErr } = await db.from('events').insert({
  name: `E2E Carga ${code}`,
  event_date: new Date().toISOString().slice(0, 10),
  access_code: code,
  status: 'ACTIVE',
}).select('id').single();
if (evErr) throw new Error(`No se pudo crear el evento: ${evErr.message}`);
console.log(`Evento ${code} (${ev.id}) — ${N} fotos seguidas`);

const before = (await new Promise((res) => execFile('docker', ['stats', '--no-stream', '--format', '{{.MemUsage}}', 'gocam360-media'], (e, o) => res(o ?? '')))).trim();
const sampler = sampleLoop();
const steps = { registro: [], subida: [], foto: [], miniatura: [], impresion: [], total: [] };
const failures = [];
const anonIds = [];
const t0 = performance.now();

try {
  for (let i = 0; i < N; i++) {
    const tStart = performance.now();
    try {
      // Cada foto es de un invitado distinto: sesión anónima + join_event, como en el salón.
      const guest = createClient(URL_BASE, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
      const [tJoin] = await timed(async () => {
        const { error: e1 } = await guest.auth.signInAnonymously();
        if (e1) throw new Error(`sesión anónima: ${e1.message}`);
        anonIds.push((await guest.auth.getUser()).data.user.id);
        const { error: e2 } = await guest.rpc('join_event', {
          p_event_code: code, p_guest_name: `E2E Carga ${i + 1}`, p_guest_phone: `7${String(Date.now() + i).slice(-7)}`,
        });
        if (e2) throw new Error(`join_event: ${e2.message}`);
      });
      const name = `events/${ev.id}/photos/${randomUUID()}.jpg`;
      const [tUp] = await timed(async () => {
        const { error } = await guest.storage.from('media').upload(name, photos[i % 2], { contentType: 'image/jpeg' });
        if (error) throw new Error(`subida: ${error.message}`);
      });
      const url = `${URL_BASE}/storage/v1/object/public/media/${name}`;
      const { data: row, error } = await guest.from('photos').insert({
        event_id: ev.id, storage_path: url, original_path: url, thumbnail_path: url,
        guest_name: `E2E Carga ${i + 1}`,
      }).select('id, storage_path, thumbnail_path').single();
      steps.registro.push(tJoin);
      if (error) throw new Error(`fila: ${error.message}`);
      const [tPh] = await timed(() => get(row.storage_path, 'image/'));
      const [tTh] = await timed(() => get(row.thumbnail_path, 'image/'));
      const [tPr] = await timed(() => get(`${URL_BASE}/media/v1/print/${row.id}.jpg`, 'image/jpeg'));
      steps.subida.push(tUp); steps.foto.push(tPh); steps.miniatura.push(tTh); steps.impresion.push(tPr);
      steps.total.push(performance.now() - tStart);
      process.stdout.write(`\r  ${i + 1}/${N}  última: ${fmt(performance.now() - tStart)}   `);
    } catch (e) {
      failures.push(`#${i + 1}: ${e.message}`);
    }
  }
} finally {
  sampling = false;
  await sampler;
  const wall = performance.now() - t0;
  console.log('\n');
  console.log(`Fotos OK: ${steps.total.length}/${N}   fallas: ${failures.length}   tiempo total: ${fmt(wall)}`);
  console.log('Paso         p50       p95       máx');
  for (const [k, v] of Object.entries(steps)) {
    if (v.length) console.log(`${k.padEnd(11)}  ${fmt(pct(v, 0.5)).padEnd(8)}  ${fmt(pct(v, 0.95)).padEnd(8)}  ${fmt(Math.max(...v))}`);
  }
  if (samples.length) {
    console.log(`RAM media: antes ${before.split('/')[0].trim()}, pico ${Math.max(...samples.map((s) => s.mem)).toFixed(0)} MiB, ` +
      `CPU pico ${Math.max(...samples.map((s) => s.cpu)).toFixed(0)} %  (${samples.length} muestras)`);
  }
  for (const f of failures.slice(0, 10)) console.log(`  ✗ ${f}`);

  // Limpieza: borrar el evento encola su carpeta; la purga borra archivos y caché.
  await db.from('events').delete().eq('id', ev.id);
  await db.from('guests').delete().like('name', 'E2E Carga %');
  for (const id of anonIds) await db.auth.admin.deleteUser(id);
  if (SECRET) {
    const r = await fetch(`${URL_BASE}/functions/v1/cloudinary-purge`, {
      method: 'POST', headers: { 'x-internal-secret': SECRET, apikey: ANON ?? '', 'Content-Type': 'application/json' }, body: '{}',
    });
    console.log(`Limpieza: evento borrado, purga HTTP ${r.status}`);
  } else {
    console.log('Limpieza: evento borrado; los archivos los borra el cron de las 04:00 (falta INTERNAL_FN_SECRET)');
  }
  process.exitCode = failures.length ? 1 : 0;
}
