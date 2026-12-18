// Arranca el agente de impresión real (print-agent/agent.mjs) como proceso hijo.
// Imprime en "Microsoft Print to PDF" (PRINT_TO_FILE_DIR): pasa por el mismo
// camino que con la impresora térmica, pero deja un PDF en vez de papel.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { env, repoRoot, statePath } from './env';
import type { Staff } from './backend';

export interface RunningAgent {
  proc: ChildProcess;
  output: () => string;
  stop: () => Promise<void>;
  pdfDir: string;
  jpgDir: string;
}

export function startAgent(opts: { operator: Staff; eventCode: string; mode: 'manual' | 'auto'; agentId: string }): RunningAgent {
  const dir = statePath(`agent-${opts.agentId}`);
  rmSync(dir, { recursive: true, force: true });
  const pdfDir = `${dir}/pdf`;
  const jpgRoot = `${dir}/impresiones`;
  // El agente guarda una copia por evento: impresiones/{código}/…jpg
  const jpgDir = `${jpgRoot}/${opts.eventCode}`;
  mkdirSync(pdfDir, { recursive: true });
  // Archivo propio (no el .env de la estación): así no se mezcla con la configuración real.
  const envFile = `${dir}/agent.env`;
  writeFileSync(
    envFile,
    [
      `SUPABASE_URL=${env.supabaseUrl}`,
      `SUPABASE_ANON_KEY=${env.anonKey}`,
      `AGENT_EMAIL=${opts.operator.email}`,
      `AGENT_PASSWORD=${opts.operator.password}`,
      `EVENT_CODE=${opts.eventCode}`,
      `PRINTER_NAME=${process.env['E2E_PRINTER'] ?? 'Microsoft Print to PDF'}`,
      `MODE=${opts.mode}`,
      `AGENT_ID=${opts.agentId}`,
      `OUTPUT_DIR=${jpgRoot}`,
      `PRINT_TO_FILE_DIR=${pdfDir}`,
      'POLL_SECONDS=5',
    ].join('\n'),
    { mode: 0o600 },
  );
  let out = '';
  const proc = spawn(process.execPath, [`${repoRoot}print-agent/agent.mjs`], {
    cwd: `${repoRoot}print-agent`,
    env: { ...process.env, AGENT_ENV_FILE: envFile, CLOUDINARY_CLOUD_NAME: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  proc.stdout?.on('data', (d) => (out += d));
  proc.stderr?.on('data', (d) => (out += d));
  return {
    proc,
    pdfDir,
    jpgDir,
    output: () => out,
    stop: () =>
      new Promise((resolve) => {
        if (proc.exitCode !== null) return resolve();
        proc.once('exit', () => resolve());
        proc.kill();
      }),
  };
}
