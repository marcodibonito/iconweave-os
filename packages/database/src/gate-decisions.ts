import { and, desc, eq, sql } from 'drizzle-orm';
import { gateDecisions } from './generated/schema.js';
import type { Database } from './index.js';

// Verbali dei gate G1–G5 (migrazione 0048): versioni in sola aggiunta per azienda e gate, firmate dal proprietario. Il
// compare-and-set sulla versione attesa, la nuova valutazione delle evidenze e l'audit li fa l'API nella stessa
// transazione, sotto il lock consultivo per azienda e gate (`lockGateDecisions`). Il verbale è un documento: non cambia
// policy, capability, budget né autonomia.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
type Executor = Pick<Transaction, 'select' | 'selectDistinctOn' | 'insert' | 'execute'>;

export type GateDecisionRow = typeof gateDecisions.$inferSelect;
export type GateDecisionInsert = Omit<typeof gateDecisions.$inferInsert, 'id'>;

/** Chiave del lock consultivo dei verbali di un gate. */
export const gateDecisionLockKey = (organizationId: string, gateKey: string) => `iconweave:gate-decisions:${organizationId}:${gateKey}`;

/** Lock consultivo per azienda e gate fino alla fine della transazione: due verbali concorrenti passano uno alla volta. */
export async function lockGateDecisions(tx: Executor, organizationId: string, gateKey: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${gateDecisionLockKey(organizationId, gateKey)}))`);
}

/** Ultimo verbale del gate, oppure undefined. */
export async function latestGateDecision(db: Executor, organizationId: string, gateKey: string): Promise<GateDecisionRow | undefined> {
  const [row] = await db
    .select()
    .from(gateDecisions)
    .where(and(eq(gateDecisions.organizationId, organizationId), eq(gateDecisions.gateKey, gateKey)))
    .orderBy(desc(gateDecisions.version))
    .limit(1);
  return row;
}

/** Ultimo verbale di ciascun gate dell'azienda (una lettura). */
export async function latestGateDecisions(db: Executor, organizationId: string): Promise<GateDecisionRow[]> {
  return db
    .selectDistinctOn([gateDecisions.gateKey])
    .from(gateDecisions)
    .where(eq(gateDecisions.organizationId, organizationId))
    .orderBy(gateDecisions.gateKey, desc(gateDecisions.version));
}

/** Nuovo verbale. Il database rifiuta versioni fuori fila, campi fuori regola e date prima della firma. */
export async function insertGateDecision(db: Executor, input: GateDecisionInsert): Promise<GateDecisionRow> {
  const [row] = await db.insert(gateDecisions).values(input).returning();
  if (!row) throw new Error('Verbale del gate non scritto');
  return row;
}

/** Verbali di un gate, dal più recente, a pagine. */
export async function listGateDecisions(
  db: Executor,
  input: { organizationId: string; gateKey: string; limit: number; offset: number },
): Promise<{ rows: GateDecisionRow[]; total: number }> {
  const where = and(eq(gateDecisions.organizationId, input.organizationId), eq(gateDecisions.gateKey, input.gateKey));
  const rows = await db.select().from(gateDecisions).where(where).orderBy(desc(gateDecisions.version)).limit(input.limit).offset(input.offset);
  const [total] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from gate_decisions where organization_id = ${input.organizationId} and gate_key = ${input.gateKey}`,
  );
  return { rows, total: total?.n ?? 0 };
}

/** Verbale per identificativo, nella stessa azienda e nello stesso gate. */
export async function findGateDecision(db: Executor, organizationId: string, gateKey: string, id: string): Promise<GateDecisionRow | undefined> {
  const [row] = await db
    .select()
    .from(gateDecisions)
    .where(and(eq(gateDecisions.organizationId, organizationId), eq(gateDecisions.gateKey, gateKey), eq(gateDecisions.id, id)))
    .limit(1);
  return row;
}
