// Escribe frontend/src/environments/environment.selfhost.ts (ignorado por git)
// con la URL y la anon key del Supabase autoalojado de infra/supabase/.env.
//
//   node infra/scripts/frontend-env.mjs
//   cd frontend && npx ng serve -c selfhost             # desarrollo
//   cd frontend && npx ng build -c production,selfhost  # build para el VPS
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readEnv, repoRoot } from './lib.mjs';

const env = readEnv();
const file = join(repoRoot, 'frontend', 'src', 'environments', 'environment.selfhost.ts');
writeFileSync(
  file,
  `// Generado por infra/scripts/frontend-env.mjs: no editar ni commitear.
export const environment = {
  production: true,
  apiUrl: '',
  supabase: {
    url: '${env.SUPABASE_PUBLIC_URL}',
    anonKey: '${env.ANON_KEY}',
  },
  media: { provider: 'storage' as 'cloudinary' | 'storage' },
  cloudinary: {
    cloudName: '${env.CLOUDINARY_CLOUD_NAME || ''}',
  },
};
`,
);
console.log(`Listo: environment.selfhost.ts → ${env.SUPABASE_PUBLIC_URL}`);
