import { fileURLToPath } from 'node:url';
import { runOwnerSetup } from './owner-setup.js';

// Punto d'ingresso di `pnpm owner:setup`. Da eseguire nel proprio terminale, non in chat né in CI.
const root = new URL('../../../../', import.meta.url);
const args = process.argv.slice(2);
const envIndex = args.indexOf('--env');
const envPath = envIndex >= 0 && args[envIndex + 1] ? args[envIndex + 1] : fileURLToPath(new URL('.env', root));

await runOwnerSetup({
  envPath: envPath ?? fileURLToPath(new URL('.env', root)),
  examplePath: fileURLToPath(new URL('.env.example', root)),
  print: (line) => console.log(line),
  show: args.includes('--mostra'),
});
