import { and, desc, eq, sql } from 'drizzle-orm';
import { internalCostVersions } from './generated/schema.js';
import type { Database } from './index.js';

// Costo giornaliero interno e soglia di margine (migrazione 0031): versioni in sola aggiunta, dichiarate dal
// proprietario. Il compare-and-set sulla versione attesa e l'audit li fa l'API nella stessa transazione, sotto il lock
// consultivo per azienda (`lockInternalCost`). Nessun valore predefinito: senza versioni il margine non si calcola.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
type Executor = Pick<Transaction, 'select' | 'insert' | 'execute'>;

export type InternalCostVersionRow = typeof internalCostVersions.$inferSelect;

/** Chiave del lock consultivo dei cambi del costo interno. */
export const internalCostLockKey = (organizationId: string) => `iconweave:internal-cost:${organizationId}`;

/** Lock consultivo per azienda fino alla fine della transazione: due cambi concorrenti passano uno alla volta. */
export async function lockInternalCost(tx: Executor, organizationId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${internalCostLockKey(organizationId)}))`);
}

/** Ultima versione del costo interno dell'azienda, oppure undefined (non dichiarato). */
export async function latestInternalCost(db: Executor, organizationId: string): Promise<InternalCostVersionRow | undefined> {
  const [row] = await db
    .select()
    .from(internalCostVersions)
    .where(eq(internalCostVersions.organizationId, organizationId))
    .orderBy(desc(internalCostVersions.version))
    .limit(1);
  return row;
}

/** Nuova versione (l'ultima + 1) con l'autore. Il database rifiuta valori fuori regola e versioni fuori fila. */
export async function insertInternalCostVersion(
  db: Executor,
  input: {
    organizationId: string;
    userId: string;
    version: number;
    dailyCost: string;
    currency: string;
    marginThresholdPercent: string;
    reason: string;
    now: Date;
  },
): Promise<InternalCostVersionRow> {
  const [row] = await db
    .insert(internalCostVersions)
    .values({
      organizationId: input.organizationId,
      version: input.version,
      dailyCost: input.dailyCost,
      currency: input.currency,
      marginThresholdPercent: input.marginThresholdPercent,
      reason: input.reason,
      createdBy: input.userId,
      createdAt: input.now.toISOString(),
    })
    .returning();
  if (!row) throw new Error('Versione del costo interno non scritta');
  return row;
}

/** Versioni del costo interno dell'azienda, dalla più recente, a pagine. */
export async function listInternalCostVersions(
  db: Executor,
  input: { organizationId: string; limit: number; offset: number },
): Promise<{ rows: InternalCostVersionRow[]; total: number }> {
  const rows = await db
    .select()
    .from(internalCostVersions)
    .where(eq(internalCostVersions.organizationId, input.organizationId))
    .orderBy(desc(internalCostVersions.version))
    .limit(input.limit)
    .offset(input.offset);
  const [total] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from internal_cost_versions where organization_id = ${input.organizationId}`,
  );
  return { rows, total: total?.n ?? 0 };
}

/** Versione per identificativo, nella stessa azienda. */
export async function findInternalCostVersion(db: Executor, organizationId: string, id: string): Promise<InternalCostVersionRow | undefined> {
  const [row] = await db
    .select()
    .from(internalCostVersions)
    .where(and(eq(internalCostVersions.organizationId, organizationId), eq(internalCostVersions.id, id)))
    .limit(1);
  return row;
}
