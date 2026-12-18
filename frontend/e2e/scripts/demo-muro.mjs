// Llena el muro en vivo del evento de demostración (DEMO26) con fotos de fiesta de Unsplash,
// subidas como lo hace un invitado: sesión anónima → join_event → Storage → fila en photos.
// Requiere que el evento exista (npm run demo).
//
//   cd frontend/e2e
//   node scripts/demo-muro.mjs              (12 fotos de golpe)
//   node scripts/demo-muro.mjs 6 --en-vivo  (6 fotos, una cada 6 s: se ve la llegada en el muro)
//   node scripts/demo-muro.mjs 3 --tiras    (3 tiras de fotos con los marcos de tira del evento)
//   node scripts/demo-muro.mjs --borrar     (quita las fotos de estos invitados de demostración)
//
// Usa las claves de infra/supabase/.env: solo contra el stack local.
import { createClient } from '@supabase/supabase-js';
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
const ANON = process.env.E2E_ANON_KEY ?? dotenv.ANON_KEY;
if (!KEY || !ANON) throw new Error('Faltan SERVICE_ROLE_KEY / ANON_KEY (infra/supabase/.env)');

const CODE = 'DEMO26';
const args = process.argv.slice(2);
const LIVE = args.includes('--en-vivo');
const STRIPS = args.includes('--tiras');
const N = Number(args.find((a) => /^\d+$/.test(a)) ?? (STRIPS ? 3 : 12));

// Invitados de demostración: teléfonos ficticios fijos (799xxxxx) para reutilizarlos entre corridas.
const GUESTS = ['Valeria Suárez', 'Diego Rojas', 'Sofía Paz', 'Mateo Vargas', 'Lucía Méndez', 'Andrés Flores',
  'Camila Ortiz', 'Joaquín Rivero', 'Isabella Cruz', 'Tomás Aguilar', 'Renata Salazar', 'Nicolás Peña'];
const phoneOf = (i) => `799${String(10000 + i).slice(-5)}`;

// Fotos de fiestas y bodas (Unsplash, licencia Unsplash), las mismas que usa la landing.
const UNSPLASH = [
  'photo-1648154164366-d067faecdc51', 'photo-1533461502717-83546f485d24', 'photo-1616189221668-386d14f76678',
  'photo-1629219219925-ea8de62f2d68', 'photo-1583120371797-60dfd58f573a', 'photo-1699730164892-d7c433524ff3',
  'photo-1591980339459-9c60eddf146e', 'photo-1570341395883-6a8e5a601d93', 'photo-1681641090195-5adb0c54eeb0',
  'photo-1482575832494-771f74bf6857', 'photo-1613698808499-f772ccb4f527', 'photo-1574309122960-34273ebda15e',
  'photo-1541020230467-e33e4f96f7fc', 'photo-1548366565-6bbab241282d', 'photo-1616189221633-c3e3acb720af',
  'photo-1652492892191-487055a9b6bd', 'photo-1591624739238-f2b789898aa7', 'photo-1621374798732-33cc0c4a6f1b',
];
// Mezcla vertical y horizontal, como en un salón de verdad
const sizeOf = (i) => (i % 3 === 1 ? [1600, 1067] : [1067, 1600]);

const db = createClient(URL_BASE, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: ev } = await db.from('events').select('id, name, qr_token, status').eq('access_code', CODE).maybeSingle();
if (!ev) throw new Error(`No existe el evento ${CODE}: corre primero "npm run demo"`);

if (args.includes('--borrar')) {
  const { data, error } = await db.from('photos').delete().eq('event_id', ev.id).in('guest_name', GUESTS).select('id');
  if (error) throw new Error(error.message);
  console.log(`Quitadas ${data.length} fotos de demostración del muro (sus archivos se purgan en la cola nocturna).`);
  process.exit(0);
}
if (ev.status !== 'ACTIVE') throw new Error(`El evento ${CODE} no está ACTIVO`);

console.log(`Muro: http://localhost:4201/live-wall/${ev.qr_token}`);
// Sigue la secuencia donde quedó la corrida anterior: no repite imagen hasta agotar la lista
const { count: already } = await db.from('photos').select('id', { count: 'exact', head: true }).eq('event_id', ev.id).in('guest_name', GUESTS);
const offset = already ?? 0;
async function unsplash(id, w, h) {
  const res = await fetch(`https://images.unsplash.com/${id}?w=${w}&h=${h}&fit=crop&auto=format&fm=jpg&q=80`);
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.startsWith('image/jpeg')) throw new Error(`Unsplash ${id}: HTTP ${res.status} ${type}`);
  return Buffer.from(await res.arrayBuffer());
}
async function guestFor(g) {
  const guest = createClient(URL_BASE, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: e1 } = await guest.auth.signInAnonymously();
  if (e1) throw new Error(`sesión anónima: ${e1.message}`);
  const { error: e2 } = await guest.rpc('join_event', { p_event_code: CODE, p_guest_name: GUESTS[g], p_guest_phone: phoneOf(g) });
  if (e2) throw new Error(`join_event: ${e2.message}`);
  return guest;
}
async function upload(guest, buf) {
  const name = `events/${ev.id}/photos/${randomUUID()}.jpg`;
  const { error } = await guest.storage.from('media').upload(name, buf, { contentType: 'image/jpeg' });
  if (error) throw new Error(`subida: ${error.message}`);
  return `${URL_BASE}/storage/v1/object/public/media/${name}`;
}

let ok = 0;
if (STRIPS) {
  // Tiras: el evento debe ofrecerlas y tener al menos un marco de tira (no hay tira sin marco).
  await db.from('events').update({ strips_enabled: true }).eq('id', ev.id);
  const { data: ef } = await db.from('event_frames').select('frame:frames(id, name, layout, slots)').eq('event_id', ev.id);
  const designs = (ef ?? []).map((r) => r.frame).filter((f) => f?.layout === 'STRIP');
  if (!designs.length) {
    console.error('El evento no tiene marcos de tira. Corre primero "npm run demo" (crea "Tira dorada") o súbelo en la pestaña Marcos.');
    process.exit(1);
  }
  for (let i = 0; i < N; i++) {
    const g = (offset + i) % GUESTS.length;
    const frame = designs[i % designs.length];
    const count = frame.slots.length;
    try {
      const guest = await guestFor(g);
      const parts = [];
      for (let k = 0; k < count; k++) {
        parts.push(await upload(guest, await unsplash(UNSPLASH[(offset + i * 4 + k) % UNSPLASH.length], 1200, 800)));
      }
      const { error } = await guest.from('photos').insert({
        event_id: ev.id, storage_path: parts[0], strip_parts: parts, frame_id: frame.id, guest_name: GUESTS[g],
      });
      if (error) throw new Error(`fila: ${error.message}`);
      ok++;
      console.log(`  ${i + 1}/${N}  ${GUESTS[g]}  tira de ${count} (${frame.name})`);
    } catch (e) {
      console.log(`  ✗ ${i + 1}/${N}  ${e.message}`);
    }
  }
  console.log(`Listo: ${ok}/${N} tiras en "${ev.name}".`);
  process.exit(0);
}
for (let i = 0; i < N; i++) {
  const g = (offset + i) % GUESTS.length;
  const [w, h] = sizeOf(offset + i);
  const id = UNSPLASH[(offset + i) % UNSPLASH.length];
  try {
    const res = await fetch(`https://images.unsplash.com/${id}?w=${w}&h=${h}&fit=crop&auto=format&fm=jpg&q=80`);
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.startsWith('image/jpeg')) throw new Error(`Unsplash ${id}: HTTP ${res.status} ${type}`);
    const buf = Buffer.from(await res.arrayBuffer());

    const guest = createClient(URL_BASE, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: e1 } = await guest.auth.signInAnonymously();
    if (e1) throw new Error(`sesión anónima: ${e1.message}`);
    const { error: e2 } = await guest.rpc('join_event', { p_event_code: CODE, p_guest_name: GUESTS[g], p_guest_phone: phoneOf(g) });
    if (e2) throw new Error(`join_event: ${e2.message}`);

    const name = `events/${ev.id}/photos/${randomUUID()}.jpg`;
    const { error: e3 } = await guest.storage.from('media').upload(name, buf, { contentType: 'image/jpeg' });
    if (e3) throw new Error(`subida: ${e3.message}`);
    const url = `${URL_BASE}/storage/v1/object/public/media/${name}`;
    const { error: e4 } = await guest.from('photos').insert({
      event_id: ev.id, storage_path: url, original_path: url, thumbnail_path: url,
      width: w, height: h, file_size: buf.length, mime_type: 'image/jpeg', guest_name: GUESTS[g],
    });
    if (e4) throw new Error(`fila: ${e4.message}`);
    ok++;
    console.log(`  ${i + 1}/${N}  ${GUESTS[g]}  (${w > h ? 'horizontal' : 'vertical'})`);
  } catch (e) {
    console.log(`  ✗ ${i + 1}/${N}  ${e.message}`);
  }
  if (LIVE && i < N - 1) await new Promise((r) => setTimeout(r, 6000));
}
console.log(`Listo: ${ok}/${N} fotos en "${ev.name}".`);
