// Cola de impresión, agente real (modo manual y automático) y WhatsApp
// (botón manual y aviso automático contra un servidor falso de Meta).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { clientAs, eventually, jpegSize, loadRun, one } from '../lib/backend';
import { startAgent } from '../lib/agent';
import { compose, docker, waitService } from '../lib/docker';
import { env } from '../lib/env';
import { expect, test } from '../lib/ui';
import type { E2EEvent } from './02-eventos.spec';
import type { E2EGuest } from './03-invitado.spec';

const fileOf = async (photoId: string) =>
  String((await one('photos', { id: photoId }))?.['original_path']).split('/').pop()!;

test('el operador ve el pedido y la vista previa es el JPG 10x15 a 300 dpi', async ({ operatorPage: page }) => {
  const g = loadRun()['guest'] as E2EGuest;
  await page.goto('/dashboard/prints');
  const card = page.locator('div').filter({ has: page.locator(`img[src*="${await fileOf(g.printedPhotoId)}"]`) })
    .filter({ has: page.getByRole('button', { name: 'Imprimir' }) }).last();
  await expect(card).toBeVisible();
  await expect(card.getByText(g.name)).toBeVisible();

  const printUrl = `${env.supabaseUrl}/media/v1/print/${g.printedPhotoId}.jpg`;
  const previewResponse = page.waitForResponse((r) => r.url().startsWith(printUrl), { timeout: 60_000 });
  await card.getByRole('button', { name: 'Ver' }).click();
  const res = await previewResponse;
  expect(res.status()).toBe(200);
  const size = jpegSize(await res.body());
  // Foto vertical → impresión vertical: 1240 × 1844 (10x15 cm a 300 dpi).
  expect(size).toEqual({ width: 1240, height: 1844 });
});

test('modo manual: el operador pulsa Imprimir y el agente lo imprime y lo marca', async ({ operatorPage: page }) => {
  test.setTimeout(180_000);
  const { operator } = loadRun();
  const ev = loadRun()['event'] as E2EEvent;
  const g = loadRun()['guest'] as E2EGuest;
  const pr = await one('print_requests', { photo_id: g.printedPhotoId });

  const agent = startAgent({ operator, eventCode: ev.code, mode: 'manual', agentId: 'e2e-manual' });
  try {
    await eventually(async () => /Modo: manual/.test(agent.output()), 'agente conectado', 60_000);
    // En modo manual no toca lo que está PENDING.
    await new Promise((r) => setTimeout(r, 7000));
    expect((await one('print_requests', { id: pr!['id'] }))?.['status']).toBe('PENDING');

    await page.goto('/dashboard/prints');
    const card = page.locator('div').filter({ has: page.locator(`img[src*="${await fileOf(g.printedPhotoId)}"]`) })
      .filter({ has: page.getByRole('button', { name: 'Imprimir' }) }).last();
    await card.getByRole('button', { name: 'Imprimir' }).click();

    const done = await eventually(async () => {
      const row = await one('print_requests', { id: pr!['id'] });
      return row?.['status'] === 'PRINTED' ? row : null;
    }, `impresión terminada (log del agente:\n${agent.output()})`, 120_000);
    expect(done['agent_id']).toBe('e2e-manual');
    expect(done['print_error']).toBeNull();
    // Sin claves de WhatsApp el aviso queda para el botón manual.
    await eventually(async () => (await one('print_requests', { id: pr!['id'] }))?.['notify_status'] === 'MANUAL', 'aviso MANUAL');

    const pdfs = readdirSync(agent.pdfDir).filter((f) => f.endsWith('.pdf'));
    expect(pdfs.length).toBe(1);
    expect(readFileSync(`${agent.pdfDir}/${pdfs[0]}`).subarray(0, 5).toString()).toBe('%PDF-');
    const jpgs = readdirSync(agent.jpgDir).filter((f) => f.endsWith('.jpg'));
    expect(jpgs.length).toBe(1);
    expect(jpegSize(readFileSync(`${agent.jpgDir}/${jpgs[0]}`))).toEqual({ width: 1240, height: 1844 });
  } finally {
    await agent.stop();
  }
});

test('el botón de WhatsApp abre el chat del invitado con el mensaje', async ({ operatorPage: page }) => {
  const ev = loadRun()['event'] as E2EEvent;
  const g = loadRun()['guest'] as E2EGuest;
  // No se sale a internet: wa.me responde una página falsa.
  await page.context().route('https://wa.me/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'ok' }));

  await page.goto('/dashboard/prints');
  const card = page.locator('div').filter({ has: page.locator(`img[src*="${await fileOf(g.printedPhotoId)}"]`) })
    .filter({ has: page.getByRole('button', { name: /WhatsApp/ }) }).last();
  const [popup] = await Promise.all([page.waitForEvent('popup'), card.getByRole('button', { name: /WhatsApp/ }).click()]);
  const url = new URL(popup.url());
  expect(url.hostname).toBe('wa.me');
  expect(url.pathname).toContain(g.phone);
  const text = url.searchParams.get('text') ?? '';
  expect(text).toContain(g.name);
  expect(text).toContain(ev.name);
});

test('modo automático + aviso automático por WhatsApp (servidor falso de Meta)', async () => {
  test.skip(!env.docker, 'E2E_DOCKER=0: no se reinician servicios');
  test.setTimeout(300_000);
  const { operator } = loadRun();
  const ev = loadRun()['event'] as E2EEvent;
  const g = loadRun()['guest'] as E2EGuest;
  const pr = await one('print_requests', { photo_id: g.savedPhotoId });
  expect(pr?.['status']).toBe('PENDING');

  // Servidor falso de la API de WhatsApp dentro de la red de Docker.
  const mock = 'gocam360-e2e-wa-mock';
  const network = docker(['inspect', '-f', '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}', 'supabase-db']).trim().split(' ')[0];
  try { docker(['rm', '-f', mock]); } catch { /* no existía */ }
  docker([
    'run', '-d', '--rm', '--name', mock, '--network', network, '--entrypoint', 'node', 'gocam360/media:local', '-e',
    `require('http').createServer((q,s)=>{let b='';q.on('data',c=>b+=c);q.on('end',()=>{console.log(JSON.stringify({path:q.url,auth:q.headers.authorization,body:JSON.parse(b||'{}')}));s.writeHead(200,{'content-type':'application/json'});s.end('{"messages":[{"id":"wamid.e2e"}]}')})}).listen(8080)`,
  ]);
  const fnEnv = {
    WHATSAPP_TOKEN: 'e2e-token',
    WHATSAPP_PHONE_NUMBER_ID: 'e2e-phone-id',
    WHATSAPP_API_BASE: `http://${mock}:8080`,
    WHATSAPP_DEFAULT_COUNTRY: '591',
  };
  const agent = startAgent({ operator, eventCode: ev.code, mode: 'auto', agentId: 'e2e-auto' });
  try {
    compose(['up', '-d', '--force-recreate', 'functions'], fnEnv);
    await waitService('functions');
    await eventually(async () => /Modo: auto/.test(agent.output()), 'agente automático conectado', 60_000);

    // La foto está RECHAZADA: el modo automático no la imprime.
    await new Promise((r) => setTimeout(r, 8000));
    expect((await one('print_requests', { id: pr!['id'] }))?.['status']).toBe('PENDING');

    // El operador la aprueba → el agente la imprime solo → aviso automático.
    const c = await clientAs(operator);
    const { error } = await c.from('photos').update({ status: 'APPROVED' }).eq('id', g.savedPhotoId);
    expect(error).toBeNull();

    const done = await eventually(async () => {
      const row = await one('print_requests', { id: pr!['id'] });
      return row?.['status'] === 'PRINTED' ? row : null;
    }, `impresión automática (log:\n${agent.output()})`, 120_000);
    expect(done['agent_id']).toBe('e2e-auto');
    // Horizontal → 1844 × 1240.
    const jpg = readdirSync(agent.jpgDir).find((f) => f.endsWith('.jpg'))!;
    expect(jpegSize(readFileSync(`${agent.jpgDir}/${jpg}`))).toEqual({ width: 1844, height: 1240 });

    const notified = await eventually(async () => {
      const row = await one('print_requests', { id: pr!['id'] });
      return row?.['notify_status'] !== 'QUEUED' && row?.['notify_status'] ? row : null;
    }, 'resultado del aviso', 60_000);
    expect(notified['notify_error']).toBeNull();
    expect(notified['notify_status']).toBe('SENT');
    expect(notified['notified_at']).not.toBeNull();

    const calls = docker(['logs', mock]).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe('/e2e-phone-id/messages');
    expect(calls[0].auth).toBe('Bearer e2e-token');
    expect(calls[0].body.to).toBe(`591${g.phone}`);
    expect(calls[0].body.template.name).toBe('foto_impresa');
    expect(calls[0].body.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual([g.name, ev.name]);
  } finally {
    await agent.stop();
    // Servicio de funciones como estaba (variables del .env) y fuera el servidor falso.
    compose(['up', '-d', '--force-recreate', 'functions']);
    try { docker(['rm', '-f', mock]); } catch { /* ya no existe */ }
    await waitService('functions');
  }
  expect(existsSync(agent.pdfDir)).toBe(true);
});
