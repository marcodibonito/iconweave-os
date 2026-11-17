import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runChatGptSetup } from './chatgpt-setup.js';

// Punto d'ingresso di `pnpm chatgpt:setup` (con `--riautorizza` per rifare l'accesso con il client già registrato).
// Da eseguire solo nel proprio terminale, non in chat, in CI o in un processo senza terminale.
const root = new URL('../../../../', import.meta.url);
const args = process.argv.slice(2);
const envIndex = args.indexOf('--env');
const envPath = (envIndex >= 0 ? args[envIndex + 1] : undefined) ?? fileURLToPath(new URL('.env', root));
const reauthorize = args.includes('--riautorizza');

/** Apre l'indirizzo nel browser predefinito con il comando di sistema (macOS `open`, Linux `xdg-open`, Windows `start`). */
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

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.log('pnpm chatgpt:setup si esegue solo nel tuo terminale (serve un terminale interattivo): nulla è cambiato.');
  process.exitCode = 1;
} else {
  const result = await runChatGptSetup({
    envPath,
    projectRoot: fileURLToPath(root),
    reauthorize,
    print: (line) => console.log(line),
    openUrl,
  });
  process.exitCode = result.outcome === 'CONFIGURED' ? 0 : 1;
}
