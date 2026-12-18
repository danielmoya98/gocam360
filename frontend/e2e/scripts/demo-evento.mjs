// Evento de demostración completo para probar la experiencia del invitado:
// portada, logo, colores, texto de impresión y 6 marcos (3 verticales + 3 horizontales).
// Las imágenes se dibujan aquí mismo con Chrome (Playwright) y se suben al bucket `media`.
//
//   cd frontend/e2e
//   node scripts/demo-evento.mjs              (crea o recrea el evento DEMO26)
//   node scripts/demo-evento.mjs --borrar     (borra el evento, sus marcos y sus archivos)
//
// Usa la clave service_role de infra/supabase/.env: solo contra el stack local.
import { chromium } from '@playwright/test';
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
if (!KEY) throw new Error('Falta SERVICE_ROLE_KEY (infra/supabase/.env). ¿Está levantado el stack?');

const db = createClient(URL_BASE, KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const CODE = 'DEMO26';
const FRAME_PREFIX = 'Demo · ';
const COUPLE = 'Camila & Andrés';
const DATE_TEXT = '06 · 12 · 2026';
const TAG = '#BodaCyA';

// 10x15 a 300 dpi, igual que la impresión.
const SIZES = { PORTRAIT: [1240, 1844], LANDSCAPE: [1844, 1240] };

const publicUrl = (path) => `${URL_BASE}/storage/v1/object/public/media/${path}`;
const pathFromUrl = (url) => url?.split('/storage/v1/object/public/media/')[1];

// ─── Diseños (HTML/CSS) ────────────────────────────────────────────────────────

const page = (w, h, body, css = '') => `<!doctype html><html><head><style>
  *{box-sizing:border-box;margin:0}
  html,body{width:${w}px;height:${h}px;background:transparent;overflow:hidden}
  body{position:relative;font-family:'Segoe UI',system-ui,sans-serif}
  ${css}
</style></head><body>${body}</body></html>`;

function logoHtml() {
  return page(
    512,
    512,
    `<div class="seal"><span class="mono">C<i>&amp;</i>A</span><span class="date">06.12.26</span></div>`,
    `.seal{position:absolute;inset:16px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#FFFBF2,#F3E6CC);
       border:10px solid #C9A24B;box-shadow:inset 0 0 0 6px #FFFBF2,inset 0 0 0 9px #C9A24B;
       display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px}
     .mono{font-family:Georgia,'Times New Roman',serif;font-size:150px;color:#2B2347;letter-spacing:-6px;line-height:1}
     .mono i{font-size:110px;color:#C9A24B;margin:0 6px}
     .date{font-family:Georgia,serif;font-size:30px;letter-spacing:8px;color:#8A6D2B}`,
  );
}

function coverHtml() {
  // Salón de noche: degradado, luces cálidas desenfocadas y guirnalda de focos.
  const bokeh = Array.from({ length: 46 }, (_, i) => {
    const x = (i * 137) % 1600, y = 80 + ((i * 89) % 700), s = 30 + ((i * 53) % 120);
    const hue = [42, 38, 265, 330, 210][i % 5];
    return `<b style="left:${x}px;top:${y}px;width:${s}px;height:${s}px;background:hsla(${hue},90%,70%,${0.18 + (i % 4) * 0.08})"></b>`;
  }).join('');
  const bulbs = Array.from({ length: 22 }, (_, i) => {
    const x = 40 + i * 74, y = 60 + Math.sin(i / 2.2) * 40 + 40;
    return `<i style="left:${x}px;top:${y}px"></i>`;
  }).join('');
  return page(
    1600,
    900,
    `<div class="bg"></div>${bokeh}${bulbs}<div class="floor"></div>`,
    `.bg{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 120%,#7B3FA0 0%,#2A1650 45%,#0B0820 100%)}
     b{position:absolute;border-radius:50%;filter:blur(14px)}
     i{position:absolute;width:16px;height:22px;border-radius:50% 50% 45% 45%;background:#FFE7A3;
       box-shadow:0 0 18px 6px rgba(255,210,120,.75),0 0 60px 20px rgba(255,190,90,.25)}
     .floor{position:absolute;left:0;right:0;bottom:0;height:260px;background:linear-gradient(transparent,rgba(5,3,15,.85))}`,
  );
}

/** Foto de ejemplo para las vistas previas: pareja en silueta sobre luces de fiesta. */
function samplePhotoHtml(ori) {
  const [w, h] = SIZES[ori];
  const u = Math.min(w, h) / 1240;
  const bokeh = Array.from({ length: 34 }, (_, i) => {
    const x = (i * 211) % w, y = (i * 157) % (h * 0.7), s = (60 + ((i * 47) % 160)) * u;
    const hue = [42, 330, 265, 200, 20][i % 5];
    return `<b style="left:${x}px;top:${y}px;width:${s}px;height:${s}px;background:hsla(${hue},90%,68%,${0.25 + (i % 3) * 0.12})"></b>`;
  }).join('');
  const person = (dx, hgt, tilt) =>
    `<div class="p" style="left:calc(50% + ${dx * u}px);height:${hgt * u}px;transform:rotate(${tilt}deg)"><span class="head"></span><span class="body"></span></div>`;
  return page(
    w,
    h,
    `<div class="bg"></div>${bokeh}${person(-330, 1050, 4)}${person(20, 980, -4)}<div class="floor"></div>`,
    `.bg{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 20%,#F6B66B 0%,#C2456F 35%,#3A1C5E 70%,#140C2A 100%)}
     b{position:absolute;border-radius:50%;filter:blur(${10 * u}px)}
     .p{position:absolute;bottom:0;width:${310 * u}px;transform-origin:bottom center}
     .head{position:absolute;left:50%;top:0;width:${170 * u}px;height:${200 * u}px;margin-left:-${85 * u}px;border-radius:50%;background:#1A1030}
     .body{position:absolute;left:0;right:0;top:${180 * u}px;bottom:0;border-radius:${150 * u}px ${150 * u}px 0 0;background:#1A1030}
     .floor{position:absolute;left:0;right:0;bottom:0;height:18%;background:linear-gradient(transparent,rgba(10,6,24,.7))}`,
  );
}

/** Marcos: centro transparente; `photo` (data URL) solo para la vista previa. */
function frameHtml(style, ori, photo) {
  const [w, h] = SIZES[ori];
  const land = ori === 'LANDSCAPE';
  const under = photo ? `<img class="photo" src="${photo}">` : '';
  const baseCss = `.photo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}`;

  if (style === 'dorado') {
    const band = land ? 210 : 300;
    return page(
      w,
      h,
      `${under}<div class="edge"></div><div class="line"></div>
       <div class="band"><div class="names">${COUPLE}</div><div class="date">${DATE_TEXT}</div></div>
       <span class="c tl">✦</span><span class="c tr">✦</span>`,
      `${baseCss}
       .edge{position:absolute;inset:0;border:34px solid #C9A24B;border-bottom-width:0}
       .line{position:absolute;inset:58px 58px ${band + 24}px 58px;border:3px solid rgba(255,244,214,.9)}
       .band{position:absolute;left:0;right:0;bottom:0;height:${band}px;
         background:linear-gradient(180deg,#1E1838 0%,#120E26 100%);border-top:6px solid #C9A24B;
         display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${land ? 6 : 14}px}
       .names{font-family:Georgia,serif;font-style:italic;font-size:${land ? 92 : 104}px;color:#F3DFA8;letter-spacing:1px}
       .date{font-family:Georgia,serif;font-size:${land ? 34 : 40}px;letter-spacing:14px;color:#C9A24B}
       .c{position:absolute;font-size:64px;color:#F3DFA8;line-height:1}
       .tl{left:70px;top:66px}.tr{right:70px;top:66px}`,
    );
  }

  if (style === 'neon') {
    return page(
      w,
      h,
      `${under}<div class="glow"></div><div class="tag">${TAG}</div><div class="foot">${COUPLE} · ${DATE_TEXT}</div>`,
      `${baseCss}
       .glow{position:absolute;inset:44px;border-radius:48px;border:10px solid #B9A8FF;
         box-shadow:0 0 18px 4px #6C5CFF,0 0 60px 14px rgba(108,92,255,.65),inset 0 0 18px 4px #6C5CFF,inset 0 0 70px 10px rgba(61,139,255,.45)}
       .tag{position:absolute;left:96px;top:92px;font-family:'Segoe UI Black','Arial Black',sans-serif;font-size:${land ? 88 : 96}px;
         color:#fff;text-shadow:0 0 12px #FF4FD8,0 0 34px #FF4FD8,0 0 70px #B13CFF;transform:rotate(-4deg);transform-origin:left}
       .foot{position:absolute;right:96px;bottom:84px;padding:18px 34px;border-radius:999px;background:rgba(7,6,15,.72);
         font-size:${land ? 40 : 44}px;font-weight:700;color:#E9E7F5;border:3px solid rgba(185,168,255,.7);
         box-shadow:0 0 24px rgba(108,92,255,.6)}`,
    );
  }

  // polaroid
  const side = land ? 64 : 74;
  const bottom = land ? 230 : 330;
  return page(
    w,
    h,
    `${under}<div class="paper"></div>
     <div class="caption"><div class="hand">${COUPLE} ♥</div><div class="small">${DATE_TEXT} · ${TAG}</div></div>
     <div class="tape"></div>`,
    `${baseCss}
     .paper{position:absolute;inset:0;border:solid #FBF8F1;border-width:${side}px ${side}px ${bottom}px ${side}px;
       box-shadow:inset 0 0 0 2px rgba(0,0,0,.08)}
     .caption{position:absolute;left:0;right:0;bottom:0;height:${bottom}px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px}
     .hand{font-family:'Segoe Script','Brush Script MT',cursive;font-size:${land ? 84 : 96}px;color:#2B2347}
     .small{font-size:${land ? 30 : 34}px;letter-spacing:6px;color:#8C8496;font-weight:600}
     .tape{position:absolute;top:-10px;left:50%;width:300px;height:90px;margin-left:-150px;transform:rotate(-3deg);
       background:rgba(255,236,170,.75);box-shadow:0 2px 6px rgba(0,0,0,.12)}`,
  );
}

/** Tira 5x15 (620×1844) con 4 huecos transparentes y pie con los nombres. */
const STRIP = { w: 620, h: 1844 };
const STRIP_HOLES = (() => {
  const x = 46, w = STRIP.w - 2 * x, top = 46, gap = 20, foot = 330;
  const h = Math.floor((STRIP.h - top - foot - 3 * gap) / 4);
  return Array.from({ length: 4 }, (_, i) => ({ x, y: top + i * (h + gap), w, h }));
})();

function stripFrameHtml(photo) {
  const { w, h } = STRIP;
  const holes = STRIP_HOLES.map((r) => `M${r.x} ${r.y}h${r.w}v${r.h}h-${r.w}z`).join('');
  const under = photo
    ? STRIP_HOLES.map((r) => `<img src="${photo}" style="position:absolute;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;object-fit:cover">`).join('')
    : '';
  const footTop = STRIP_HOLES[3].y + STRIP_HOLES[3].h;
  return page(
    w,
    h,
    `${under}<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
       <path fill-rule="evenodd" fill="#15112B" d="M0 0h${w}v${h}H0z${holes}"/>
       ${STRIP_HOLES.map((r) => `<rect x="${r.x - 6}" y="${r.y - 6}" width="${r.w + 12}" height="${r.h + 12}" fill="none" stroke="#C9A24B" stroke-width="3"/>`).join('')}
     </svg>
     <div class="foot" style="top:${footTop}px"><div class="n">${COUPLE}</div><div class="d">${DATE_TEXT}</div><div class="t">${TAG}</div></div>`,
    `.foot{position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px}
     .n{font-family:Georgia,serif;font-style:italic;font-size:52px;color:#F3DFA8}
     .d{font-family:Georgia,serif;font-size:26px;letter-spacing:9px;color:#C9A24B}
     .t{font-size:22px;letter-spacing:4px;color:#8C84B0;font-weight:600}`,
  );
}

const FRAMES = [
  { style: 'dorado', name: 'Dorado clásico' },
  { style: 'neon', name: 'Neón fiesta' },
  { style: 'polaroid', name: 'Polaroid' },
];

// ─── Render + subida ──────────────────────────────────────────────────────────

async function render(browser, html, w, h, type) {
  const p = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await p.setContent(html, { waitUntil: 'load' });
  const buf = await p.screenshot({ type, omitBackground: type === 'png', ...(type === 'jpeg' ? { quality: 88 } : {}) });
  await p.close();
  return buf;
}

/** Foto de boda de Unsplash (licencia Unsplash) para la portada del álbum. */
async function unsplashCover() {
  try {
    const r = await fetch('https://images.unsplash.com/photo-1648154164366-d067faecdc51?w=2000&h=1200&fit=crop&auto=format&fm=jpg&q=82');
    if (!r.ok || !(r.headers.get('content-type') ?? '').startsWith('image/jpeg')) return null;
    return Buffer.from(await r.arrayBuffer());
  } catch {
    return null;
  }
}

async function upload(folder, buf, ext) {
  const path = `${folder}/${randomUUID()}.${ext}`;
  const { error } = await db.storage
    .from('media')
    .upload(path, buf, { contentType: ext === 'png' ? 'image/png' : 'image/jpeg', upsert: false });
  if (error) throw new Error(`Subida ${path}: ${error.message}`);
  return publicUrl(path);
}

// ─── Limpieza (re-ejecutable) ─────────────────────────────────────────────────

async function cleanup() {
  const paths = [];
  const { data: ev } = await db.from('events').select('id, cover_image, logo_url').eq('access_code', CODE).maybeSingle();
  if (ev) {
    paths.push(pathFromUrl(ev.cover_image), pathFromUrl(ev.logo_url));
    const { error } = await db.from('events').delete().eq('id', ev.id);
    if (error) throw new Error(`Borrar evento: ${error.message}`);
  }
  const { data: frames } = await db.from('frames').select('id, preview_image, overlay_image').like('name', `${FRAME_PREFIX}%`);
  for (const f of frames ?? []) paths.push(pathFromUrl(f.preview_image), pathFromUrl(f.overlay_image));
  if (frames?.length) {
    const { error } = await db.from('frames').delete().in('id', frames.map((f) => f.id));
    if (error) throw new Error(`Borrar marcos: ${error.message}`);
  }
  const clean = paths.filter(Boolean);
  if (clean.length) await db.storage.from('media').remove(clean);
  return { event: !!ev, frames: frames?.length ?? 0, files: clean.length };
}

async function pickOwner() {
  const { data, error } = await db
    .from('users')
    .select('id, email, full_name, role')
    .eq('status', true)
    .not('email', 'like', 'e2e-%')
    .order('created_at', { ascending: true });
  if (error) throw new Error(`Leer usuarios: ${error.message}`);
  const superAdmin = data.find((u) => u.role === 'SUPER_ADMIN');
  const operator = data.find((u) => u.role === 'ADMIN');
  if (!superAdmin && !operator) throw new Error('No hay cuentas activas: crea primero el dueño en /setup.');
  return { creator: superAdmin ?? operator, assignee: operator ?? superAdmin };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

const removed = await cleanup();
if (process.argv.includes('--borrar')) {
  console.log(`Borrado: evento ${removed.event ? 'sí' : 'no había'}, ${removed.frames} marcos, ${removed.files} archivos.`);
  process.exit(0);
}

const { creator, assignee } = await pickOwner();
const browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL ?? 'chrome' });
try {
  console.log('Dibujando y subiendo logo y portada…');
  const logoUrl = await upload('logos', await render(browser, logoHtml(), 512, 512, 'png'), 'png');
  // Portada: foto real de la pareja (Unsplash); sin conexión, la portada dibujada
  const coverUrl = await upload('covers', (await unsplashCover()) ?? (await render(browser, coverHtml(), 1600, 900, 'jpeg')), 'jpg');

  const samples = {};
  for (const ori of ['PORTRAIT', 'LANDSCAPE']) {
    const [w, h] = SIZES[ori];
    const jpg = await render(browser, samplePhotoHtml(ori), w, h, 'jpeg');
    samples[ori] = `data:image/jpeg;base64,${jpg.toString('base64')}`;
  }

  const frameRows = [];
  for (const ori of ['PORTRAIT', 'LANDSCAPE']) {
    const [w, h] = SIZES[ori];
    for (const f of FRAMES) {
      process.stdout.write(`Marco ${f.name} (${ori === 'PORTRAIT' ? 'vertical' : 'horizontal'})… `);
      const overlay = await upload('frames', await render(browser, frameHtml(f.style, ori), w, h, 'png'), 'png');
      const preview = await upload('frames', await render(browser, frameHtml(f.style, ori, samples[ori]), w, h, 'jpeg'), 'jpg');
      const { data, error } = await db
        .from('frames')
        .insert({
          name: `${FRAME_PREFIX}${f.name} ${ori === 'PORTRAIT' ? 'vertical' : 'horizontal'}`,
          preview_image: preview,
          overlay_image: overlay,
          orientation: ori,
          created_by: creator.id,
          active: true,
        })
        .select('id')
        .single();
      if (error) throw new Error(`Crear marco: ${error.message}`);
      frameRows.push(data.id);
      console.log('ok');
    }
  }

  // Tira de fotos: marco 5x15 con 4 huecos (los huecos se guardan como fracciones)
  {
    process.stdout.write('Marco Tira dorada… ');
    const overlay = await upload('frames', await render(browser, stripFrameHtml(), STRIP.w, STRIP.h, 'png'), 'png');
    const preview = await upload('frames', await render(browser, stripFrameHtml(samples.LANDSCAPE), STRIP.w, STRIP.h, 'jpeg'), 'jpg');
    const r4 = (n) => Math.round(n * 10000) / 10000;
    const { data, error } = await db
      .from('frames')
      .insert({
        name: `${FRAME_PREFIX}Tira dorada`,
        preview_image: preview,
        overlay_image: overlay,
        orientation: 'PORTRAIT',
        layout: 'STRIP',
        slots: STRIP_HOLES.map((s) => ({ x: r4(s.x / STRIP.w), y: r4(s.y / STRIP.h), w: r4(s.w / STRIP.w), h: r4(s.h / STRIP.h) })),
        created_by: creator.id,
        active: true,
      })
      .select('id')
      .single();
    if (error) throw new Error(`Crear marco de tira: ${error.message}`);
    frameRows.push(data.id);
    console.log('ok');
  }

  const today = new Date().toISOString().slice(0, 10);
  const { data: ev, error } = await db
    .from('events')
    .insert({
      admin_id: assignee.id,
      name: `Boda de ${COUPLE}`,
      description: 'Evento de demostración: toma fotos, elige un marco y pide tu impresión.',
      host_name: 'Camila Rojas',
      location: 'Hacienda Los Ceibos, Santa Cruz',
      cover_image: coverUrl,
      logo_url: logoUrl,
      primary_color: '#C9A24B',
      event_date: today,
      start_time: '19:00',
      end_time: '03:00',
      access_code: CODE,
      max_photos_per_guest: 15,
      max_prints_per_guest: 2,
      gallery_retention_days: 30,
      moderation_enabled: false,
      strips_enabled: true,
      print_caption: '¡Gracias por acompañarnos!',
      caption_color: '#FFFFFF',
      caption_position: 'TOP',
      status: 'ACTIVE',
    })
    .select('id, qr_token, gallery_token')
    .single();
  if (error) throw new Error(`Crear evento: ${error.message}`);

  const { error: e2 } = await db
    .from('event_frames')
    .insert(frameRows.map((frame_id, i) => ({ event_id: ev.id, frame_id, display_order: i })));
  if (e2) throw new Error(`Asignar marcos: ${e2.message}`);

  console.log(`
Listo: "Boda de ${COUPLE}" (ACTIVO), asignado a ${assignee.full_name || assignee.email}.
  Código del invitado : ${CODE}
  Invitado            : http://localhost:4201/guest/event-join?code=${CODE}
  Panel del evento    : http://localhost:4201/dashboard/events/${ev.id}
  Muro en vivo        : http://localhost:4201/live-wall/${ev.qr_token}
  Galería             : http://localhost:4201/gallery/${ev.gallery_token}
  Marcos              : 3 verticales + 3 horizontales + 1 tira de fotos (${FRAME_PREFIX}…)`);
} finally {
  await browser.close();
}
