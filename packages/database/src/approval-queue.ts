import { dailyDecisionCapFromDocument, expectedPresentationDay, romeDate, romeDayWindow } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';

// Coda delle richieste di consenso (tetto giornaliero della regola 6, migrazione 0042): letture condivise dal Tool
// Gateway (presentazione alla nascita e giro della coda, in `@iconweave/integrations`) e dai dati dei rapporti degli
// agenti (briefing, rapporto della sera, rapporto tecnico: puntata 68). Le regole pure (tetto proposto, giorno previsto)
// sono in `@iconweave/core`, le stesse dell'elenco `/approvazioni`.

/** Basta poter eseguire SQL: il database, una transazione o la lettura di un rapporto. */
type Executor = Pick<Database, 'execute'>;

/** Tetto in uso per l'azienda: dall'ultima versione della policy, altrimenti il valore proposto. */
export async function readDailyDecisionCap(db: Executor, organizationId: string): Promise<{ cap: number; proposed: boolean }> {
  const [row] = await db.execute<{ document: unknown }>(sql`
    select document from policy_versions where organization_id = ${organizationId} order by version desc limit 1`);
  return dailyDecisionCapFromDocument(row?.document ?? null);
}

/** Richieste presentate entro il tetto (`cap`) nel giorno di Roma che contiene `now`. */
export async function presentedWithinCapOn(db: Executor, organizationId: string, now: Date): Promise<number> {
  const day = romeDayWindow(now);
  const [row] = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from approvals
    where organization_id = ${organizationId} and presentation = 'cap'
      and presented_at >= ${day.start.toISOString()}::timestamptz and presented_at < ${day.end.toISOString()}::timestamptz`);
  return row?.n ?? 0;
}

/** Richieste presentate fuori dal tetto (urgenti o guardate prima dal proprietario) nel giorno di Roma di `now`. */
export async function presentedOutsideCapOn(db: Executor, organizationId: string, now: Date): Promise<number> {
  const day = romeDayWindow(now);
  const [row] = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from approvals
    where organization_id = ${organizationId} and presentation in ('urgent', 'owner_early')
      and presented_at >= ${day.start.toISOString()}::timestamptz and presented_at < ${day.end.toISOString()}::timestamptz`);
  return row?.n ?? 0;
}

/** Richieste `PENDING` di un'azienda divise tra presentate (da decidere) e in coda, solo conteggi, istanti e un giorno. */
export interface ApprovalQueueFacts {
  /** Presentate e in attesa della decisione del proprietario. */
  pending: number;
  /** Richiesta della più vecchia tra le presentate in attesa; null se nessuna. */
  oldestPendingRequestedAt: string | null;
  /** Ore intere (per difetto) dalla più vecchia tra le presentate in attesa; null se nessuna. */
  oldestPendingHours: number | null;
  /** In coda per il tetto giornaliero (`PENDING` non ancora presentate). */
  queued: number;
  /** Richiesta della più vecchia in coda; null se nessuna. */
  oldestQueuedRequestedAt: string | null;
  /** Ore intere (per difetto) dalla più vecchia in coda; null se nessuna. */
  oldestQueuedHours: number | null;
  /**
   * Giorno previsto (Europe/Rome, `AAAA-MM-GG`) per l'ultima in coda, con la regola di `/approvazioni`
   * (`expectedPresentationDay`, tetto della policy in uso o valore proposto); null se la coda è vuota.
   */
  lastQueuedExpectedDay: string | null;
}

type Timestamp = string | Date | null;
const iso = (value: Timestamp | undefined): string | null => (value === null || value === undefined ? null : new Date(value).toISOString());
/** Ore intere trascorse, per difetto e mai negative (stessa regola dei dati dei rapporti). */
const hoursSince = (now: Date, value: string | null): number | null =>
  value === null ? null : Math.max(0, Math.floor((now.getTime() - new Date(value).getTime()) / 3_600_000));

/** Legge la coda dentro la transazione del chiamante (le letture dei rapporti sono `repeatable read, read only`). */
export async function readApprovalQueueFacts(db: Executor, organizationId: string, now: Date): Promise<ApprovalQueueFacts> {
  const [row] = await db.execute<{ pending: number; oldest_pending: Timestamp; queued: number; oldest_queued: Timestamp }>(sql`
    select count(*) filter (where presented_at is not null)::int as pending,
           min(requested_at) filter (where presented_at is not null) as oldest_pending,
           count(*) filter (where presented_at is null)::int as queued,
           min(requested_at) filter (where presented_at is null) as oldest_queued
    from approvals where organization_id = ${organizationId} and status = 'PENDING'`);
  const queued = row?.queued ?? 0;
  let lastQueuedExpectedDay: string | null = null;
  if (queued > 0) {
    const { cap } = await readDailyDecisionCap(db, organizationId);
    const presentedToday = await presentedWithinCapOn(db, organizationId, now);
    lastQueuedExpectedDay = expectedPresentationDay({ today: romeDate(now), cap, presentedToday, position: queued });
  }
  const oldestPendingRequestedAt = iso(row?.oldest_pending);
  const oldestQueuedRequestedAt = iso(row?.oldest_queued);
  return {
    pending: row?.pending ?? 0,
    oldestPendingRequestedAt,
    oldestPendingHours: hoursSince(now, oldestPendingRequestedAt),
    queued,
    oldestQueuedRequestedAt,
    oldestQueuedHours: hoursSince(now, oldestQueuedRequestedAt),
    lastQueuedExpectedDay,
  };
}
