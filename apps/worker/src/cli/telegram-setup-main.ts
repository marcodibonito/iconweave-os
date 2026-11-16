import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { runTelegramSetup } from './telegram-setup.js';

// Punto d'ingresso di `pnpm telegram:setup`. Da eseguire solo nel proprio terminale, non in chat né in CI.
const root = new URL('../../../../', import.meta.url);
const args = process.argv.slice(2);
const envIndex = args.indexOf('--env');
const envPath = (envIndex >= 0 ? args[envIndex + 1] : undefined) ?? fileURLToPath(new URL('.env', root));

const ask = async (prompt: string): Promise<string> => {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(prompt);
  } finally {
    rl.close();
  }
};

/** Lettura senza eco: il terminale non mostra ciò che si incolla. Senza terminale interattivo si rifiuta. */
const askSecret = (prompt: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const input = process.stdin;
    if (!input.isTTY) {
      reject(new Error('Serve un terminale interattivo per incollare il token senza mostrarlo.'));
      return;
    }
    process.stdout.write(prompt);
    let value = '';
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');
    const done = (result: string | null) => {
      input.setRawMode(false);
      input.pause();
      input.removeListener('data', onData);
      process.stdout.write('\n');
      if (result === null) reject(new Error('Interrotto.'));
      else resolve(result);
    };
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') return done(value);
        if (char === '\u0003') return done(null);
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ') value += char;
      }
    };
    input.on('data', onData);
  });

try {
  const result = await runTelegramSetup({ envPath, print: (line) => console.log(line), ask, askSecret });
  process.exitCode = result.outcome === 'CONFIGURED' ? 0 : 1;
} catch (error) {
  // Mai il valore inserito: solo il messaggio fisso dell'errore locale.
  console.log(error instanceof Error && /^(Serve|Interrotto)/.test(error.message) ? error.message : 'Configurazione interrotta.');
  process.exitCode = 1;
}
