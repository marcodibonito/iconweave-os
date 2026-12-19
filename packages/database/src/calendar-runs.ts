import { and, desc, eq, gte, or, sql } from 'drizzle-orm';
import { calendarSyncRuns } from './generated/schema.js';
import type { Database } from './index.js';

// Accodamento di una sincronizzazione del calendario, condiviso da API (richiesta del proprietario) e worker
// (pianificazione, dopo un'importazione, ripresa dopo il tetto di scritture). Come per posta e importazioni: la riga
// del registro e il lavoro in coda nascono nella stessa transazione, e se ce n'è già una attiva non se ne accoda
// un'altra.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type CalendarSyncRunRow = typeof calendarSyncRuns.$inferSelect;
export type CalendarSyncTrigger = 'manual' | 'schedule' | 'import' | 'resume';

export interface EnqueueCalendarSyncInput {
  organizationId: string;
  trigger: CalendarSyncTrigger;
  requestedBy: string | null;
  now: Date;
  staleSeconds: number;
  queuedExpirySeconds: number;
}

/** Sincronizzazioni attive dell'azienda: accodate di recente o in corso con segni di vita. */
export function activeCalendarSyncRuns(
  db: Pick<Transaction, 'select'>,
  input: Pick<EnqueueCalendarSyncInput, 'organizationId' | 'now' | 'staleSeconds' | 'queuedExpirySeconds'>,
) {
  const stale = new Date(input.now.getTime() - input.staleSeconds * 1000).toISOString();
  const expired = new Date(input.now.getTime() - input.queuedExpirySeconds * 1000).toISOString();
  return db
    .select()
    .from(calendarSyncRuns)
    .where(
      and(
        eq(calendarSyncRuns.organizationId, input.organizationId),
        or(
          and(eq(calendarSyncRuns.status, 'queued'), gte(calendarSyncRuns.requestedAt, expired)),
          and(eq(calendarSyncRuns.status, 'running'), gte(calendarSyncRuns.heartbeatAt, stale)),
        ),
      ),
    )
    .orderBy(desc(calendarSyncRuns.requestedAt))
    .limit(1);
}

/** Mette in fila le richieste della stessa azienda fino alla fine della transazione. */
export async function lockCalendarRuns(tx: Pick<Transaction, 'execute'>, input: Pick<EnqueueCalendarSyncInput, 'organizationId'>): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`calendar:${input.organizationId}`}))`);
}

/**
 * Accoda una sincronizzazione: riga `queued` e lavoro (`send`) nella stessa transazione; richieste concorrenti in fila
 * (lock consultivo per azienda). `send` riceve anche il ritardo facoltativo (ripresa dopo il tetto).
 */
export async function enqueueCalendarSyncRun(
  db: Pick<Transaction, 'transaction'>,
  input: EnqueueCalendarSyncInput,
  send: (tx: Transaction, job: { organizationId: string; runId: string }) => Promise<void>,
): Promise<{ run: CalendarSyncRunRow; alreadyActive: boolean }> {
  return db.transaction(async (tx) => {
    await lockCalendarRuns(tx, input);
    const [active] = await activeCalendarSyncRuns(tx, input);
    if (active) return { run: active, alreadyActive: true };
    const nowIso = input.now.toISOString();
    const [run] = await tx
      .insert(calendarSyncRuns)
      .values({
        organizationId: input.organizationId,
        trigger: input.trigger,
        requestedBy: input.requestedBy,
        requestedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning();
    if (!run) throw new Error('Sincronizzazione del calendario non accodata');
    await send(tx, { organizationId: input.organizationId, runId: run.id });
    return { run, alreadyActive: false };
  });
}
