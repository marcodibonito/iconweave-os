import { describe, expect, it } from 'vitest';
import type { SQL } from 'drizzle-orm';
import {
  checkMigrationsAtStartup,
  type MigrationJournalEntry,
  migrationWarning,
  pendingFromJournal,
  pendingMigrations,
  readMigrationJournal,
} from '../src/migrations.js';

// Controllo delle migrazioni all'avvio (18/11/2026): stesso criterio del migratore di Drizzle (`created_at` più alto
// contro `when` del registro). Qui senza database: un esecutore finto risponde alle due letture.

const JOURNAL: MigrationJournalEntry[] = [
  { tag: '0000_fondamenta', when: 1000 },
  { tag: '0001_contabile_crm', when: 2000 },
  { tag: '0002_accesso_proprietario', when: 3000 },
];

/** Esecutore finto: la prima lettura dice se la tabella esiste, la seconda l'ultimo `created_at` (testo, come `::text`). */
function fakeDb(state: { tableExists: boolean; lastAppliedAt: string | null } | Error) {
  const queries: SQL[] = [];
  return {
    queries,
    execute: async (query: SQL) => {
      queries.push(query);
      if (state instanceof Error) throw state;
      return queries.length === 1 ? [{ exists: state.tableExists }] : [{ lastAppliedAt: state.lastAppliedAt }];
    },
  };
}

/** Come lo costruisce Drizzle 0.45: messaggio con query e parametri, causa di PostgreSQL con il SQLSTATE. */
function drizzleError(code: string): Error {
  const cause = Object.assign(new Error('relation does not exist'), { code });
  return Object.assign(new Error('Failed query: select … params: proprietario.finto@example.test'), {
    name: 'DrizzleQueryError',
    query: 'select $1',
    params: ['proprietario.finto@example.test'],
    cause,
  });
}

describe('pendingFromJournal', () => {
  it('nessuna da applicare quando l’ultima applicata è l’ultima del registro', () => {
    expect(pendingFromJournal(JOURNAL, 3000)).toEqual([]);
  });

  it('da applicare le voci con `when` maggiore dell’ultima applicata, nell’ordine del registro', () => {
    expect(pendingFromJournal(JOURNAL, 1000).map((entry) => entry.tag)).toEqual(['0001_contabile_crm', '0002_accesso_proprietario']);
  });

  it('tutte quando non ne è applicata nessuna', () => {
    expect(pendingFromJournal(JOURNAL, null)).toHaveLength(3);
  });

  it('una voce più vecchia dell’ultima applicata non conta (Drizzle non la applicherebbe)', () => {
    expect(pendingFromJournal([{ tag: '0000_vecchia', when: 500 }, ...JOURNAL], 3000)).toEqual([]);
  });
});

describe('pendingMigrations', () => {
  it('database aggiornato: nessuna migrazione da applicare, nessun avviso', async () => {
    const status = await pendingMigrations(fakeDb({ tableExists: true, lastAppliedAt: '3000' }), { journal: JOURNAL });
    expect(status).toEqual({ pending: [], tableMissing: false, lastAppliedAt: 3000 });
    expect(migrationWarning(status)).toBeNull();
  });

  it('due migrazioni mancanti: avviso con il numero e l’ultima', async () => {
    const status = await pendingMigrations(fakeDb({ tableExists: true, lastAppliedAt: '1000' }), { journal: JOURNAL });
    expect(status.pending).toHaveLength(2);
    expect(migrationWarning(status)).toBe(
      'Database non aggiornato: 2 migrazioni da applicare (ultima: 0002_accesso_proprietario). Esegui pnpm db:migrate e riavvia.',
    );
  });

  it('una sola mancante: singolare', async () => {
    const status = await pendingMigrations(fakeDb({ tableExists: true, lastAppliedAt: '2000' }), { journal: JOURNAL });
    expect(migrationWarning(status)).toBe(
      'Database non aggiornato: 1 migrazione da applicare (ultima: 0002_accesso_proprietario). Esegui pnpm db:migrate e riavvia.',
    );
  });

  it('tabella delle migrazioni assente: tutte da applicare, una sola lettura', async () => {
    const db = fakeDb({ tableExists: false, lastAppliedAt: null });
    const status = await pendingMigrations(db, { journal: JOURNAL });
    expect(status).toEqual({ pending: JOURNAL, tableMissing: true, lastAppliedAt: null });
    expect(db.queries).toHaveLength(1);
    expect(migrationWarning(status)).toBe(
      'Database non aggiornato: 3 migrazioni da applicare (ultima: 0002_accesso_proprietario). Esegui pnpm db:migrate e riavvia.',
    );
  });

  it('tabella presente ma vuota: tutte da applicare', async () => {
    const status = await pendingMigrations(fakeDb({ tableExists: true, lastAppliedAt: null }), { journal: JOURNAL });
    expect(status.pending).toHaveLength(3);
    expect(status.tableMissing).toBe(false);
  });
});

describe('checkMigrationsAtStartup', () => {
  it('scrive una sola riga quando mancano migrazioni', async () => {
    const warnings: string[] = [];
    await checkMigrationsAtStartup(fakeDb({ tableExists: true, lastAppliedAt: '1000' }), (line) => warnings.push(line), { journal: JOURNAL });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Database non aggiornato: 2 migrazioni/);
  });

  it('nessuna riga con il database aggiornato', async () => {
    const warnings: string[] = [];
    const status = await checkMigrationsAtStartup(fakeDb({ tableExists: true, lastAppliedAt: '3000' }), (line) => warnings.push(line), {
      journal: JOURNAL,
    });
    expect(status?.pending).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('database non raggiungibile: non lancia e non scrive', async () => {
    const warnings: string[] = [];
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });
    await expect(checkMigrationsAtStartup(fakeDb(refused), (line) => warnings.push(line), { journal: JOURNAL })).resolves.toBeNull();
    expect(warnings).toEqual([]);
  });

  it('altro errore del database: non lancia, avviso col solo SQLSTATE, mai parametri né messaggio', async () => {
    const warnings: string[] = [];
    await expect(checkMigrationsAtStartup(fakeDb(drizzleError('42501')), (line) => warnings.push(line), { journal: JOURNAL })).resolves.toBeNull();
    expect(warnings).toEqual(['Controllo delle migrazioni non riuscito (SQLSTATE 42501).']);
    expect(warnings.join()).not.toContain('example.test');
  });

  it('registro del repository illeggibile: avviso, nessuna lettura sul database', async () => {
    const warnings: string[] = [];
    const db = fakeDb({ tableExists: true, lastAppliedAt: '3000' });
    await expect(checkMigrationsAtStartup(db, (line) => warnings.push(line), { migrationsFolder: '/cartella/inesistente' })).resolves.toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/registro delle migrazioni del repository non leggibile/);
    expect(db.queries).toHaveLength(0);
  });
});

describe('readMigrationJournal', () => {
  it('legge il registro vero del repository, in ordine crescente di `when`', () => {
    const journal = readMigrationJournal();
    expect(journal[0]?.tag).toBe('0000_fondamenta');
    expect(journal.length).toBeGreaterThan(20);
    for (let i = 1; i < journal.length; i++) expect(journal[i]!.when).toBeGreaterThan(journal[i - 1]!.when);
  });
});
