import { and, desc, eq, gte, or, sql } from 'drizzle-orm';
import { importRuns } from './generated/schema.js';
import type { Database } from './index.js';

// Accodamento di un'importazione, condiviso da API (richiesta del proprietario) e worker (pianificazione).
// La riga del registro e il lavoro in coda nascono nella stessa transazione: o entrambi o nessuno. Se c'è già
// un'importazione attiva (accodata o in corso con segni di vita) non se ne accoda un'altra.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type ImportRunRow = typeof importRuns.$inferSelect;

export interface EnqueueImportInput {
  organizationId: string;
  source: 'fatture_in_cloud';
  trigger: 'manual' | 'schedule';
  /** Proprietario che la chiede; null per la pianificazione. */
  requestedBy: string | null;
  now: Date;
  /** In corso senza segni di vita da così tanti secondi ⇒ abbandonata, non più attiva. */
  staleSeconds: number;
  /** Accodata da così tanti secondi ⇒ persa, non più attiva. */
  queuedExpirySeconds: number;
}

/** Esecuzioni attive dell'azienda per l'origine: accodate di recente o in corso con segni di vita. */
export function activeImportRuns(db: Pick<Transaction, 'select'>, input: Omit<EnqueueImportInput, 'trigger' | 'requestedBy'>) {
  const stale = new Date(input.now.getTime() - input.staleSeconds * 1000).toISOString();
  const expired = new Date(input.now.getTime() - input.queuedExpirySeconds * 1000).toISOString();
  return db
    .select()
    .from(importRuns)
    .where(
      and(
        eq(importRuns.organizationId, input.organizationId),
        eq(importRuns.source, input.source),
        or(
          and(eq(importRuns.status, 'queued'), gte(importRuns.requestedAt, expired)),
          and(eq(importRuns.status, 'running'), gte(importRuns.heartbeatAt, stale)),
        ),
      ),
    )
    .orderBy(desc(importRuns.requestedAt))
    .limit(1);
}

/** Mette in fila le richieste della stessa azienda fino alla fine della transazione (blocco consultivo, rientrante). */
export async function lockImportRuns(tx: Pick<Transaction, 'execute'>, input: Pick<EnqueueImportInput, 'organizationId' | 'source'>): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`import:${input.source}:${input.organizationId}`}))`);
}

/**
 * Accoda un'importazione: inserisce la riga `queued` e, nella stessa transazione, il lavoro (`send`, che riceve la
 * transazione). Le richieste concorrenti della stessa azienda si mettono in fila (blocco consultivo).
 */
export async function enqueueImportRun(
  db: Pick<Transaction, 'transaction'>,
  input: EnqueueImportInput,
  send: (tx: Transaction, job: { organizationId: string; runId: string }) => Promise<void>,
): Promise<{ run: ImportRunRow; alreadyActive: boolean }> {
  return db.transaction(async (tx) => {
    await lockImportRuns(tx, input);
    const [active] = await activeImportRuns(tx, input);
    if (active) return { run: active, alreadyActive: true };
    const nowIso = input.now.toISOString();
    const [run] = await tx
      .insert(importRuns)
      .values({
        organizationId: input.organizationId,
        source: input.source,
        trigger: input.trigger,
        requestedBy: input.requestedBy,
        requestedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning();
    if (!run) throw new Error('Importazione non accodata');
    await send(tx, { organizationId: input.organizationId, runId: run.id });
    return { run, alreadyActive: false };
  });
}
