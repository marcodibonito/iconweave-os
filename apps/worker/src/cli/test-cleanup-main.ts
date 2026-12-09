import { createInterface } from 'node:readline/promises';
import { TEST_CLEANUP_DATABASE_ENV } from '@iconweave/core';
import { runTestCleanup } from '../test-cleanup/run.js';

// Punto d'ingresso di `pnpm db:test-cleanup` (puntata 77). L'indirizzo viene solo da TEST_DATABASE_URL: il `.env` non si
// legge. `--elenca` stampa e basta anche senza terminale; la cancellazione solo nel terminale del proprietario, dopo
// «sì» scritto per intero.
const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;
const ask = async (prompt: string): Promise<string> => {
  if (!rl) throw new Error('Serve un terminale interattivo.');
  return rl.question(prompt);
};

try {
  const result = await runTestCleanup({
    rawUrl: process.env[TEST_CLEANUP_DATABASE_ENV],
    args: process.argv.slice(2),
    interactive,
    ask,
    print: (line) => console.log(line),
  });
  process.exitCode = result.exitCode;
} catch (error) {
  // Ctrl-C o fine dell'input durante la domanda: prima della conferma nulla è cancellato.
  console.log(`Pulizia dei database di prova interrotta (${error instanceof Error ? error.name : 'errore'}).`);
  process.exitCode = 1;
} finally {
  rl?.close();
}
