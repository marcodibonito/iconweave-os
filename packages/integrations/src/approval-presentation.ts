import { presentedOutsideCapOn, presentedWithinCapOn, readDailyDecisionCap, sql } from '@iconweave/database';
import { decidePresentation, decisionClassOf } from '@iconweave/governor';
import type { Executor, Transaction } from './store.js';

// Presentazione delle richieste di consenso al proprietario (tetto giornaliero, regola 6): lock per azienda, conteggio
// del giorno di Roma e decisione alla nascita della richiesta. Le regole sono nel Governor (`decidePresentation`); il
// database rifà il controllo del tetto con lo stesso lock (migrazione 0042).

/** Chiave del lock consultivo della presentazione: la stessa del trigger `approvals_check_daily_cap`. */
export const presentationLockKey = (organizationId: string): string => `iconweave:approval-presentation:${organizationId}`;

/** Lock esclusivo per azienda, fino alla fine della transazione: conteggio e presentazione non si sovrappongono. */
export async function lockPresentation(tx: Transaction, organizationId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${presentationLockKey(organizationId)}, 0))`);
}

// Conteggi del giorno e tetto in uso: in `@iconweave/database` (`approval-queue.ts`), condivisi con i dati dei rapporti.
export { presentedOutsideCapOn, presentedWithinCapOn };

/** Tetto in uso per l'azienda, dalla policy letta con `db` (nella transazione del chiamante, se c'è). */
export async function dailyDecisionCap(db: Executor, organizationId: string): Promise<{ cap: number; proposed: boolean }> {
  return readDailyDecisionCap(db, organizationId);
}

export interface PresentationAtCreation {
  presentedAt: string | null;
  presentation: 'cap' | 'urgent' | null;
}

/**
 * Come nasce una richiesta di consenso, nella transazione che la crea: lock della presentazione, tetto dalla policy
 * letta nella transazione, conteggio del giorno; presentata subito (`cap` o `urgent`) oppure in coda (tutto null).
 */
export async function presentationAtCreation(
  tx: Transaction,
  organizationId: string,
  operationType: string,
  now: Date,
): Promise<PresentationAtCreation> {
  await lockPresentation(tx, organizationId);
  const { cap } = await dailyDecisionCap(tx, organizationId);
  const presentedToday = await presentedWithinCapOn(tx, organizationId, now);
  const decision = decidePresentation({ decisionClass: decisionClassOf(operationType), presentedToday, cap });
  return decision.kind === 'present_now'
    ? { presentedAt: now.toISOString(), presentation: decision.presentation }
    : { presentedAt: null, presentation: null };
}
