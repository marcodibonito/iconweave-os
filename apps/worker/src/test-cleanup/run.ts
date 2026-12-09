import {
  checkTestCleanupUrl,
  formatDatabaseSize,
  TEST_CLEANUP_DATABASE_ENV,
  TEST_DATABASE_KIND_TEXT,
} from '@iconweave/core';
import {
  openTestDatabaseServer,
  safeErrorLabel,
  type TestDatabaseDropOutcome,
  type TestDatabaseInfo,
  type TestDatabaseServer,
} from '@iconweave/database';
import { isExplicitYes } from '../cli/load-thresholds.js';

// `pnpm db:test-cleanup` (puntata 77): elenca i database usa e getta rimasti sul server locale dopo prove interrotte e,
// solo nel terminale del proprietario e dopo «sì», li cancella uno per uno con `drop database` senza `force`. Indirizzo
// solo da TEST_DATABASE_URL (database di servizio `postgres` di un server locale), mai dal `.env`. Nessuna migrazione,
// nessuna scrittura in un database esistente, nessun audit. Data di creazione non mostrata: PostgreSQL non la conserva
// in `pg_database` e leggerla dai file chiede un superutente.

export type TestCleanupOutcome =
  | 'LISTED'
  | 'NOTHING_TO_DO'
  | 'ALL_IN_USE'
  | 'CANCELLED'
  | 'DROPPED'
  | 'PARTIAL'
  | 'NOT_INTERACTIVE'
  | 'INVALID_ARGS'
  | 'INVALID_URL'
  | 'SERVER_ERROR';

export interface TestCleanupDropResult {
  name: string;
  sizeBytes: number | null;
  outcome: TestDatabaseDropOutcome;
}

export interface TestCleanupResult {
  outcome: TestCleanupOutcome;
  exitCode: 0 | 1;
  /** Candidati trovati (vuoto se il comando si è fermato prima dell'elenco). */
  databases: TestDatabaseInfo[];
  results: TestCleanupDropResult[];
}

export interface RunTestCleanupInput {
  /** Valore di TEST_DATABASE_URL. */
  rawUrl: string | undefined;
  /** Argomenti dopo il comando: solo `--elenca` è ammesso. */
  args: readonly string[];
  /** Standard input e output sono un terminale interattivo. Senza, la cancellazione rifiuta e non chiede nulla. */
  interactive: boolean;
  ask: (prompt: string) => Promise<string>;
  print: (line: string) => void;
  /** Collegamento al server; le prove lo sostituiscono solo se serve, il predefinito è quello vero. */
  open?: (url: string) => TestDatabaseServer;
}

export const TEST_CLEANUP_LIST_FLAG = '--elenca';

export function parseTestCleanupArgs(args: readonly string[]): { ok: true; listOnly: boolean } | { ok: false; message: string } {
  let listOnly = false;
  for (const arg of args) {
    if (arg === '--') continue;
    if (arg === TEST_CLEANUP_LIST_FLAG) {
      listOnly = true;
      continue;
    }
    return { ok: false, message: `Argomento non riconosciuto: «${arg}». Si ammette solo ${TEST_CLEANUP_LIST_FLAG}.` };
  }
  return { ok: true, listOnly };
}

const connectionsText = (count: number) => (count === 1 ? '1 connessione aperta' : `${count} connessioni aperte`);

function describeDatabase(info: TestDatabaseInfo): string {
  const base = `  ${info.name} — ${TEST_DATABASE_KIND_TEXT[info.kind]}, ${formatDatabaseSize(info.sizeBytes)}, ${connectionsText(info.connections)}`;
  return info.connections > 0 ? `${base}: in uso, saltato` : base;
}

function describeDrop(result: TestCleanupDropResult): string {
  const { name, outcome } = result;
  switch (outcome.status) {
    case 'dropped':
      return `  ${name}: cancellato (${formatDatabaseSize(result.sizeBytes)} liberati)`;
    case 'in_use':
      return `  ${name}: NON cancellato, in uso${outcome.connections ? ` (${connectionsText(outcome.connections)})` : ''}; resta sul server`;
    case 'missing':
      return `  ${name}: non più presente, nulla da fare`;
    case 'refused':
      return `  ${name}: NON cancellato, il nome non è più ammesso`;
    case 'failed':
      return `  ${name}: NON cancellato (codice ${outcome.code})`;
  }
}

const sumSizes = (items: readonly { sizeBytes: number | null }[]) => {
  const known = items.filter((item) => item.sizeBytes !== null);
  const total = known.reduce((sum, item) => sum + (item.sizeBytes ?? 0), 0);
  return { total, unknown: items.length - known.length };
};

const sizeSummary = (items: readonly { sizeBytes: number | null }[]) => {
  const { total, unknown } = sumSizes(items);
  return unknown === 0 ? formatDatabaseSize(total) : `${formatDatabaseSize(total)} (più ${unknown} di dimensione non nota)`;
};

export async function runTestCleanup(input: RunTestCleanupInput): Promise<TestCleanupResult> {
  const { print } = input;
  const stop = (outcome: TestCleanupOutcome, exitCode: 0 | 1, databases: TestDatabaseInfo[] = [], results: TestCleanupDropResult[] = []) => ({
    outcome,
    exitCode,
    databases,
    results,
  });

  const args = parseTestCleanupArgs(input.args);
  if (!args.ok) {
    print(`${args.message} Nulla è stato cancellato.`);
    return stop('INVALID_ARGS', 1);
  }
  const checked = checkTestCleanupUrl(input.rawUrl);
  if (!checked.ok) {
    print(`${checked.message} Nulla è stato cancellato.`);
    return stop('INVALID_URL', 1);
  }
  if (!args.listOnly && !input.interactive) {
    print(
      `pnpm db:test-cleanup cancella solo nel tuo terminale (serve un terminale interattivo): nulla è stato cancellato. Per vedere l'elenco usa ${TEST_CLEANUP_LIST_FLAG}.`,
    );
    return stop('NOT_INTERACTIVE', 1);
  }

  const server = (input.open ?? openTestDatabaseServer)(checked.url);
  try {
    print(`Server: ${checked.masked} (${TEST_CLEANUP_DATABASE_ENV})`);
    let databases: TestDatabaseInfo[];
    try {
      databases = (await server.list()).databases;
    } catch (error) {
      print(`Non riesco a leggere i database del server (${safeErrorLabel(error)}). Nulla è stato cancellato.`);
      return stop('SERVER_ERROR', 1);
    }
    if (databases.length === 0) {
      print('Nessun database di prova rimasto sul server.');
      return stop('NOTHING_TO_DO', 0);
    }
    const deletable = databases.filter((info) => info.connections === 0);
    const skipped = databases.filter((info) => info.connections > 0);
    print(`Database di prova rimasti: ${databases.length} (${sizeSummary(databases)}).`);
    for (const info of databases) print(describeDatabase(info));
    print('La data di creazione non è mostrata: PostgreSQL non la conserva in modo leggibile senza un superutente.');

    if (args.listOnly) {
      print(`Solo elenco: nulla è stato cancellato. Cancellabili adesso: ${deletable.length}; in uso: ${skipped.length}.`);
      return stop('LISTED', 0, databases);
    }
    if (deletable.length === 0) {
      print('Tutti i database di prova sono in uso: nulla è stato cancellato.');
      return stop('ALL_IN_USE', 1, databases);
    }

    print('');
    print(`Da cancellare: ${deletable.length} database, ${sizeSummary(deletable)}. La cancellazione non si annulla.`);
    for (const info of deletable) print(`  ${info.name}`);
    if (skipped.length > 0) print(`Saltati perché in uso: ${skipped.map((info) => info.name).join(', ')}.`);
    if (!isExplicitYes(await input.ask('Confermi? Scrivi «sì» per cancellare: '))) {
      print('Nessuna conferma: nulla è stato cancellato.');
      return stop('CANCELLED', 0, databases);
    }

    const results: TestCleanupDropResult[] = [];
    for (const info of deletable) {
      let outcome: TestDatabaseDropOutcome;
      try {
        outcome = await server.drop(info.name);
      } catch (error) {
        outcome = { status: 'failed', code: safeErrorLabel(error) };
      }
      const result = { name: info.name, sizeBytes: info.sizeBytes, outcome };
      results.push(result);
      print(describeDrop(result));
    }
    const dropped = results.filter((result) => result.outcome.status === 'dropped');
    const gone = results.filter((result) => result.outcome.status === 'dropped' || result.outcome.status === 'missing');
    const notDropped = results.length - gone.length + skipped.length;
    print(`Cancellati: ${dropped.length} di ${databases.length}; spazio liberato: ${sizeSummary(dropped)}.`);
    if (notDropped > 0) {
      print(`Restano sul server: ${notDropped} database di prova.`);
      return stop('PARTIAL', 1, databases, results);
    }
    return stop('DROPPED', 0, databases, results);
  } finally {
    await server.close().catch(() => undefined);
  }
}
