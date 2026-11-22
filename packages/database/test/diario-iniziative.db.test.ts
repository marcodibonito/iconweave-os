import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyInitiativeTransition,
  createDatabase,
  type Database,
  EMPTY_SPENDING_SUMS,
  type InitiativeContent,
  type InitiativeJournalInsert,
  type InitiativeRow,
  insertInitiative,
  insertInitiativeJournalEntry,
  listInitiativeJournal,
  readInitiativeJournalEntry,
  readInitiativeSpendingSums,
  sql as dsql,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Diario delle iniziative (migrazione 0044), su PostgreSQL reale: forma per tipo, importi e giorni, stati in cui il
// diario si scrive (anche con un cambio di stato in corsa), storno solo di una spesa della stessa iniziativa con lo
// stesso importo e al più uno (anche in corsa), sola aggiunta, isolamento tra aziende, totali con una lettura aggregata.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
}
let A: Org;
let B: Org;

const NOW = new Date('2026-11-22T09:00:00.000Z');
/** Oggi nel fuso Europe/Rome secondo l'orologio del database (quello che usa il trigger). */
let today: string;

async function freshOrg(): Promise<Org> {
  const seeded = await seedOwner(db, {
    organizationName: `Azienda ${randomBytes(3).toString('hex')}`,
    email: `${randomBytes(4).toString('hex')}@example.test`,
    fullName: 'X',
  });
  return { org: seeded.organizationId, user: seeded.userId };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 6, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  closeDb = connection.close;
  A = await freshOrg();
  B = await freshOrg();
  const [row] = await sql`select ((now() at time zone 'Europe/Rome')::date)::text as d`;
  today = row?.d as string;
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const READY: InitiativeContent = {
  title: 'Prova di un assistente',
  objective: 'Capire se serve',
  responsibleAgentKey: 'rnd',
  evidence: [{ source: 'Colloqui', certainty: 'fact', note: null }],
  risks: [],
  alternatives: ['Non fare nulla', 'Comprarlo', 'Svilupparlo'],
  maxCostEur: '500.00',
  deadline: '2030-12-31',
  environment: null,
  completionCriterion: 'Tre prove riuscite',
  stopRule: 'Ci si ferma oltre 500 €',
  leadId: null,
  opportunityId: null,
};

async function advance(org: Org, row: InitiativeRow, path: readonly string[]): Promise<InitiativeRow> {
  let current = row;
  for (const to of path) {
    const reason = ['REJECTED', 'BLOCKED', 'CANCELLED'].includes(to) || (current.status === 'UNDER_REVIEW' && to === 'IN_PROGRESS') ? 'Motivo' : null;
    const report =
      to === 'COMPLETED' ? { outcome: 'goal_met', actualCostEur: '100.00', decision: 'stop', report: 'Fatto.', reviewedBy: org.user } : undefined;
    const next = await db.transaction((tx) =>
      applyInitiativeTransition(tx, {
        organizationId: org.org, id: current.id, expectedVersion: current.version, from: current.status, to, reason,
        actor: { userId: org.user }, report, now: NOW,
      }),
    );
    if (!next) throw new Error(`Transizione ${current.status} → ${to} non applicata`);
    current = next;
  }
  return current;
}

const TO_AUTHORIZED = ['PROPOSED', 'EVALUATING', 'AUTHORIZED'] as const;

async function initiative(org: Org, path: readonly string[] = TO_AUTHORIZED): Promise<InitiativeRow> {
  const row = await db.transaction((tx) =>
    insertInitiative(tx, { ...READY, organizationId: org.org, origin: 'owner', kind: 'strategic', createdBy: org.user, now: NOW }),
  );
  return advance(org, row, path);
}

const entry = (org: Org, ini: { id: string }, fields: Partial<InitiativeJournalInsert> = {}): InitiativeJournalInsert => ({
  organizationId: org.org,
  initiativeId: ini.id,
  kind: 'note',
  text: 'Avanzamento',
  source: null,
  certainty: null,
  amountEur: null,
  spentOn: null,
  reversesId: null,
  createdBy: org.user,
  now: NOW,
  ...fields,
});

const write = (input: InitiativeJournalInsert) => db.transaction((tx) => insertInitiativeJournalEntry(tx, input));
const expense = (org: Org, ini: { id: string }, amountEur: string, spentOn = today) =>
  write(entry(org, ini, { kind: 'expense', text: 'Spesa', amountEur, spentOn }));
const reversal = (org: Org, ini: { id: string }, target: { id: string; amountEur: string | null }, fields: Partial<InitiativeJournalInsert> = {}) =>
  write(entry(org, ini, { kind: 'expense_reversal', text: 'Storno', amountEur: target.amountEur, spentOn: today, reversesId: target.id, ...fields }));

/** Inserimento grezzo, per i vincoli che il codice non lascerebbe passare. */
const raw = (org: Org, ini: { id: string }, fields: Record<string, unknown>) =>
  sql`insert into initiative_journal_entries ${sql({
    organization_id: org.org,
    initiative_id: ini.id,
    kind: 'note',
    text: 'Testo',
    created_by: org.user,
    ...fields,
  })} returning id`;

describe('forma per tipo', () => {
  it('nota, risultato, spesa: ognuno con i suoi campi', async () => {
    const ini = await initiative(A);
    const note = await write(entry(A, ini));
    expect(note).toMatchObject({ kind: 'note', source: null, certainty: null, amountEur: null, spentOn: null, reversesId: null });
    const finding = await write(entry(A, ini, { kind: 'finding', text: 'Serve', source: 'Due colloqui', certainty: 'inference' }));
    expect(finding).toMatchObject({ source: 'Due colloqui', certainty: 'inference' });
    const spent = await expense(A, ini, '120.5');
    expect(spent).toMatchObject({ amountEur: '120.50', spentOn: today });
  });

  it('tipo, testo, fonte e certezza', async () => {
    const ini = await initiative(A);
    // un tipo sconosciuto non è né nota né spesa: lo rifiutano anche i controlli di importo e fonte, oltre a quello del tipo
    await rejects(raw(A, ini, { kind: 'altro' }), /initiative_journal_entries_(kind|amount|finding)_ck/);
    const [kindCheck] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'initiative_journal_entries_kind_ck'`;
    expect(kindCheck?.def).toContain("'note'::text, 'finding'::text, 'expense'::text, 'expense_reversal'::text");
    await rejects(raw(A, ini, { text: '  ' }), /initiative_journal_entries_text_ck/);
    await rejects(raw(A, ini, { text: 'x'.repeat(2001) }), /initiative_journal_entries_text_ck/);
    await rejects(raw(A, ini, { kind: 'finding' }), /initiative_journal_entries_finding_ck/);
    await rejects(raw(A, ini, { kind: 'finding', source: 'Fonte' }), /initiative_journal_entries_finding_ck/);
    await rejects(raw(A, ini, { source: 'Fonte' }), /initiative_journal_entries_finding_ck/);
    await rejects(raw(A, ini, { kind: 'finding', source: ' ', certainty: 'fact' }), /initiative_journal_entries_source_ck/);
    await rejects(raw(A, ini, { kind: 'finding', source: 'x'.repeat(501), certainty: 'fact' }), /initiative_journal_entries_source_ck/);
    await rejects(raw(A, ini, { kind: 'finding', source: 'Fonte', certainty: 'certo' }), /initiative_journal_entries_certainty_ck/);
  });

  it('importo e giorno: obbligatori per spesa e storno, vietati per nota e risultato, importo maggiore di zero', async () => {
    const ini = await initiative(A);
    await rejects(raw(A, ini, { kind: 'expense', spent_on: today }), /initiative_journal_entries_amount_ck/);
    await rejects(raw(A, ini, { kind: 'expense', amount_eur: '10' }), /initiative_journal_entries_amount_ck/);
    await rejects(raw(A, ini, { kind: 'expense', amount_eur: '0', spent_on: today }), /initiative_journal_entries_amount_ck/);
    await rejects(raw(A, ini, { kind: 'expense', amount_eur: '-5', spent_on: today }), /initiative_journal_entries_amount_ck/);
    await rejects(raw(A, ini, { amount_eur: '10', spent_on: today }), /initiative_journal_entries_amount_ck/);
    await rejects(raw(A, ini, { spent_on: today }), /initiative_journal_entries_amount_ck/);
    await rejects(
      raw(A, ini, { kind: 'finding', source: 'F', certainty: 'fact', amount_eur: '3', spent_on: today }),
      /initiative_journal_entries_amount_ck/,
    );
  });

  it('giorno della spesa: oggi sì, nel futuro no (fuso Europe/Rome, ora del database)', async () => {
    const ini = await initiative(A);
    await expect(expense(A, ini, '10', today)).resolves.toBeDefined();
    await expect(expense(A, ini, '10', '2020-01-01')).resolves.toBeDefined();
    const [tomorrow] = await sql`select (((now() at time zone 'Europe/Rome')::date + 1))::text as d`;
    await rejects(expense(A, ini, '10', tomorrow?.d as string), /initiative_journal_future_date/);
  });

  it('il collegamento alla spesa solo e sempre per lo storno', async () => {
    const ini = await initiative(A);
    const spent = await expense(A, ini, '50');
    await rejects(raw(A, ini, { kind: 'expense_reversal', amount_eur: '50', spent_on: today }), /initiative_journal_entries_reverses_ck/);
    await rejects(raw(A, ini, { kind: 'expense', amount_eur: '50', spent_on: today, reverses_id: spent.id }), /initiative_journal_entries_reverses_ck/);
    const id = crypto.randomUUID();
    await rejects(
      raw(A, ini, { id, kind: 'expense_reversal', amount_eur: '50', spent_on: today, reverses_id: id }),
      /initiative_journal_entries_reverses_self_ck/,
    );
  });
});

describe('stati in cui il diario si scrive', () => {
  it('aperto in AUTHORIZED, IN_PROGRESS, BLOCKED e UNDER_REVIEW', async () => {
    const ini = await initiative(A);
    await write(entry(A, ini, { text: 'Autorizzata' }));
    const inProgress = await advance(A, ini, ['IN_PROGRESS']);
    await write(entry(A, inProgress, { text: 'In corso' }));
    const blocked = await advance(A, inProgress, ['BLOCKED']);
    await write(entry(A, blocked, { text: 'Bloccata' }));
    const review = await advance(A, blocked, ['IN_PROGRESS', 'UNDER_REVIEW']);
    await expense(A, review, '10');
    const page = await listInitiativeJournal(db, { organizationId: A.org, initiativeId: ini.id, limit: 50, offset: 0 });
    expect(page.total).toBe(4);
  });

  it('chiuso prima dell’autorizzazione e dopo la chiusura, con lo stato nel messaggio', async () => {
    for (const path of [[], ['PROPOSED'], ['PROPOSED', 'EVALUATING'], ['PROPOSED', 'EVALUATING', 'REJECTED'], ['CANCELLED']]) {
      const ini = await initiative(A, path);
      await rejects(write(entry(A, ini)), new RegExp(`initiative_journal_closed: .* ${ini.status}`));
    }
    const done = await initiative(A, [...TO_AUTHORIZED, 'IN_PROGRESS', 'UNDER_REVIEW', 'COMPLETED']);
    await rejects(expense(A, done, '10'), /initiative_journal_closed: .* COMPLETED/);
  });

  it('una voce scritta mentre un’altra transazione chiude l’iniziativa: il cambio di stato aspetta, poi la voce non passa', async () => {
    const ini = await initiative(A, [...TO_AUTHORIZED, 'IN_PROGRESS']);
    // prima la chiusura (annullamento) tiene la riga, poi la voce: aspetta il commit e trova CANCELLED
    const results = await Promise.allSettled([
      db.transaction(async (tx) => {
        await applyInitiativeTransition(tx, {
          organizationId: A.org, id: ini.id, expectedVersion: ini.version, from: 'IN_PROGRESS', to: 'CANCELLED', reason: 'Basta',
          actor: { userId: A.user }, now: NOW,
        });
        await tx.execute(postgresSleep(0.2));
      }),
      db.transaction(async (tx) => {
        await tx.execute(postgresSleep(0.05));
        await insertInitiativeJournalEntry(tx, entry(A, ini, { text: 'In ritardo' }));
      }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    await rejects(Promise.reject((results[1] as PromiseRejectedResult).reason), /initiative_journal_closed: .* CANCELLED/);
  });

  it('una voce che tiene la riga fa aspettare il cambio di stato, che poi passa: la voce è stata scritta da aperta', async () => {
    const ini = await initiative(A, [...TO_AUTHORIZED, 'IN_PROGRESS']);
    const order: string[] = [];
    const results = await Promise.allSettled([
      db.transaction(async (tx) => {
        await insertInitiativeJournalEntry(tx, entry(A, ini, { text: 'Prima della chiusura' }));
        await tx.execute(postgresSleep(0.2));
        order.push('voce');
      }),
      db.transaction(async (tx) => {
        await tx.execute(postgresSleep(0.05));
        await applyInitiativeTransition(tx, {
          organizationId: A.org, id: ini.id, expectedVersion: ini.version, from: 'IN_PROGRESS', to: 'CANCELLED', reason: 'Basta',
          actor: { userId: A.user }, now: NOW,
        });
        order.push('stato');
      }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(order).toEqual(['voce', 'stato']);
    const page = await listInitiativeJournal(db, { organizationId: A.org, initiativeId: ini.id, limit: 50, offset: 0 });
    expect(page.items.map((row) => row.text)).toEqual(['Prima della chiusura']);
  });
});

describe('storni', () => {
  it('lo storno di una spesa: stesso importo, collegato, una volta sola', async () => {
    const ini = await initiative(A);
    const spent = await expense(A, ini, '80.10');
    await rejects(reversal(A, ini, spent, { amountEur: '80.00' }), /initiative_journal_not_reversible: .*stesso importo/);
    const back = await reversal(A, ini, spent);
    expect(back).toMatchObject({ kind: 'expense_reversal', amountEur: '80.10', reversesId: spent.id });
    await rejects(reversal(A, ini, spent), /initiative_journal_entries_reversal_uq/);
  });

  it('solo una spesa: una nota, un risultato o uno storno non si stornano', async () => {
    const ini = await initiative(A);
    const note = await write(entry(A, ini));
    await rejects(reversal(A, ini, { id: note.id, amountEur: '10.00' }), /initiative_journal_not_reversible/);
    const spent = await expense(A, ini, '10');
    const back = await reversal(A, ini, spent);
    await rejects(reversal(A, ini, back), /initiative_journal_not_reversible/);
  });

  it('una spesa di un’altra iniziativa o di un’altra azienda non si storna', async () => {
    const one = await initiative(A);
    const two = await initiative(A);
    const spent = await expense(A, one, '10');
    await rejects(reversal(A, two, spent), /initiative_journal_not_reversible|initiative_journal_entries_reverses_id_fkey/);
    const other = await initiative(B);
    await rejects(reversal(B, other, spent), /initiative_journal_not_reversible|initiative_journal_entries_reverses_id_fkey/);
  });

  it('due storni della stessa spesa in corsa: ne passa uno solo', async () => {
    const ini = await initiative(A);
    const spent = await expense(A, ini, '99.99');
    const results = await Promise.allSettled([
      db.transaction(async (tx) => {
        await insertInitiativeJournalEntry(tx, entry(A, ini, { kind: 'expense_reversal', text: 'Primo', amountEur: '99.99', spentOn: today, reversesId: spent.id }));
        await tx.execute(postgresSleep(0.2));
      }),
      db.transaction(async (tx) => {
        await tx.execute(postgresSleep(0.05));
        await insertInitiativeJournalEntry(tx, entry(A, ini, { kind: 'expense_reversal', text: 'Secondo', amountEur: '99.99', spentOn: today, reversesId: spent.id }));
      }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    await rejects(Promise.reject((results[1] as PromiseRejectedResult).reason), /initiative_journal_entries_reversal_uq/);
    const sums = await readInitiativeSpendingSums(db, A.org, [ini.id]);
    expect(sums.get(ini.id)).toEqual({ expensesEur: '99.99', reversalsEur: '99.99', expenseCount: 1, reversedCount: 1 });
  });
});

describe('sola aggiunta e isolamento', () => {
  it('nessuna modifica, nessuna cancellazione', async () => {
    const ini = await initiative(A);
    const spent = await expense(A, ini, '10');
    await rejects(sql`update initiative_journal_entries set text = 'Altro' where id = ${spent.id}`, /initiative_journal_entries_guard/);
    await rejects(sql`update initiative_journal_entries set amount_eur = 1 where id = ${spent.id}`, /initiative_journal_entries_guard/);
    await rejects(sql`delete from initiative_journal_entries where id = ${spent.id}`, /initiative_journal_entries_guard/);
    const [row] = await sql`select text, amount_eur::text as amount from initiative_journal_entries where id = ${spent.id}`;
    expect(row).toEqual({ text: 'Spesa', amount: '10.00' });
  });

  it('iniziativa, autore e spesa stornata della stessa azienda', async () => {
    const ini = await initiative(A);
    await rejects(raw(B, ini, {}), /initiative_journal_insert_guard: iniziativa inesistente|initiative_journal_entries_initiative_id_fkey/);
    await rejects(raw(A, ini, { created_by: B.user }), /initiative_journal_entries_created_by_fkey/);
    const page = await listInitiativeJournal(db, { organizationId: B.org, initiativeId: ini.id, limit: 50, offset: 0 });
    expect(page.total).toBe(0);
    expect(await readInitiativeJournalEntry(db, { organizationId: B.org, initiativeId: ini.id, id: crypto.randomUUID() })).toBeUndefined();
  });
});

describe('letture', () => {
  it('totali di più iniziative con una lettura aggregata; senza spese non compaiono', async () => {
    const one = await initiative(A);
    const two = await initiative(A);
    const three = await initiative(A);
    await expense(A, one, '0.10');
    const big = await expense(A, one, '300.25');
    await expense(A, one, '0.20');
    await reversal(A, one, big);
    await write(entry(A, one));
    await expense(A, two, '9999999999.99');
    await expense(A, two, '9999999999.99');
    const sums = await readInitiativeSpendingSums(db, A.org, [one.id, two.id, three.id, one.id]);
    expect(sums.get(one.id)).toEqual({ expensesEur: '300.55', reversalsEur: '300.25', expenseCount: 3, reversedCount: 1 });
    expect(sums.get(two.id)).toEqual({ expensesEur: '19999999999.98', reversalsEur: '0.00', expenseCount: 2, reversedCount: 0 });
    expect(sums.has(three.id)).toBe(false);
    expect(EMPTY_SPENDING_SUMS).toEqual({ expensesEur: '0.00', reversalsEur: '0.00', expenseCount: 0, reversedCount: 0 });
    expect((await readInitiativeSpendingSums(db, B.org, [one.id])).size).toBe(0);
    expect((await readInitiativeSpendingSums(db, A.org, [])).size).toBe(0);
  });

  it('pagina dalla voce più recente, filtro del tipo, storni e spese collegati', async () => {
    const ini = await initiative(A);
    const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
    const note = await write(entry(A, ini, { text: 'Nota', now: at(1) }));
    const spent = await write(entry(A, ini, { kind: 'expense', text: 'Spesa', amountEur: '40', spentOn: today, now: at(2) }));
    const kept = await write(entry(A, ini, { kind: 'expense', text: 'Tenuta', amountEur: '5', spentOn: today, now: at(3) }));
    const back = await write(entry(A, ini, { kind: 'expense_reversal', text: 'Doppia', amountEur: '40.00', spentOn: today, reversesId: spent.id, now: at(4) }));
    const all = await listInitiativeJournal(db, { organizationId: A.org, initiativeId: ini.id, limit: 50, offset: 0 });
    expect(all.items.map((row) => row.id)).toEqual([back.id, kept.id, spent.id, note.id]);
    expect(all.total).toBe(4);
    expect(all.reversals.get(spent.id)?.id).toBe(back.id);
    expect(all.reversals.has(kept.id)).toBe(false);
    expect(all.reversed.get(back.id)?.id).toBe(spent.id);
    // la spesa stornata è su un'altra pagina dello storno: i collegamenti si leggono lo stesso
    const second = await listInitiativeJournal(db, { organizationId: A.org, initiativeId: ini.id, limit: 2, offset: 2 });
    expect(second.items.map((row) => row.id)).toEqual([spent.id, note.id]);
    expect(second.reversals.get(spent.id)?.id).toBe(back.id);
    const first = await listInitiativeJournal(db, { organizationId: A.org, initiativeId: ini.id, limit: 1, offset: 0 });
    expect(first.reversed.get(back.id)?.text).toBe('Spesa');
    const expenses = await listInitiativeJournal(db, { organizationId: A.org, initiativeId: ini.id, kind: 'expense', limit: 50, offset: 0 });
    expect(expenses.items.map((row) => row.id)).toEqual([kept.id, spent.id]);
    expect(expenses.total).toBe(2);
  });
});

/** Il rifiuto atteso, cercato in tutta la catena delle cause (Drizzle avvolge l'errore di PostgreSQL). */
async function rejects(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  try {
    await promise;
  } catch (error) {
    const messages: string[] = [];
    for (let current: unknown = error; current; current = (current as { cause?: unknown }).cause) {
      messages.push(String((current as { message?: unknown }).message ?? current));
    }
    expect(messages.join(' | ')).toMatch(pattern);
    return;
  }
  throw new Error(`Atteso un rifiuto ${String(pattern)}, ma è riuscito`);
}

const postgresSleep = (seconds: number) => dsql`select pg_sleep(${seconds})`;
