#!/usr/bin/env node
// =============================================================================
// gocam360 · Agente puente de impresión
//
// Corre en la laptop de la estación de impresión (Windows). Escucha la cola
// print_requests del evento por Realtime y manda cada foto, ya compuesta en
// 10x15 a 300 dpi por Cloudinary, a la impresora (DNP/Fuji) sin intervención.
//
//   MODE=manual (por defecto) → imprime lo que el operador marca "Imprimir"
//                               (estado PRINTING) en el dashboard.
//   MODE=auto                 → imprime también las solicitudes PENDING de
//                               fotos aprobadas, apenas llegan.
//
// Varios agentes pueden convivir: cada trabajo se reclama con un UPDATE
// condicional (agent_id IS NULL), así que nunca se imprime dos veces.
// Configuración: .env junto a este archivo (ver .env.example).
// =============================================================================
import { createClient } from '@supabase/supabase-js';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Configuración
// ---------------------------------------------------------------------------
function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
loadEnv(process.env.AGENT_ENV_FILE ? resolve(process.env.AGENT_ENV_FILE) : join(HERE, '.env'));

const cfg = {
  supabaseUrl: process.env.SUPABASE_URL,
  anonKey: process.env.SUPABASE_ANON_KEY,
  cloudName: process.env.CLOUDINARY_CLOUD_NAME,
  email: process.env.AGENT_EMAIL,
  password: process.env.AGENT_PASSWORD,
  eventCode: (process.env.EVENT_CODE || '').trim().toUpperCase(),
  printer: process.env.PRINTER_NAME || '',
  paper: process.env.PAPER_NAME || '',
  // Tiras de fotos: hoja 10x15 con dos tiras 5x15 iguales (la DNP corta al medio
  // con el papel "PR (2x6) x2"). Vacío = usa PAPER_NAME.
  stripPaper: process.env.STRIP_PAPER_NAME || '',
  mode: (process.env.MODE || 'manual').toLowerCase() === 'auto' ? 'auto' : 'manual',
  outputDir: resolve(HERE, process.env.OUTPUT_DIR || 'impresiones'),
  dryRun: /^(1|true|si|yes)$/i.test(process.env.DRY_RUN || ''),
  printToFileDir: process.env.PRINT_TO_FILE_DIR ? resolve(HERE, process.env.PRINT_TO_FILE_DIR) : '',
  agentId: (process.env.AGENT_ID || `agente-${hostname()}`).slice(0, 64),
  pollSeconds: Math.max(5, Number(process.env.POLL_SECONDS || 15)),
  maxRetries: 3,
};

const missing = ['supabaseUrl', 'anonKey', 'email', 'password', 'eventCode'].filter((k) => !cfg[k]);
if (!cfg.dryRun && !cfg.printer) missing.push('printer (PRINTER_NAME)');
if (missing.length) {
  console.error(`Faltan variables en .env: ${missing.join(', ')}`);
  process.exit(1);
}

const log = (...args) => console.log(new Date().toLocaleTimeString(), ...args);

// ---------------------------------------------------------------------------
// URL de impresión (misma lógica que CloudinaryService.buildPrintUrl)
// ---------------------------------------------------------------------------
const PRINT = { longSide: 1844, shortSide: 1240 };

export function publicIdFromUrl(url) {
  if (!url || !url.includes('res.cloudinary.com')) return null;
  const afterUpload = url.split('/upload/')[1];
  if (!afterUpload) return null;
  const segments = afterUpload.split('?')[0].split('/');
  while (segments.length > 1 && /^[a-z]{1,3}_[^/]*$|,/.test(segments[0]) && !/^v\d+$/.test(segments[0])) segments.shift();
  if (/^v\d+$/.test(segments[0])) segments.shift();
  return decodeURIComponent(segments.join('/').replace(/\.[a-z0-9]+$/i, ''));
}

const encodeTextLayer = (t) => encodeURIComponent(t).replace(/%2C/g, '%252C').replace(/%2F/g, '%252F');
const ownPublicId = (cloudName, url) => (url && url.includes(`res.cloudinary.com/${cloudName}/`) ? publicIdFromUrl(url) : null);

// Debe coincidir con CloudinaryService.buildPrintUrl del frontend.
export function buildPrintUrl(cloudName, photo, frameOverlayUrl, event = {}) {
  const photoId = publicIdFromUrl(photo.storage_path);
  if (!photoId) return null;
  // Tira ya armada (nube): dos iguales en la hoja 10x15; la impresora corta al medio.
  if (photo.strip_parts?.length) {
    const half = PRINT.shortSide / 2;
    const strip = [
      `c_fill,w_${half},h_${PRINT.longSide}`,
      `c_pad,g_west,w_${PRINT.shortSide},h_${PRINT.longSide},b_white`,
      `l_${photoId.replace(/\//g, ':')}`,
      `c_fill,w_${half},h_${PRINT.longSide}`,
      'fl_layer_apply,g_east',
      'f_jpg,q_95',
    ];
    return `https://res.cloudinary.com/${cloudName}/image/upload/${strip.join('/')}/${photoId}`;
  }
  const landscape = (photo.width || 0) > (photo.height || 0);
  const [w, h] = landscape ? [PRINT.longSide, PRINT.shortSide] : [PRINT.shortSide, PRINT.longSide];
  const layers = [];
  const bgId = ownPublicId(cloudName, event.background_image);
  if (bgId) {
    layers.push('e_background_removal', `c_fill,g_auto:faces,w_${w},h_${h}`);
    layers.push(`u_${bgId.replace(/\//g, ':')},c_fill,w_${w},h_${h}`, 'fl_layer_apply');
  } else {
    layers.push(`c_fill,g_auto:faces,w_${w},h_${h}`);
  }
  const frameId = publicIdFromUrl(frameOverlayUrl);
  if (frameId) layers.push(`l_${frameId.replace(/\//g, ':')}`, `c_scale,w_${w},h_${h}`, 'fl_layer_apply,g_center');
  const text = (event.print_caption || '').trim();
  if (text) {
    const color = (event.caption_color || '#FFFFFF').replace('#', '').toUpperCase();
    const size = landscape ? 60 : 70;
    const gravity = event.caption_position === 'TOP' ? 'north' : 'south';
    layers.push(
      `l_text:Arial_${size}_bold_stroke:${encodeTextLayer(text)},co_rgb:${color},bo_6px_solid_rgb:00000099`,
      `fl_layer_apply,g_${gravity},y_90`
    );
  }
  layers.push('f_jpg,q_95');
  return `https://res.cloudinary.com/${cloudName}/image/upload/${layers.join('/')}/${photoId}`;
}

// ---------------------------------------------------------------------------
// Impresión
// ---------------------------------------------------------------------------
function runPowerShell(args) {
  return new Promise((resolvePromise, reject) => {
    const ps = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'print-image.ps1'), ...args], {
      windowsHide: true,
    });
    let out = '';
    let err = '';
    ps.stdout.on('data', (d) => (out += d));
    ps.stderr.on('data', (d) => (err += d));
    ps.on('error', reject);
    ps.on('close', (code) => (code === 0 ? resolvePromise(out.trim()) : reject(new Error((err || out).trim() || `PowerShell salió con ${code}`))));
  });
}

async function printFile(file, copies, baseName, isStrip = false) {
  if (cfg.dryRun) return 'DRY_RUN (solo guardado)';
  const args = ['-ImagePath', file, '-PrinterName', cfg.printer, '-Copies', String(copies)];
  const paper = (isStrip && cfg.stripPaper) || cfg.paper;
  if (paper) args.push('-PaperName', paper);
  if (cfg.printToFileDir) {
    mkdirSync(cfg.printToFileDir, { recursive: true });
    args.push('-PrintToFile', join(cfg.printToFileDir, `${baseName}.pdf`));
  }
  return runPowerShell(args);
}

// ---------------------------------------------------------------------------
// Supabase
// ---------------------------------------------------------------------------
const supabase = createClient(cfg.supabaseUrl, cfg.anonKey, {
  auth: { persistSession: false, autoRefreshToken: true },
});

const SELECT = `
  id, status, quantity, agent_id, requested_at,
  photo:photos(id, storage_path, width, height, status, guest_name, strip_parts,
               frame:frames(overlay_image))
`;

let event = null;
let lastError = null; // último fallo, para la consola del operador (se limpia al imprimir bien)
const failures = new Map(); // id → intentos fallidos en esta sesión
let busy = false;
let pending = false;

async function claim(job) {
  const allowed = cfg.mode === 'auto' ? ['PENDING', 'PRINTING'] : ['PRINTING'];
  const { data, error } = await supabase
    .from('print_requests')
    .update({ status: 'PRINTING', agent_id: cfg.agentId, agent_claimed_at: new Date().toISOString(), print_error: null })
    .eq('id', job.id)
    .is('agent_id', null)
    .in('status', allowed)
    .select('id');
  if (error) throw new Error(`No se pudo reclamar: ${error.message}`);
  return (data || []).length === 1;
}

async function processJob(job) {
  const photo = job.photo;
  const guest = (photo?.guest_name || 'invitado').replace(/[^a-z0-9]+/gi, '_').slice(0, 30);
  const baseName = `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}_${guest}_${job.id.slice(0, 8)}`;

  if (!(await claim(job))) return; // otro agente lo tomó
  log(`▶ ${photo?.guest_name || 'Invitado'} · ${job.quantity} copia(s) · ${job.id.slice(0, 8)}`);

  try {
    // Servidor propio (Supabase Storage): el servicio media arma la impresión
    // (recorte, marco y texto) desde la fila de la foto, igual que
    // CloudinaryService.buildPrintUrl con photoRowId.
    // Las tiras de fotos (/media/v1/strip/) también: dos tiras iguales en una hoja 10x15.
    const fromStorage = /\/(storage\/v1\/object\/public\/media|media\/v1\/strip)\//.test(photo?.storage_path || '');
    const url = fromStorage
      ? `${cfg.supabaseUrl.replace(/\/$/, '')}/media/v1/print/${photo.id}.jpg`
      : cfg.cloudName && buildPrintUrl(cfg.cloudName, photo, photo?.frame?.overlay_image, event);
    if (!url) throw new Error('La foto no es del servidor propio y falta CLOUDINARY_CLOUD_NAME');

    // Quitar fondo se procesa en segundo plano: Cloudinary responde 423 hasta que está lista.
    let res;
    for (let i = 0; i < 15; i++) {
      res = await fetch(url);
      if (res.status !== 423) break;
      await new Promise((r) => setTimeout(r, 3000));
    }
    if (!res.ok) throw new Error(`Servidor de medios HTTP ${res.status} ${res.headers.get('x-cld-error') || ''}`.trim());
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('La respuesta no es un JPG');

    const dir = join(cfg.outputDir, event.access_code);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${baseName}.jpg`);
    writeFileSync(file, buf);

    const result = await printFile(file, job.quantity || 1, baseName, (photo?.strip_parts?.length ?? 0) > 0);

    const { error } = await supabase.from('print_requests').update({ status: 'PRINTED', print_error: null }).eq('id', job.id);
    if (error) throw new Error(`Impresa, pero no se pudo marcar: ${error.message}`);
    failures.delete(job.id);
    lastError = null;
    log(`✔ impresa → ${file} (${Math.round(buf.length / 1024)} KB) · ${result}`);
  } catch (e) {
    const n = (failures.get(job.id) || 0) + 1;
    failures.set(job.id, n);
    log(`✖ ${job.id.slice(0, 8)} falló (${n}/${cfg.maxRetries}): ${e.message}`);
    lastError = e.message.slice(0, 500);
    void heartbeat();
    // Devuelve el trabajo a la cola con el motivo visible para el operador.
    await supabase
      .from('print_requests')
      .update({ status: 'PENDING', agent_id: null, agent_claimed_at: null, print_error: e.message.slice(0, 500) })
      .eq('id', job.id)
      .eq('agent_id', cfg.agentId);
  }
}

/** Latido: la consola del operador muestra "Impresora conectada" mientras llega. */
async function heartbeat() {
  if (!event) return;
  const { error } = await supabase.rpc('print_agent_heartbeat', {
    p_event_id: event.id,
    p_agent_id: cfg.agentId,
    p_printer: cfg.dryRun ? null : cfg.printer || null,
    p_mode: cfg.mode,
    p_dry_run: cfg.dryRun,
    p_last_error: lastError,
  });
  if (error) log(`Latido no enviado: ${error.message}`);
}

const EVENT_FIELDS = 'id, name, access_code, status, print_caption, caption_color, caption_position, background_image';

async function fetchJobs() {
  // El texto y el fondo de la impresión pueden cambiar durante el evento.
  const { data: fresh } = await supabase.from('events').select(EVENT_FIELDS).eq('id', event.id).maybeSingle();
  if (fresh) event = fresh;

  const statuses = cfg.mode === 'auto' ? ['PENDING', 'PRINTING'] : ['PRINTING'];
  const { data, error } = await supabase
    .from('print_requests')
    .select(SELECT)
    .eq('event_id', event.id)
    .is('agent_id', null)
    .in('status', statuses)
    .order('requested_at');
  if (error) throw new Error(error.message);
  return (data || []).filter(
    (j) =>
      (failures.get(j.id) || 0) < cfg.maxRetries &&
      // En automático, una solicitud PENDING solo se imprime si la foto está aprobada.
      (j.status === 'PRINTING' || j.photo?.status === 'APPROVED')
  );
}

async function drain() {
  if (busy) {
    pending = true;
    return;
  }
  busy = true;
  try {
    do {
      pending = false;
      for (const job of await fetchJobs()) await processJob(job);
    } while (pending);
  } catch (e) {
    log(`Error al leer la cola: ${e.message}`);
  } finally {
    busy = false;
  }
}

async function main() {
  const { error: loginError } = await supabase.auth.signInWithPassword({ email: cfg.email, password: cfg.password });
  if (loginError) throw new Error(`Login fallido: ${loginError.message}`);

  const { data: ev, error: evError } = await supabase
    .from('events')
    .select(EVENT_FIELDS)
    .eq('access_code', cfg.eventCode)
    .maybeSingle();
  if (evError || !ev) throw new Error(`No se encontró el evento ${cfg.eventCode} o no está asignado a ${cfg.email}`);
  event = ev;

  // Trabajos que este agente dejó a medias (cierre inesperado) vuelven a la cola.
  await supabase
    .from('print_requests')
    .update({ agent_id: null, agent_claimed_at: null })
    .eq('event_id', event.id)
    .eq('agent_id', cfg.agentId)
    .eq('status', 'PRINTING');

  log(`gocam360 · agente "${cfg.agentId}"`);
  log(`Evento: ${event.name} (${event.access_code}, ${event.status})`);
  log(`Modo: ${cfg.mode} · Impresora: ${cfg.dryRun ? 'DRY_RUN (sin imprimir)' : cfg.printer}`);
  log(`Copias locales en ${cfg.outputDir}`);

  supabase
    .channel(`print-agent-${event.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'print_requests', filter: `event_id=eq.${event.id}` }, () => drain())
    .subscribe((status) => log(`Realtime: ${status}`));

  setInterval(drain, cfg.pollSeconds * 1000); // respaldo si Realtime se corta
  await heartbeat();
  setInterval(heartbeat, 15_000);
  await drain();

  if (process.env.AGENT_ONCE) {
    await new Promise((r) => setTimeout(r, 500));
    while (busy) await new Promise((r) => setTimeout(r, 200));
    await supabase.removeAllChannels();
    process.exit(0);
  }
}

process.on('SIGINT', async () => {
  log('Cerrando agente…');
  await supabase.removeAllChannels();
  process.exit(0);
});

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
