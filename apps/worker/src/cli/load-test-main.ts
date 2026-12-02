import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLoadTestProfileKey, type LoadTestProfileKey } from '@iconweave/core';
import { LOAD_TEST_DATABASE_ENV, type LoadTestDatabase } from '../load-test/database.js';
import { runLoadTest } from '../load-test/run.js';

// Punto d'ingresso di `pnpm load:test` (puntata 67). Non legge il `.env`: vuole solo LOAD_TEST_DATABASE_URL, un server
// PostgreSQL con il database di servizio `postgres` nell'indirizzo. Crea un database usa e getta, lo carica con i soli
// fornitori finti, scrive il rapporto e lo cancella sempre. Uscita 0 solo se tutti i controlli passano.
//   --profilo piccolo|pieno   (predefinito pieno)
//   --output <cartella>       (predefinita docs/capacita/; un percorso relativo parte dalla radice del repository)
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const rawProfile = option('--profilo') ?? 'pieno';
if (!isLoadTestProfileKey(rawProfile)) {
  console.log(`Profilo sconosciuto «${rawProfile}»: usa --profilo piccolo oppure --profilo pieno.`);
  process.exit(1);
}
const profile: LoadTestProfileKey = rawProfile;
const output = option('--output') ?? 'docs/capacita/';
const outputDir = path.resolve(root, output);

let database: LoadTestDatabase | null = null;
let stopping = false;
const interrupt = (signal: string) => {
  if (stopping) return;
  stopping = true;
  console.log(`Interruzione (${signal}): cancello il database usa e getta e mi fermo.`);
  const drop = database ? database.drop().catch(() => false) : Promise.resolve(true);
  void drop.then((ok) => {
    if (!ok && database) console.log(`Attenzione: il database ${database.name} non è stato cancellato: toglilo a mano.`);
    process.exit(1);
  });
};
process.once('SIGINT', () => interrupt('SIGINT'));
process.once('SIGTERM', () => interrupt('SIGTERM'));

try {
  const result = await runLoadTest({
    serviceUrl: process.env[LOAD_TEST_DATABASE_ENV],
    profile,
    outputDir,
    root,
    print: (line) => console.log(line),
    onDatabase: (created) => {
      database = created;
    },
  });
  if (result.status === 'rejected') console.log(result.message);
  process.exitCode = result.exitCode;
} catch (error) {
  // Mai il testo dell'errore: potrebbe contenere l'indirizzo del database.
  console.log(`Prova sotto carico interrotta (${error instanceof Error ? error.name : 'errore'}).`);
  process.exitCode = 1;
}
// pg-boss e i timer delle chiamate appese possono tenere vivo il processo: si esce con il codice deciso.
process.exit(process.exitCode ?? 0);
