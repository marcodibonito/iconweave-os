import {
  type BenchmarkCaseKey,
  benchmarkCriteria,
  benchmarkRuns,
  isBenchmarkCaseKey,
  MODEL_COMPARISON_LEASE_SECONDS,
  MODEL_COMPARISON_OUTCOME_CODES,
  MODEL_COMPARISON_OUTPUT_MAX_BYTES,
  type ModelComparisonErrorCode,
  type ModelComparisonItemStatus,
  type ModelComparisonStatus,
} from '@iconweave/contracts';
import { randomInt } from 'node:crypto';
import { BLIND_LABELS, type BlindLabel } from '@iconweave/core';
import { and, asc, desc, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import {
  auditEvents,
  modelCalls,
  modelCatalogEntries,
  modelComparisonEntries,
  modelComparisonItems,
  modelComparisons,
  modelComparisonVotes,
} from './generated/schema.js';
import type { Database } from './index.js';

// Confronto tra modelli per la decisione D03 (migrazione 0026), condiviso da API (creazione, voto, scoperta,
// annullamento, letture) e worker (presa in carico, esito, scadenza). Come i rapporti degli agenti: confronto, voci,
// righe, audit e primo lavoro nascono nella stessa transazione; una riga si prende in carico con un compare-and-set
// `pending → running` con lease, sotto il lock della riga del confronto; la chiamata al modello avviene fuori da ogni
// transazione; l'esito si scrive con un secondo compare-and-set su `running` che, nella stessa transazione, accoda il
// lavoro della riga successiva o chiude il confronto. Un lavoro fa al più una chiamata: nessun nuovo tentativo.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type ModelComparisonRow = typeof modelComparisons.$inferSelect;
export type ModelComparisonEntryRow = typeof modelComparisonEntries.$inferSelect;
export type ModelComparisonItemRow = typeof modelComparisonItems.$inferSelect;
export type ModelComparisonVoteRow = typeof modelComparisonVotes.$inferSelect;

export class ModelComparisonError extends Error {
  constructor(
    readonly code: ModelComparisonErrorCode,
    message: string,
    readonly field: string | null = null,
  ) {
    super(message);
    this.name = 'ModelComparisonError';
  }
}

/** Accoda il lavoro nella transazione indicata (pg-boss con `fromDrizzle(tx, sql)`). */
export type ModelComparisonSend = (tx: Transaction, job: { organizationId: string; comparisonId: string }) => Promise<void>;

// ---------------------------------------------------------------------------------------------------------------
// Creazione
// ---------------------------------------------------------------------------------------------------------------

export interface CreateModelComparisonInput {
  organizationId: string;
  userId: string;
  caseKeys: readonly BenchmarkCaseKey[];
  /** Tetto in euro, due decimali al più (già controllato). */
  capEur: string;
  /** Somma dei costi massimi delle voci, quattro decimali. */
  maxCostEur: string;
  suiteVersion: string;
  suiteHash: string;
  effort: string;
  /** Voci con l'etichetta cieca già assegnata (ordine casuale scelto da chi chiama), versione della voce e costo massimo. */
  entries: ReadonlyArray<{ entryId: string; entryVersion: number; label: BlindLabel; maxCostEur: string }>;
  now: Date;
  /**
   * Ordine delle voci dentro ogni coppia caso–ingresso: casuale (predefinito, `crypto.randomInt`), così l'ordine delle
   * chiamate nel registro dei modelli non dice quale etichetta è quale voce; `label` (A, B…) solo per le prove.
   */
  runOrder?: 'random' | 'label';
}

/** Copia mescolata (Fisher–Yates con `crypto.randomInt`). */
function shuffled<T>(values: readonly T[]): T[] {
  const copy = [...values];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

/**
 * Crea il confronto: riga `queued`, voci con le etichette, una riga per voce × caso × ingresso (ordine: caso e ingresso
 * nell'ordine del registro, poi le voci in ordine casuale), audit `model_comparison_created` e primo lavoro, nella stessa transazione.
 * L'audit elenca le voci in ordine di identificativo, mai con le etichette: chi legge l'audit non scopre i nomi.
 */
export async function createModelComparison(db: Database, send: ModelComparisonSend, input: CreateModelComparisonInput): Promise<ModelComparisonRow> {
  const { organizationId, now } = input;
  const entries = [...input.entries].sort((a, b) => BLIND_LABELS.indexOf(a.label) - BLIND_LABELS.indexOf(b.label));
  return db.transaction(async (tx) => {
    const [comparison] = await tx
      .insert(modelComparisons)
      .values({
        organizationId,
        caseKeys: [...input.caseKeys],
        capEur: input.capEur,
        maxCostEur: input.maxCostEur,
        suiteVersion: input.suiteVersion,
        suiteHash: input.suiteHash,
        effort: input.effort,
        createdBy: input.userId,
        createdAt: now.toISOString(),
      })
      .returning();
    if (!comparison) throw new Error('Confronto non scritto');
    const entryRows = await tx
      .insert(modelComparisonEntries)
      .values(
        entries.map((entry) => ({
          organizationId,
          comparisonId: comparison.id,
          entryId: entry.entryId,
          label: entry.label,
          entryVersion: entry.entryVersion,
          maxCostEur: entry.maxCostEur,
        })),
      )
      .returning();
    const byLabel = new Map(entryRows.map((row) => [row.label, row]));
    const items: Array<typeof modelComparisonItems.$inferInsert> = [];
    for (const run of benchmarkRuns(input.caseKeys)) {
      const order = input.runOrder === 'label' ? entries : shuffled(entries);
      for (const entry of order) {
        const row = byLabel.get(entry.label);
        if (!row) throw new Error('Voce del confronto non scritta');
        items.push({
          organizationId,
          comparisonId: comparison.id,
          comparisonEntryId: row.id,
          caseKey: run.caseKey,
          inputKey: run.inputKey,
          position: items.length,
        });
      }
    }
    await tx.insert(modelComparisonItems).values(items);
    await tx.insert(auditEvents).values({
      organizationId,
      kind: 'model_comparison_created',
      actorKind: 'owner',
      actorUserId: input.userId,
      details: {
        comparisonId: comparison.id,
        caseKeys: [...input.caseKeys],
        entryIds: entries.map((entry) => entry.entryId).sort(),
        capEur: input.capEur,
        maxCostEur: input.maxCostEur,
        calls: items.length,
        suiteVersion: input.suiteVersion,
        suiteHash: input.suiteHash,
      },
    });
    await send(tx, { organizationId, comparisonId: comparison.id });
    return comparison;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Presa in carico ed esito (worker)
// ---------------------------------------------------------------------------------------------------------------

export interface ClaimedComparisonItem {
  comparison: ModelComparisonRow;
  item: ModelComparisonItemRow;
  entry: ModelComparisonEntryRow;
}

export type ClaimComparisonResult =
  | { status: 'claimed'; claimed: ClaimedComparisonItem }
  /** Una riga è già in corso (un altro lavoro): questo lavoro non fa nulla, ci pensa quello. */
  | { status: 'busy' }
  /** Nessuna riga da fare: il confronto è stato chiuso `finished` (o lo era già). */
  | { status: 'finished' }
  /** Confronto annullato, finito o di un'altra azienda. */
  | { status: 'closed' };

/** Chiude `finished` un confronto senza righe da fare né in corso (nella transazione indicata). */
async function finishIfDone(tx: Executor, comparison: ModelComparisonRow, now: Date): Promise<boolean> {
  if (comparison.status !== 'queued' && comparison.status !== 'running') return false;
  const [open] = await tx
    .select({ id: modelComparisonItems.id })
    .from(modelComparisonItems)
    .where(
      and(
        eq(modelComparisonItems.organizationId, comparison.organizationId),
        eq(modelComparisonItems.comparisonId, comparison.id),
        inArray(modelComparisonItems.status, ['pending', 'running']),
      ),
    )
    .limit(1);
  if (open) return false;
  await tx
    .update(modelComparisons)
    .set({ status: 'finished', finishedAt: now.toISOString() })
    .where(and(eq(modelComparisons.organizationId, comparison.organizationId), eq(modelComparisons.id, comparison.id)));
  return true;
}

async function lockComparison(tx: Executor, organizationId: string, comparisonId: string): Promise<ModelComparisonRow | undefined> {
  const [row] = await tx.execute<{ id: string }>(
    sql`select id from model_comparisons where organization_id = ${organizationId} and id = ${comparisonId} for update`,
  );
  if (!row) return undefined;
  const [comparison] = await tx
    .select()
    .from(modelComparisons)
    .where(and(eq(modelComparisons.organizationId, organizationId), eq(modelComparisons.id, comparisonId)))
    .limit(1);
  return comparison;
}

/**
 * Prende in carico la prossima riga da fare, sotto il lock della riga del confronto: `pending → running` con inizio e
 * lease (e il confronto `queued → running`). Una riga già in corso ⇒ `busy`; nessuna riga da fare ⇒ il confronto si
 * chiude `finished`. Le chiamate di rete le fa chi chiama, dopo la fine di questa transazione.
 */
export async function claimNextComparisonItem(
  db: Database,
  input: { organizationId: string; comparisonId: string; now: Date; leaseSeconds?: number; workerInstanceId?: string | null },
): Promise<ClaimComparisonResult> {
  const nowIso = input.now.toISOString();
  const leaseUntil = new Date(input.now.getTime() + (input.leaseSeconds ?? MODEL_COMPARISON_LEASE_SECONDS) * 1000).toISOString();
  return db.transaction(async (tx) => {
    const comparison = await lockComparison(tx, input.organizationId, input.comparisonId);
    if (!comparison || (comparison.status !== 'queued' && comparison.status !== 'running')) return { status: 'closed' };
    const scope = and(eq(modelComparisonItems.organizationId, input.organizationId), eq(modelComparisonItems.comparisonId, comparison.id));
    const [running] = await tx
      .select({ id: modelComparisonItems.id })
      .from(modelComparisonItems)
      .where(and(scope, eq(modelComparisonItems.status, 'running')))
      .limit(1);
    if (running) return { status: 'busy' };
    const [next] = await tx
      .select()
      .from(modelComparisonItems)
      .where(and(scope, eq(modelComparisonItems.status, 'pending')))
      .orderBy(asc(modelComparisonItems.position))
      .limit(1);
    if (!next) {
      await finishIfDone(tx, comparison, input.now);
      return { status: 'finished' };
    }
    let current = comparison;
    if (comparison.status === 'queued') {
      const [updated] = await tx
        .update(modelComparisons)
        .set({ status: 'running', startedAt: nowIso })
        .where(and(eq(modelComparisons.organizationId, input.organizationId), eq(modelComparisons.id, comparison.id)))
        .returning();
      if (updated) current = updated;
    }
    const [item] = await tx
      .update(modelComparisonItems)
      .set({ status: 'running', startedAt: nowIso, leaseUntil, workerInstanceId: input.workerInstanceId ?? null })
      .where(and(scope, eq(modelComparisonItems.id, next.id), eq(modelComparisonItems.status, 'pending')))
      .returning();
    if (!item) return { status: 'busy' };
    const [entry] = await tx
      .select()
      .from(modelComparisonEntries)
      .where(and(eq(modelComparisonEntries.organizationId, input.organizationId), eq(modelComparisonEntries.id, item.comparisonEntryId)))
      .limit(1);
    if (!entry) throw new Error('Voce del confronto mancante');
    return { status: 'claimed', claimed: { comparison: current, item, entry } };
  });
}

export type ComparisonItemOutcome =
  | { status: 'completed'; output: Record<string, unknown> }
  | { status: 'failed' | 'denied' | 'refused' | 'skipped'; outcomeCode: string };

/** Byte UTF-8 del JSON di una risposta (il database misura `octet_length(output::text)`, poco diverso: il tetto ha margine). */
export function comparisonOutputBytes(output: unknown): number {
  return Buffer.byteLength(JSON.stringify(output) ?? '', 'utf8');
}

/**
 * Chiude una riga `running` (compare-and-set) e, nella stessa transazione, accoda il lavoro della prossima riga oppure
 * chiude il confronto. Una risposta oltre il tetto di salvataggio diventa `failed OUTPUT_TOO_LARGE` (la risposta non si
 * salva). Null se la riga non era più `running` (per esempio chiusa `LEASE_EXPIRED` mentre la chiamata durava): l'esito
 * tardivo si scarta.
 */
export async function finishComparisonItem(
  db: Database,
  send: ModelComparisonSend,
  input: { organizationId: string; itemId: string; now: Date; outcome: ComparisonItemOutcome },
): Promise<ModelComparisonItemRow | null> {
  let outcome = input.outcome;
  if (outcome.status === 'completed' && comparisonOutputBytes(outcome.output) > MODEL_COMPARISON_OUTPUT_MAX_BYTES) {
    outcome = { status: 'failed', outcomeCode: MODEL_COMPARISON_OUTCOME_CODES.outputTooLarge };
  }
  const nowIso = input.now.toISOString();
  const values =
    outcome.status === 'completed'
      ? { status: 'completed', output: outcome.output, outcomeCode: null, finishedAt: nowIso, leaseUntil: null }
      : { status: outcome.status, outcomeCode: outcome.outcomeCode, output: null, finishedAt: nowIso, leaseUntil: null };
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ comparisonId: modelComparisonItems.comparisonId })
      .from(modelComparisonItems)
      .where(and(eq(modelComparisonItems.organizationId, input.organizationId), eq(modelComparisonItems.id, input.itemId)))
      .limit(1);
    if (!current) return null;
    const comparison = await lockComparison(tx, input.organizationId, current.comparisonId);
    if (!comparison) return null;
    const [row] = await tx
      .update(modelComparisonItems)
      .set(values)
      .where(
        and(
          eq(modelComparisonItems.organizationId, input.organizationId),
          eq(modelComparisonItems.id, input.itemId),
          eq(modelComparisonItems.status, 'running'),
        ),
      )
      .returning();
    if (!row) return null;
    await continueComparison(tx, send, comparison, input.now);
    return row;
  });
}

/** Dopo una riga chiusa: accoda il prossimo lavoro se restano righe da fare e il confronto è aperto, altrimenti lo chiude. */
async function continueComparison(tx: Transaction, send: ModelComparisonSend, comparison: ModelComparisonRow, now: Date): Promise<void> {
  if (comparison.status !== 'queued' && comparison.status !== 'running') return;
  if (await finishIfDone(tx, comparison, now)) return;
  const [pending] = await tx
    .select({ id: modelComparisonItems.id })
    .from(modelComparisonItems)
    .where(
      and(
        eq(modelComparisonItems.organizationId, comparison.organizationId),
        eq(modelComparisonItems.comparisonId, comparison.id),
        eq(modelComparisonItems.status, 'pending'),
      ),
    )
    .limit(1);
  if (pending) await send(tx, { organizationId: comparison.organizationId, comparisonId: comparison.id });
}

/**
 * Controllo periodico: righe `running` con il lease scaduto ⇒ `failed LEASE_EXPIRED` (mai richiamando il modello: la
 * chiamata, se è partita, resta nel registro con la sua prenotazione); confronti aperti senza righe in corso e senza
 * attività da `staleSeconds` ⇒ lavoro accodato di nuovo (le righe `pending` non sono mai partite: non è un nuovo
 * tentativo) o confronto chiuso se non resta nulla; i confronti delle righe appena chiuse si riprendono subito.
 * Restituisce il numero di righe chiuse, di confronti ripresi e di confronti chiusi.
 */
export async function expireStaleComparisons(
  db: Database,
  send: ModelComparisonSend,
  input: { now: Date; staleSeconds?: number },
): Promise<{ expiredItems: number; resumed: number; finished: number }> {
  const nowIso = input.now.toISOString();
  const staleLimit = new Date(input.now.getTime() - (input.staleSeconds ?? 600) * 1000).toISOString();
  const expired = await db.transaction(async (tx) => {
    const rows = await tx
      .update(modelComparisonItems)
      .set({ status: 'failed', outcomeCode: MODEL_COMPARISON_OUTCOME_CODES.leaseExpired, finishedAt: nowIso, leaseUntil: null })
      .where(and(eq(modelComparisonItems.status, 'running'), lt(modelComparisonItems.leaseUntil, nowIso)))
      .returning({ organizationId: modelComparisonItems.organizationId, comparisonId: modelComparisonItems.comparisonId });
    return rows;
  });
  // Un lavoro morto a metà non accoda il successivo: i confronti delle righe appena chiuse si riprendono subito.
  const expiredComparisons = new Map(expired.map((row) => [row.comparisonId, row.organizationId]));
  const open = await db.execute<{ organization_id: string; id: string }>(sql`
    select c.organization_id, c.id from model_comparisons c
    where c.status in ('queued', 'running')
      and not exists (select 1 from model_comparison_items i where i.comparison_id = c.id and i.status = 'running')
      and greatest(c.created_at, coalesce(c.started_at, c.created_at),
                   coalesce((select max(i.finished_at) from model_comparison_items i where i.comparison_id = c.id), c.created_at))
          < ${staleLimit}::timestamptz`);
  let resumed = 0;
  let finished = 0;
  const targets = new Map(open.map((row) => [row.id, row.organization_id]));
  for (const [id, organizationId] of expiredComparisons) targets.set(id, organizationId);
  for (const [id, organizationId] of targets) {
    const row = { id, organization_id: organizationId };
    await db.transaction(async (tx) => {
      const comparison = await lockComparison(tx, row.organization_id, row.id);
      if (!comparison) return;
      if (await finishIfDone(tx, comparison, input.now)) {
        finished += 1;
        return;
      }
      if (comparison.status === 'queued' || comparison.status === 'running') {
        await send(tx, { organizationId: comparison.organizationId, comparisonId: comparison.id });
        resumed += 1;
      }
    });
  }
  return { expiredItems: expired.length, resumed, finished };
}

/**
 * Dopo un'interruzione (righe chiuse con `WORKER_STOPPED` o `WORKER_LOST`): ogni confronto toccato si chiude se non
 * resta nulla da fare, altrimenti accoda il lavoro successivo (le righe non ancora partite). La riga interrotta non si
 * riprova mai.
 */
export async function continueComparisonsAfterInterruption(
  db: Database,
  send: ModelComparisonSend,
  input: { now: Date; comparisons: ReadonlyArray<{ organizationId: string; comparisonId: string }> },
): Promise<{ resumed: number; finished: number }> {
  let resumed = 0;
  let finished = 0;
  const seen = new Set<string>();
  for (const target of input.comparisons) {
    if (seen.has(target.comparisonId)) continue;
    seen.add(target.comparisonId);
    await db.transaction(async (tx) => {
      const comparison = await lockComparison(tx, target.organizationId, target.comparisonId);
      if (!comparison) return;
      if (await finishIfDone(tx, comparison, input.now)) {
        finished += 1;
        return;
      }
      if (comparison.status === 'queued' || comparison.status === 'running') {
        await send(tx, { organizationId: comparison.organizationId, comparisonId: comparison.id });
        resumed += 1;
      }
    });
  }
  return { resumed, finished };
}

/** Rinnovo del lease di una riga in corso (compare-and-set su `running`). */
export async function renewComparisonItemLease(
  db: Database,
  input: { organizationId: string; itemId: string; now: Date; leaseSeconds?: number },
): Promise<boolean> {
  const leaseUntil = new Date(input.now.getTime() + (input.leaseSeconds ?? MODEL_COMPARISON_LEASE_SECONDS) * 1000).toISOString();
  const rows = await db
    .update(modelComparisonItems)
    .set({ leaseUntil })
    .where(
      and(
        eq(modelComparisonItems.organizationId, input.organizationId),
        eq(modelComparisonItems.id, input.itemId),
        eq(modelComparisonItems.status, 'running'),
      ),
    )
    .returning({ id: modelComparisonItems.id });
  return rows.length === 1;
}

// ---------------------------------------------------------------------------------------------------------------
// Atti del proprietario: annullamento, scoperta, voto
// ---------------------------------------------------------------------------------------------------------------

/**
 * Annulla le righe non ancora partite e chiude il confronto `cancelled`, con l'audit. La riga eventualmente in corso
 * finisce da sola (la chiamata è già partita: non si interrompe). Già finito o annullato, o senza righe da fare ⇒
 * `MODEL_COMPARISON_NOT_CANCELLABLE`. Altra azienda ⇒ null.
 */
export async function cancelModelComparison(
  db: Database,
  input: { organizationId: string; comparisonId: string; userId: string; now: Date },
): Promise<{ comparison: ModelComparisonRow; cancelledItems: number } | null> {
  const nowIso = input.now.toISOString();
  return db.transaction(async (tx) => {
    const comparison = await lockComparison(tx, input.organizationId, input.comparisonId);
    if (!comparison) return null;
    if (comparison.status !== 'queued' && comparison.status !== 'running') {
      throw new ModelComparisonError('MODEL_COMPARISON_NOT_CANCELLABLE', 'Il confronto è già finito o annullato.');
    }
    const cancelled = await tx
      .update(modelComparisonItems)
      .set({ status: 'cancelled', outcomeCode: MODEL_COMPARISON_OUTCOME_CODES.cancelled, finishedAt: nowIso })
      .where(
        and(
          eq(modelComparisonItems.organizationId, input.organizationId),
          eq(modelComparisonItems.comparisonId, comparison.id),
          eq(modelComparisonItems.status, 'pending'),
        ),
      )
      .returning({ id: modelComparisonItems.id });
    if (cancelled.length === 0) {
      throw new ModelComparisonError('MODEL_COMPARISON_NOT_CANCELLABLE', 'Non ci sono chiamate da annullare: quelle partite non si fermano.');
    }
    const [updated] = await tx
      .update(modelComparisons)
      .set({ status: 'cancelled', finishedAt: nowIso, cancelledBy: input.userId })
      .where(and(eq(modelComparisons.organizationId, input.organizationId), eq(modelComparisons.id, comparison.id)))
      .returning();
    if (!updated) throw new Error('Confronto non annullato');
    await tx.insert(auditEvents).values({
      organizationId: input.organizationId,
      kind: 'model_comparison_cancelled',
      actorKind: 'owner',
      actorUserId: input.userId,
      details: { comparisonId: comparison.id, cancelledItems: cancelled.length },
    });
    return { comparison: updated, cancelledItems: cancelled.length };
  });
}

/** Scoperta anticipata? Confronto ancora aperto, righe da fare o in corso, o risposte senza voto. */
export async function comparisonRevealWouldBeEarly(db: Executor, comparison: ModelComparisonRow): Promise<boolean> {
  if (comparison.status === 'queued' || comparison.status === 'running') return true;
  const [row] = await db.execute<{ early: boolean }>(sql`
    select exists (
      select 1 from model_comparison_items i
      where i.organization_id = ${comparison.organizationId} and i.comparison_id = ${comparison.id}
        and (i.status in ('pending', 'running')
             or (i.status = 'completed' and not exists (
                   select 1 from model_comparison_votes v where v.organization_id = i.organization_id and v.item_id = i.id)))
    ) as early`);
  return row?.early === true;
}

/**
 * Scopre i nomi, una volta sola, con l'audit. Prima che tutti i voti siano dati (o a confronto aperto) serve
 * `confirmEarly`; «prima dei voti» lo registra il database. Altra azienda ⇒ null.
 */
export async function revealModelComparison(
  db: Database,
  input: { organizationId: string; comparisonId: string; userId: string; confirmEarly: boolean; now: Date },
): Promise<ModelComparisonRow | null> {
  return db.transaction(async (tx) => {
    const comparison = await lockComparison(tx, input.organizationId, input.comparisonId);
    if (!comparison) return null;
    if (comparison.revealedAt !== null) {
      throw new ModelComparisonError('MODEL_COMPARISON_ALREADY_REVEALED', 'I nomi sono già stati scoperti.');
    }
    const early = await comparisonRevealWouldBeEarly(tx, comparison);
    if (early && !input.confirmEarly) {
      throw new ModelComparisonError(
        'MODEL_COMPARISON_REVEAL_NOT_CONFIRMED',
        'Non tutti i voti sono dati: per scoprire i nomi adesso serve una conferma, e resterà scritto.',
        'confirmEarly',
      );
    }
    const [updated] = await tx
      .update(modelComparisons)
      .set({ revealedAt: input.now.toISOString(), revealedBy: input.userId })
      .where(and(eq(modelComparisons.organizationId, input.organizationId), eq(modelComparisons.id, comparison.id)))
      .returning();
    if (!updated) throw new Error('Nomi non scoperti');
    await tx.insert(auditEvents).values({
      organizationId: input.organizationId,
      kind: 'model_comparison_revealed',
      actorKind: 'owner',
      actorUserId: input.userId,
      details: { comparisonId: comparison.id, early: updated.revealedEarly === true, status: updated.status },
    });
    return updated;
  });
}

/**
 * Voto di una risposta: i criteri sono esattamente quelli del caso (`MODEL_COMPARISON_VOTE_INVALID`), la riga ha la
 * risposta (`MODEL_COMPARISON_NOT_VOTABLE`), compare-and-set sulla versione (0 senza voto;
 * `MODEL_COMPARISON_VOTE_VERSION_CONFLICT`). Riga di un altro confronto o azienda ⇒ null.
 */
export async function voteComparisonItem(
  db: Database,
  input: {
    organizationId: string;
    comparisonId: string;
    itemId: string;
    userId: string;
    scores: Readonly<Record<string, number>>;
    note: string | null;
    expectedVersion: number;
    now: Date;
  },
): Promise<ModelComparisonVoteRow | null> {
  return db.transaction(async (tx) => {
    const [locked] = await tx.execute<{ id: string; status: string; case_key: string }>(sql`
      select id, status, case_key from model_comparison_items
      where organization_id = ${input.organizationId} and id = ${input.itemId} and comparison_id = ${input.comparisonId}
      for update`);
    if (!locked) return null;
    if (locked.status !== 'completed') {
      throw new ModelComparisonError('MODEL_COMPARISON_NOT_VOTABLE', 'Si vota solo una risposta arrivata.');
    }
    if (!isBenchmarkCaseKey(locked.case_key)) throw new Error('Caso sconosciuto');
    const expected = benchmarkCriteria(locked.case_key).map((criterion) => criterion.key).sort();
    const given = Object.keys(input.scores).sort();
    if (expected.length !== given.length || expected.some((key, index) => key !== given[index])) {
      const missing = expected.filter((key) => !given.includes(key));
      throw new ModelComparisonError(
        'MODEL_COMPARISON_VOTE_INVALID',
        missing.length > 0 ? 'Dai un voto a ogni criterio del caso.' : 'Criteri diversi da quelli del caso.',
        `scores.${missing[0] ?? given.find((key) => !expected.includes(key)) ?? ''}`,
      );
    }
    const [existing] = await tx
      .select()
      .from(modelComparisonVotes)
      .where(and(eq(modelComparisonVotes.organizationId, input.organizationId), eq(modelComparisonVotes.itemId, input.itemId)))
      .limit(1);
    if ((existing?.version ?? 0) !== input.expectedVersion) {
      throw new ModelComparisonError(
        'MODEL_COMPARISON_VOTE_VERSION_CONFLICT',
        'Il voto è cambiato nel frattempo: rileggi la pagina.',
        'expectedVersion',
      );
    }
    const scores = Object.fromEntries(given.map((key) => [key, input.scores[key] as number]));
    const nowIso = input.now.toISOString();
    if (!existing) {
      const [row] = await tx
        .insert(modelComparisonVotes)
        .values({
          organizationId: input.organizationId,
          itemId: input.itemId,
          scores,
          note: input.note,
          version: 1,
          votedBy: input.userId,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .returning();
      return row ?? null;
    }
    const [row] = await tx
      .update(modelComparisonVotes)
      .set({ scores, note: input.note, version: existing.version + 1, votedBy: input.userId, updatedAt: nowIso })
      .where(and(eq(modelComparisonVotes.id, existing.id), eq(modelComparisonVotes.version, existing.version)))
      .returning();
    return row ?? null;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Letture
// ---------------------------------------------------------------------------------------------------------------

export type ComparisonStatusCounts = Record<ModelComparisonItemStatus, number> & { total: number };

export interface ModelComparisonEntryDetail extends ModelComparisonEntryRow {
  catalog: typeof modelCatalogEntries.$inferSelect;
}

export interface ModelComparisonCallRow {
  id: string;
  comparisonItemId: string;
  status: string;
  /** Codice d'errore della chiamata (`INTERRUPTED` se chiusa come interrotta, puntata 106). */
  errorCode: string | null;
  durationMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCost: string | null;
  currency: string | null;
  reservedEur: string | null;
  costEur: string | null;
  startedAt: string;
}

export interface ModelComparisonDetail {
  comparison: ModelComparisonRow;
  entries: ModelComparisonEntryDetail[];
  items: ModelComparisonItemRow[];
  votes: ModelComparisonVoteRow[];
  calls: ModelComparisonCallRow[];
  /** Somme di tutte le chiamate del confronto, in euro con quattro decimali. */
  spentEur: string;
  reservedEur: string;
}

const emptyCounts = (): ComparisonStatusCounts => ({
  total: 0,
  pending: 0,
  running: 0,
  completed: 0,
  failed: 0,
  denied: 0,
  refused: 0,
  skipped: 0,
  cancelled: 0,
});

export function countComparisonItems(items: ReadonlyArray<Pick<ModelComparisonItemRow, 'status'>>): ComparisonStatusCounts {
  const counts = emptyCounts();
  for (const item of items) {
    counts.total += 1;
    if (item.status in counts) counts[item.status as ModelComparisonItemStatus] += 1;
  }
  return counts;
}

type MoneyRow = { comparison_id: string; spent: string; reserved: string };

async function comparisonMoney(db: Executor, organizationId: string, comparisonIds: readonly string[]): Promise<Map<string, { spent: string; reserved: string }>> {
  if (comparisonIds.length === 0) return new Map();
  const rows = await db.execute<MoneyRow>(sql`
    select i.comparison_id,
      coalesce(sum(m.cost_eur) filter (where m.status <> 'started'), 0)::numeric(14, 4)::text as spent,
      coalesce(sum(m.reserved_eur) filter (where m.status = 'started'), 0)::numeric(14, 4)::text as reserved
    from model_calls m
    join model_comparison_items i on i.organization_id = m.organization_id and i.id = m.comparison_item_id
    where m.organization_id = ${organizationId}
      and i.comparison_id in (${sql.join(comparisonIds.map((id) => sql`${id}::uuid`), sql`, `)})
    group by i.comparison_id`);
  return new Map(rows.map((row) => [row.comparison_id, { spent: row.spent, reserved: row.reserved }]));
}

/** Confronto completo dell'azienda (voci con la voce del catalogo, righe, voti, chiamate), oppure null. */
export async function readModelComparison(db: Executor, organizationId: string, comparisonId: string): Promise<ModelComparisonDetail | null> {
  const [comparison] = await db
    .select()
    .from(modelComparisons)
    .where(and(eq(modelComparisons.organizationId, organizationId), eq(modelComparisons.id, comparisonId)))
    .limit(1);
  if (!comparison) return null;
  const entryRows = await db
    .select({ entry: modelComparisonEntries, catalog: modelCatalogEntries })
    .from(modelComparisonEntries)
    .innerJoin(
      modelCatalogEntries,
      and(eq(modelCatalogEntries.organizationId, modelComparisonEntries.organizationId), eq(modelCatalogEntries.id, modelComparisonEntries.entryId)),
    )
    .where(and(eq(modelComparisonEntries.organizationId, organizationId), eq(modelComparisonEntries.comparisonId, comparisonId)))
    .orderBy(asc(modelComparisonEntries.label));
  const items = await db
    .select()
    .from(modelComparisonItems)
    .where(and(eq(modelComparisonItems.organizationId, organizationId), eq(modelComparisonItems.comparisonId, comparisonId)))
    .orderBy(asc(modelComparisonItems.position));
  const itemIds = items.map((item) => item.id);
  const votes =
    itemIds.length === 0
      ? []
      : await db
          .select()
          .from(modelComparisonVotes)
          .where(and(eq(modelComparisonVotes.organizationId, organizationId), inArray(modelComparisonVotes.itemId, itemIds)));
  const callRows =
    itemIds.length === 0
      ? []
      : await db
          .select({
            id: modelCalls.id,
            comparisonItemId: modelCalls.comparisonItemId,
            status: modelCalls.status,
            errorCode: modelCalls.errorCode,
            durationMs: modelCalls.durationMs,
            inputTokens: modelCalls.inputTokens,
            outputTokens: modelCalls.outputTokens,
            estimatedCost: modelCalls.estimatedCost,
            currency: modelCalls.currency,
            reservedEur: modelCalls.reservedEur,
            costEur: modelCalls.costEur,
            startedAt: modelCalls.startedAt,
          })
          .from(modelCalls)
          .where(and(eq(modelCalls.organizationId, organizationId), isNotNull(modelCalls.comparisonItemId), inArray(modelCalls.comparisonItemId, itemIds)));
  const calls = callRows.flatMap((row) => (row.comparisonItemId === null ? [] : [{ ...row, comparisonItemId: row.comparisonItemId }]));
  const money = (await comparisonMoney(db, organizationId, [comparisonId])).get(comparisonId);
  return {
    comparison,
    entries: entryRows.map((row) => ({ ...row.entry, catalog: row.catalog })),
    items,
    votes,
    calls,
    spentEur: money?.spent ?? '0.0000',
    reservedEur: money?.reserved ?? '0.0000',
  };
}

export interface ModelComparisonListRow {
  comparison: ModelComparisonRow;
  /** Voci del catalogo scelte, in ordine di chiave (senza etichette). */
  catalog: Array<typeof modelCatalogEntries.$inferSelect>;
  counts: ComparisonStatusCounts;
  votes: { voted: number; missing: number };
  spentEur: string;
  reservedEur: string;
}

/** Confronti dell'azienda dal più recente, a pagine, con conteggi, voti e spesa (poche letture aggregate). */
export async function listModelComparisons(
  db: Executor,
  input: { organizationId: string; limit: number; offset: number; status?: ModelComparisonStatus },
): Promise<{ rows: ModelComparisonListRow[]; total: number }> {
  const where = and(
    eq(modelComparisons.organizationId, input.organizationId),
    input.status ? eq(modelComparisons.status, input.status) : undefined,
  );
  const comparisons = await db
    .select()
    .from(modelComparisons)
    .where(where)
    .orderBy(desc(modelComparisons.createdAt), desc(modelComparisons.id))
    .limit(input.limit)
    .offset(input.offset);
  const [total] = await db.select({ n: sql<number>`count(*)::int` }).from(modelComparisons).where(where);
  const ids = comparisons.map((row) => row.id);
  if (ids.length === 0) return { rows: [], total: total?.n ?? 0 };
  const entryRows = await db
    .select({ comparisonId: modelComparisonEntries.comparisonId, catalog: modelCatalogEntries })
    .from(modelComparisonEntries)
    .innerJoin(
      modelCatalogEntries,
      and(eq(modelCatalogEntries.organizationId, modelComparisonEntries.organizationId), eq(modelCatalogEntries.id, modelComparisonEntries.entryId)),
    )
    .where(and(eq(modelComparisonEntries.organizationId, input.organizationId), inArray(modelComparisonEntries.comparisonId, ids)));
  const countRows = await db.execute<{ comparison_id: string; status: string; n: number; unvoted: number }>(sql`
    select i.comparison_id, i.status, count(*)::int as n,
      (count(*) filter (where i.status = 'completed' and v.id is null))::int as unvoted
    from model_comparison_items i
    left join model_comparison_votes v on v.organization_id = i.organization_id and v.item_id = i.id
    where i.organization_id = ${input.organizationId}
      and i.comparison_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
    group by i.comparison_id, i.status`);
  const money = await comparisonMoney(db, input.organizationId, ids);
  const rows = comparisons.map((comparison) => {
    const counts = emptyCounts();
    let missing = 0;
    for (const row of countRows) {
      if (row.comparison_id !== comparison.id) continue;
      counts.total += row.n;
      if (row.status in counts) counts[row.status as ModelComparisonItemStatus] += row.n;
      missing += row.unvoted;
    }
    const catalog = entryRows
      .filter((row) => row.comparisonId === comparison.id)
      .map((row) => row.catalog)
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const spent = money.get(comparison.id);
    return {
      comparison,
      catalog,
      counts,
      votes: { voted: counts.completed - missing, missing },
      spentEur: spent?.spent ?? '0.0000',
      reservedEur: spent?.reserved ?? '0.0000',
    };
  });
  return { rows, total: total?.n ?? 0 };
}
