import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { initiativeJournalEntries } from './generated/schema.js';
import type { Database } from './index.js';

// Diario delle iniziative (migrazione 0044): scrittura delle voci e letture del diario. Sola aggiunta: le voci non si
// modificano né si cancellano (lo impone il database), una spesa sbagliata si storna con una voce collegata. Stato
// dell'iniziativa ammesso, giorno non nel futuro, storno di una spesa della stessa iniziativa con lo stesso importo e al
// più uno per spesa li controlla il database; chi chiama li controlla prima per rispondere con i codici. Il totale speso
// lo calcola `initiative-journal-rules.ts` di core dai totali letti qui con una lettura aggregata.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type InitiativeJournalEntryRow = typeof initiativeJournalEntries.$inferSelect;

export interface InitiativeJournalInsert {
  organizationId: string;
  initiativeId: string;
  kind: 'note' | 'finding' | 'expense' | 'expense_reversal';
  text: string;
  source: string | null;
  certainty: string | null;
  amountEur: string | null;
  /** `AAAA-MM-GG`. */
  spentOn: string | null;
  reversesId: string | null;
  createdBy: string;
  now: Date;
}

/**
 * Una voce nuova del diario, da scrivere dentro la transazione di chi chiama (il trigger legge lo stato dell'iniziativa
 * con `for share`: un cambio di stato in corsa aspetta, o fa aspettare, questa scrittura).
 */
export async function insertInitiativeJournalEntry(tx: Executor, input: InitiativeJournalInsert): Promise<InitiativeJournalEntryRow> {
  const [row] = await tx
    .insert(initiativeJournalEntries)
    .values({
      organizationId: input.organizationId,
      initiativeId: input.initiativeId,
      kind: input.kind,
      text: input.text,
      source: input.source,
      certainty: input.certainty,
      amountEur: input.amountEur,
      spentOn: input.spentOn,
      reversesId: input.reversesId,
      createdBy: input.createdBy,
      createdAt: input.now.toISOString(),
    })
    .returning();
  if (!row) throw new Error('Voce del diario non scritta');
  return row;
}

/** Una voce del diario di un'iniziativa; undefined se non c'è (o è di un'altra iniziativa o azienda). */
export async function readInitiativeJournalEntry(
  db: Executor,
  input: { organizationId: string; initiativeId: string; id: string; forUpdate?: boolean },
): Promise<InitiativeJournalEntryRow | undefined> {
  const query = db
    .select()
    .from(initiativeJournalEntries)
    .where(
      and(
        eq(initiativeJournalEntries.organizationId, input.organizationId),
        eq(initiativeJournalEntries.initiativeId, input.initiativeId),
        eq(initiativeJournalEntries.id, input.id),
      ),
    );
  const [row] = input.forUpdate ? await query.for('update') : await query;
  return row;
}

/** Totali di spesa di un'iniziativa, già sommati dal database (importi come testo decimale esatto). */
export interface InitiativeSpendingSums {
  expensesEur: string;
  reversalsEur: string;
  expenseCount: number;
  reversedCount: number;
}

export const EMPTY_SPENDING_SUMS: Readonly<InitiativeSpendingSums> = Object.freeze({
  expensesEur: '0.00',
  reversalsEur: '0.00',
  expenseCount: 0,
  reversedCount: 0,
});

/**
 * Totali di spesa di più iniziative in una sola lettura aggregata (per esempio quelle di una pagina dell'elenco). Le
 * iniziative senza spese non compaiono nella mappa: valgono `EMPTY_SPENDING_SUMS`.
 */
export async function readInitiativeSpendingSums(
  db: Executor,
  organizationId: string,
  initiativeIds: readonly string[],
): Promise<Map<string, InitiativeSpendingSums>> {
  const sums = new Map<string, InitiativeSpendingSums>();
  if (initiativeIds.length === 0) return sums;
  const rows = await db
    .select({
      initiativeId: initiativeJournalEntries.initiativeId,
      expensesEur: sql<string>`coalesce(sum(${initiativeJournalEntries.amountEur}) filter (where ${initiativeJournalEntries.kind} = 'expense'), 0)::numeric(14, 2)::text`,
      reversalsEur: sql<string>`coalesce(sum(${initiativeJournalEntries.amountEur}) filter (where ${initiativeJournalEntries.kind} = 'expense_reversal'), 0)::numeric(14, 2)::text`,
      expenseCount: sql<number>`(count(*) filter (where ${initiativeJournalEntries.kind} = 'expense'))::int`,
      reversedCount: sql<number>`(count(*) filter (where ${initiativeJournalEntries.kind} = 'expense_reversal'))::int`,
    })
    .from(initiativeJournalEntries)
    .where(
      and(
        eq(initiativeJournalEntries.organizationId, organizationId),
        inArray(initiativeJournalEntries.initiativeId, [...new Set(initiativeIds)]),
        inArray(initiativeJournalEntries.kind, ['expense', 'expense_reversal']),
      ),
    )
    .groupBy(initiativeJournalEntries.initiativeId);
  for (const row of rows) {
    sums.set(row.initiativeId, {
      expensesEur: row.expensesEur,
      reversalsEur: row.reversalsEur,
      expenseCount: row.expenseCount,
      reversedCount: row.reversedCount,
    });
  }
  return sums;
}

export interface InitiativeJournalPage {
  items: InitiativeJournalEntryRow[];
  total: number;
  /** Per le spese stornate della pagina: lo storno, per spesa. */
  reversals: Map<string, InitiativeJournalEntryRow>;
  /** Per gli storni della pagina: la spesa stornata, per storno. */
  reversed: Map<string, InitiativeJournalEntryRow>;
}

/**
 * Una pagina del diario dalla voce più recente, con il filtro del tipo, più gli storni delle spese e le spese degli
 * storni della pagina (due letture in tutto, mai una per riga).
 */
export async function listInitiativeJournal(
  db: Executor,
  input: { organizationId: string; initiativeId: string; kind?: string | undefined; limit: number; offset: number },
): Promise<InitiativeJournalPage> {
  const where = and(
    eq(initiativeJournalEntries.organizationId, input.organizationId),
    eq(initiativeJournalEntries.initiativeId, input.initiativeId),
    input.kind ? eq(initiativeJournalEntries.kind, input.kind) : undefined,
  );
  const [total] = await db.select({ n: count() }).from(initiativeJournalEntries).where(where);
  const items = await db
    .select()
    .from(initiativeJournalEntries)
    .where(where)
    .orderBy(desc(initiativeJournalEntries.createdAt), desc(initiativeJournalEntries.id))
    .limit(input.limit)
    .offset(input.offset);
  const expenseIds = items.filter((row) => row.kind === 'expense').map((row) => row.id);
  const reversedIds = items.map((row) => row.reversesId).filter((id): id is string => id !== null);
  const related =
    expenseIds.length + reversedIds.length === 0
      ? []
      : await db
          .select()
          .from(initiativeJournalEntries)
          .where(
            and(
              eq(initiativeJournalEntries.organizationId, input.organizationId),
              eq(initiativeJournalEntries.initiativeId, input.initiativeId),
              sql`(${expenseIds.length > 0 ? inArray(initiativeJournalEntries.reversesId, expenseIds) : sql`false`} or ${
                reversedIds.length > 0 ? inArray(initiativeJournalEntries.id, reversedIds) : sql`false`
              })`,
            ),
          );
  const reversals = new Map<string, InitiativeJournalEntryRow>();
  const reversed = new Map<string, InitiativeJournalEntryRow>();
  const byId = new Map(related.map((row) => [row.id, row]));
  for (const row of related) if (row.reversesId) reversals.set(row.reversesId, row);
  for (const row of items) {
    const target = row.reversesId ? byId.get(row.reversesId) : undefined;
    if (row.reversesId && target) reversed.set(row.id, target);
  }
  return { items, total: total?.n ?? 0, reversals, reversed };
}
