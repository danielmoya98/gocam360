// Ayudas para pruebas que tocan servicios del stack (solo local, E2E_DOCKER≠0).
import { execFileSync } from 'node:child_process';
import { env } from './env';

export function compose(args: string[], extraEnv: Record<string, string> = {}): string {
  return execFileSync('docker', ['compose', ...args], {
    cwd: env.composeDir,
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function docker(args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Espera a que un servicio de compose esté "running" (y healthy si tiene healthcheck). */
export async function waitService(service: string, timeoutMs = 90_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const out = compose(['ps', '--format', '{{.Service}} {{.State}} {{.Health}}', service]).trim();
    if (/running( healthy)?\s*$/.test(out) && !/starting|unhealthy/.test(out)) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`El servicio ${service} no quedó listo`);
}
