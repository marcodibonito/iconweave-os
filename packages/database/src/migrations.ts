import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type SQL, sql } from 'drizzle-orm';
import { databaseUnavailableCode, safeErrorLabel } from './database-failure.js';

// Controllo delle migrazioni all'avvio di API e worker (18/11/2026, difetto osservato: con la migrazione 0026 non
// applicata il worker cadeva all'avvio su una tabella mancante). Il controllo legge e basta: non applica mai una
// migrazione, lo fa solo `pnpm db:migrate`.
//
// Criterio, lo stesso del migratore di Drizzle 0.45 (`PgDialect.migrate`, usato anche da `drizzle-kit migrate`): legge
// la riga di `drizzle.__drizzle_migrations` con `created_at` più alto e applica ogni voce del registro
// `meta/_journal.json` il cui `when` è maggiore. L'hash non decide nulla (Drizzle lo scrive e non lo confronta), quindi
// qui non si confronta: «da applicare» vuol dire esattamente «quello che `pnpm db:migrate` applicherebbe».

/** Cartella delle migrazioni SQL, fonte autorevole dello schema (da `src/` e da `dist/`). */
export const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

/** Schema e tabella in cui il migratore di Drizzle registra le migrazioni applicate (i suoi valori predefiniti). */
export const MIGRATIONS_SCHEMA = 'drizzle';
export const MIGRATIONS_TABLE = '__drizzle_migrations';

/** Una voce del registro delle migrazioni del repository. */
export interface MigrationJournalEntry {
  tag: string;
  /** Millisecondi scritti da drizzle-kit alla generazione: Drizzle li salva in `created_at`. */
  when: number;
}

/** Legge il registro `meta/_journal.json`; lancia se il file manca o non ha la forma attesa. */
export function readMigrationJournal(folder: string = migrationsFolder): MigrationJournalEntry[] {
  const parsed: unknown = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8'));
  const entries = typeof parsed === 'object' && parsed !== null && 'entries' in parsed ? parsed.entries : null;
  if (!Array.isArray(entries)) throw new Error('Registro delle migrazioni senza voci');
  return entries.map((entry: unknown) => {
    const tag = typeof entry === 'object' && entry !== null && 'tag' in entry ? entry.tag : null;
    const when = typeof entry === 'object' && entry !== null && 'when' in entry ? entry.when : null;
    if (typeof tag !== 'string' || typeof when !== 'number' || !Number.isFinite(when)) {
      throw new Error('Voce del registro delle migrazioni non valida');
    }
    return { tag, when };
  });
}

/**
 * Le voci del registro che il migratore applicherebbe: `when` maggiore dell'ultimo `created_at` applicato; tutte se non
 * ne è applicata nessuna (`null`). Pura.
 */
export function pendingFromJournal(journal: readonly MigrationJournalEntry[], lastAppliedAt: number | null): MigrationJournalEntry[] {
  return journal.filter((entry) => lastAppliedAt === null || lastAppliedAt < entry.when);
}

export interface MigrationStatus {
  /** Migrazioni del repository da applicare, nell'ordine del registro. */
  pending: MigrationJournalEntry[];
  /** La tabella delle migrazioni non esiste: il database non è mai stato migrato. */
  tableMissing: boolean;
  /** `created_at` dell'ultima migrazione applicata; `null` se nessuna. */
  lastAppliedAt: number | null;
}

/** Ciò che serve per leggere: un `db` di Drizzle o una transazione. */
interface Executor {
  execute: (query: SQL) => PromiseLike<unknown>;
}

const rowsOf = (result: unknown): Array<Record<string, unknown>> =>
  Array.isArray(result) ? (result as Array<Record<string, unknown>>) : [];

/**
 * Confronta le migrazioni del repository con quelle applicate al database. Solo letture; lancia se il database non
 * risponde (chi la chiama all'avvio usa `checkMigrationsAtStartup`, che non lancia mai).
 */
export async function pendingMigrations(
  db: Executor,
  options: { journal?: readonly MigrationJournalEntry[]; migrationsFolder?: string } = {},
): Promise<MigrationStatus> {
  const journal = options.journal ?? readMigrationJournal(options.migrationsFolder);
  const table = `${MIGRATIONS_SCHEMA}.${MIGRATIONS_TABLE}`;
  const [exists] = rowsOf(await db.execute(sql`select to_regclass(${table}) is not null as "exists"`));
  if (exists?.exists !== true) return { pending: [...journal], tableMissing: true, lastAppliedAt: null };
  const [last] = rowsOf(
    await db.execute(sql`select max(created_at)::text as "lastAppliedAt" from ${sql.identifier(MIGRATIONS_SCHEMA)}.${sql.identifier(MIGRATIONS_TABLE)}`),
  );
  const raw = last?.lastAppliedAt;
  const lastAppliedAt = typeof raw === 'string' && raw !== '' ? Number(raw) : null;
  return { pending: pendingFromJournal(journal, lastAppliedAt), tableMissing: false, lastAppliedAt };
}

/** Riga d'avviso in italiano se mancano migrazioni; `null` se il database è aggiornato. Mai query, parametri né URL. */
export function migrationWarning(status: MigrationStatus): string | null {
  const count = status.pending.length;
  if (count === 0 && !status.tableMissing) return null;
  const last = status.pending.at(-1)?.tag;
  const what = count === 1 ? '1 migrazione da applicare' : `${count} migrazioni da applicare`;
  return `Database non aggiornato: ${what}${last ? ` (ultima: ${last})` : ''}. Esegui pnpm db:migrate e riavvia.`;
}

/**
 * Controllo dell'avvio: scrive una sola riga d'avviso se mancano migrazioni e restituisce lo stato. Non lancia mai:
 * database non raggiungibile ⇒ nessuna riga (l'avvio va avanti come prima e lo segnala altrove), altro errore ⇒ un
 * avviso col solo codice. Non applica mai migrazioni.
 */
export async function checkMigrationsAtStartup(
  db: Executor,
  warn: (message: string) => void,
  options: { journal?: readonly MigrationJournalEntry[]; migrationsFolder?: string } = {},
): Promise<MigrationStatus | null> {
  let journal: readonly MigrationJournalEntry[];
  try {
    journal = options.journal ?? readMigrationJournal(options.migrationsFolder);
  } catch {
    warn('Controllo delle migrazioni non eseguito: registro delle migrazioni del repository non leggibile.');
    return null;
  }
  try {
    const status = await pendingMigrations(db, { journal });
    const message = migrationWarning(status);
    if (message) warn(message);
    return status;
  } catch (error) {
    if (databaseUnavailableCode(error) === null) warn(`Controllo delle migrazioni non riuscito (${safeErrorLabel(error)}).`);
    return null;
  }
}
