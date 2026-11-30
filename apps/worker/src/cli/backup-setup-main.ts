import { fileURLToPath } from 'node:url';
import { runBackupSetup } from './backup-setup.js';

// Punto d'ingresso di `pnpm backup:setup`. Da eseguire solo nel proprio terminale, non in chat né in CI.
const root = new URL('../../../../', import.meta.url);
const args = process.argv.slice(2);
const envIndex = args.indexOf('--env');
const envPath = (envIndex >= 0 ? args[envIndex + 1] : undefined) ?? fileURLToPath(new URL('.env', root));

try {
  const result = await runBackupSetup({ envPath, print: (line) => console.log(line) });
  process.exitCode = result.outcome === 'INVALID_PRESENT' ? 1 : 0;
} catch {
  // Mai valori: solo un messaggio fisso.
  console.log('Configurazione dei backup interrotta: .env non leggibile o non scrivibile.');
  process.exitCode = 1;
}
