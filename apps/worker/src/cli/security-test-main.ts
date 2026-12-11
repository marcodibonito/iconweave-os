import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSecurityTestProfileKey, type SecurityTestProfileKey } from '@iconweave/core';
import { SECURITY_TEST_DATABASE_ENV, type SecurityTestDatabase } from '../security-test/database.js';
import { runSecurityTest } from '../security-test/run.js';

// Punto d'ingresso di `pnpm security:test` (puntata 81, prove T08 e T09). Non legge il `.env`: vuole solo
// SECURITY_TEST_DATABASE_URL, un server PostgreSQL con il database di servizio `postgres` nell'indirizzo. Crea un
// database usa e getta, esegue la batteria con i soli fornitori finti, scrive il rapporto e lo cancella sempre.
// Uscita 0 solo se tutti i controlli passano e il database è stato cancellato.
//   --profilo piccolo|pieno   (predefinito pieno)
//   --output <cartella>       (predefinita docs/sicurezza/; un percorso relativo parte dalla radice del repository)
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const rawProfile = option('--profilo') ?? 'pieno';
if (!isSecurityTestProfileKey(rawProfile)) {
  console.log(`Profilo sconosciuto «${rawProfile}»: usa --profilo piccolo oppure --profilo pieno.`);
  process.exit(1);
}
const profile: SecurityTestProfileKey = rawProfile;
const outputDir = path.resolve(root, option('--output') ?? 'docs/sicurezza/');

let database: SecurityTestDatabase | null = null;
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
  const result = await runSecurityTest({
    serviceUrl: process.env[SECURITY_TEST_DATABASE_ENV],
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
  console.log(`Prove con testi ostili interrotte (${error instanceof Error ? error.name : 'errore'}).`);
  process.exitCode = 1;
}
