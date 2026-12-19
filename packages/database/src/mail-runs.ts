import { and, desc, eq, gte, or, sql } from 'drizzle-orm';
import { mailRuns } from './generated/schema.js';
import type { Database } from './index.js';

// Accodamento di una lettura della posta, condiviso da API (richiesta del proprietario) e worker (pianificazione).
// Come per le importazioni: la riga del registro e il lavoro in coda nascono nella stessa transazione, e se c'è già
// una lettura attiva dello stesso scopo non se ne accoda un'altra.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type MailRunRow = typeof mailRuns.$inferSelect;

export interface EnqueueMailInput {
  organizationId: string;
  purpose: 'leads' | 'f24';
  trigger: 'manual' | 'schedule';
  requestedBy: string | null;
  now: Date;
  staleSeconds: number;
  queuedExpirySeconds: number;
}

/** Letture attive dell'azienda per lo scopo: accodate di recente o in corso con segni di vita. */
export function activeMailRuns(db: Pick<Transaction, 'select'>, input: Omit<EnqueueMailInput, 'trigger' | 'requestedBy'>) {
  const stale = new Date(input.now.getTime() - input.staleSeconds * 1000).toISOString();
  const expired = new Date(input.now.getTime() - input.queuedExpirySeconds * 1000).toISOString();
  return db
    .select()
    .from(mailRuns)
    .where(
      and(
        eq(mailRuns.organizationId, input.organizationId),
        eq(mailRuns.purpose, input.purpose),
        or(
          and(eq(mailRuns.status, 'queued'), gte(mailRuns.requestedAt, expired)),
          and(eq(mailRuns.status, 'running'), gte(mailRuns.heartbeatAt, stale)),
        ),
      ),
    )
    .orderBy(desc(mailRuns.requestedAt))
    .limit(1);
}

/** Mette in fila le richieste della stessa azienda e dello stesso scopo fino alla fine della transazione. */
export async function lockMailRuns(tx: Pick<Transaction, 'execute'>, input: Pick<EnqueueMailInput, 'organizationId' | 'purpose'>): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mail:${input.purpose}:${input.organizationId}`}))`);
}

/** Accoda una lettura: riga `queued` e lavoro (`send`) nella stessa transazione; richieste concorrenti in fila. */
export async function enqueueMailRun(
  db: Pick<Transaction, 'transaction'>,
  input: EnqueueMailInput,
  send: (tx: Transaction, job: { organizationId: string; runId: string }) => Promise<void>,
): Promise<{ run: MailRunRow; alreadyActive: boolean }> {
  return db.transaction(async (tx) => {
    await lockMailRuns(tx, input);
    const [active] = await activeMailRuns(tx, input);
    if (active) return { run: active, alreadyActive: true };
    const nowIso = input.now.toISOString();
    const [run] = await tx
      .insert(mailRuns)
      .values({
        organizationId: input.organizationId,
        purpose: input.purpose,
        trigger: input.trigger,
        requestedBy: input.requestedBy,
        requestedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning();
    if (!run) throw new Error('Lettura della posta non accodata');
    await send(tx, { organizationId: input.organizationId, runId: run.id });
    return { run, alreadyActive: false };
  });
}
