import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCalendarSetup } from './calendar-setup.js';

// Punto d'ingresso di `pnpm calendar:setup`. Da eseguire solo nel proprio terminale, non in chat né in CI.
const root = new URL('../../../../', import.meta.url);
const args = process.argv.slice(2);
const envIndex = args.indexOf('--env');
const envPath = (envIndex >= 0 ? args[envIndex + 1] : undefined) ?? fileURLToPath(new URL('.env', root));

/** Apre l'indirizzo nel browser predefinito (macOS `open`, Linux `xdg-open`, Windows `start`). */
const openUrl = (url: string) =>
  new Promise<boolean>((resolve) => {
    const [command, commandArgs] =
      process.platform === 'darwin'
        ? ['open', [url]]
        : process.platform === 'win32'
          ? ['cmd', ['/c', 'start', '', url]]
          : ['xdg-open', [url]];
    execFile(command, commandArgs as string[], (error) => resolve(!error));
  });

const result = await runCalendarSetup({ envPath, print: (line) => console.log(line), openUrl });
process.exitCode = result.outcome === 'CONFIGURED' ? 0 : 1;
