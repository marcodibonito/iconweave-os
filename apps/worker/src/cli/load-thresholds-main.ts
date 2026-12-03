import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { runLoadThresholds } from './load-thresholds.js';

// Punto d'ingresso di `pnpm load:thresholds` (puntata 71). Solo nel terminale del proprietario: senza un terminale
// interattivo rifiuta e non chiede nulla. Non legge il `.env` e non tocca il database: scrive soltanto
// `docs/capacita/soglie.json`, aggiungendo una versione in fondo.
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);

const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;
const ask = async (prompt: string): Promise<string> => {
  if (!rl) throw new Error('Serve un terminale interattivo.');
  return rl.question(prompt);
};

try {
  const result = await runLoadThresholds({ root, interactive, ask, print: (line) => console.log(line) });
  process.exitCode = result.exitCode;
} catch (error) {
  // Ctrl-C o fine dell'input durante una domanda: nulla è scritto prima della conferma.
  console.log(`Soglie: comando interrotto (${error instanceof Error ? error.name : 'errore'}), nulla è cambiato.`);
  process.exitCode = 1;
} finally {
  rl?.close();
}
