import { buildBenchmarkRequest, isBenchmarkCaseKey, MODEL_COMPARISON_OUTCOME_CODES, type ModelComparisonJob } from '@iconweave/contracts';
import { parseEurAmount } from '@iconweave/core';
import {
  claimNextComparisonItem,
  type ComparisonItemOutcome,
  type Database,
  expireStaleComparisons,
  finishComparisonItem,
  type ModelComparisonItemRow,
  type ModelComparisonSend,
} from '@iconweave/database';
import type { ComparisonCallResult, ModelGateway } from '@iconweave/integrations';
import type { QueueLogger } from '../fic/queue.js';

// Esecuzione del confronto tra modelli (lavoro `model-comparison` `{organizationId, comparisonId}`, scheda D03). Un
// lavoro fa al più UNA chiamata:
// 1. presa in carico della prossima riga da fare (compare-and-set `pending → running` con lease, sotto il lock del
//    confronto); riga già in corso ⇒ niente (ci pensa l'altro lavoro); nessuna riga ⇒ confronto chiuso;
// 2. richiesta costruita dal registro dei casi (istruzioni fisse, dati inventati, schema, tetti del caso);
// 3. `ModelGateway.runComparisonCall` con la voce della riga, SENZA transazioni aperte, senza riserva né secondo
//    tentativo; prima della chiamata, sotto il lock della porta, il tetto del confronto (`skipped`);
// 4. esito con un compare-and-set su `running`, e nella stessa transazione il lavoro della riga successiva (o la chiusura).
// Il lavoro è consegnato almeno una volta: una consegna doppia trova la riga già in corso o già finita e non chiama
// nulla. Le risposte sono dati da leggere: questo codice non le interpreta (le controlla con lo schema, regola 11).
// I log portano solo identificativi, stati e codici: mai il testo delle risposte.

export interface ModelComparisonRunnerOptions {
  db: Database;
  gateway: Pick<ModelGateway, 'runComparisonCall'>;
  send: ModelComparisonSend;
  logger: QueueLogger;
  clock?: { now(): Date };
  /** Istanza del worker registrata all'avvio (migrazione 0063): la riga presa la porta con sé. */
  workerInstanceId?: string | null;
}

/** Esito della porta ⇒ esito della riga. */
export function comparisonOutcomeOf(result: ComparisonCallResult<unknown>): ComparisonItemOutcome {
  switch (result.status) {
    case 'completed': {
      const parsed = result.parsed;
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? { status: 'completed', output: parsed as Record<string, unknown> }
        : { status: 'failed', outcomeCode: 'OUTPUT_INVALID' };
    }
    case 'refused':
      return { status: 'refused', outcomeCode: MODEL_COMPARISON_OUTCOME_CODES.refused };
    case 'failed':
      return { status: 'failed', outcomeCode: result.code };
    case 'denied':
      return { status: 'denied', outcomeCode: result.code };
    case 'skipped':
      return { status: 'skipped', outcomeCode: result.code };
  }
}

export class ModelComparisonRunner {
  private readonly db: Database;
  private readonly gateway: Pick<ModelGateway, 'runComparisonCall'>;
  private readonly send: ModelComparisonSend;
  private readonly logger: QueueLogger;
  private readonly clock: { now(): Date };
  private readonly workerInstanceId: string | null;

  constructor(options: ModelComparisonRunnerOptions) {
    this.workerInstanceId = options.workerInstanceId ?? null;
    this.db = options.db;
    this.gateway = options.gateway;
    this.send = options.send;
    this.logger = options.logger;
    this.clock = options.clock ?? { now: () => new Date() };
  }

  /** Controllo periodico: righe oltre il lease ⇒ `failed LEASE_EXPIRED`, confronti fermi ripresi o chiusi. */
  async expire(): Promise<{ expiredItems: number; resumed: number; finished: number }> {
    const result = await expireStaleComparisons(this.db, this.send, { now: this.clock.now() });
    if (result.expiredItems + result.resumed + result.finished > 0) {
      this.logger.warn(`Confronti: ${result.expiredItems} righe scadute, ${result.resumed} ripresi, ${result.finished} chiusi`);
    }
    return result;
  }

  /** Una riga del confronto; null se non c'era nulla da fare. */
  async run(job: ModelComparisonJob): Promise<ModelComparisonItemRow | null> {
    const { organizationId, comparisonId } = job;
    const claim = await claimNextComparisonItem(this.db, {
      organizationId,
      comparisonId,
      now: this.clock.now(),
      workerInstanceId: this.workerInstanceId,
    });
    if (claim.status !== 'claimed') {
      this.logger.log(`Confronto ${comparisonId}: ${claim.status}, nessuna chiamata`);
      return null;
    }
    const { comparison, item, entry } = claim.claimed;
    if (!isBenchmarkCaseKey(item.caseKey)) {
      return finishComparisonItem(this.db, this.send, {
        organizationId,
        itemId: item.id,
        now: this.clock.now(),
        outcome: { status: 'failed', outcomeCode: 'TASK_UNKNOWN' },
      });
    }
    const request = buildBenchmarkRequest(item.caseKey, item.inputKey);
    let outcome: ComparisonItemOutcome;
    try {
      const result = await this.gateway.runComparisonCall({
        organizationId,
        comparisonId,
        itemId: item.id,
        entryId: entry.entryId,
        caseKey: item.caseKey,
        capEur: parseEurAmount(comparison.capEur),
        request,
      });
      outcome = comparisonOutcomeOf(result);
    } catch (error) {
      // Errore della porta (database, configurazione): la riga si chiude, mai un nuovo tentativo.
      this.logger.warn(`Confronto ${comparisonId}, riga ${item.id}: porta interrotta (${error instanceof Error ? error.name : 'errore'})`);
      outcome = { status: 'failed', outcomeCode: 'UNKNOWN' };
    }
    const finished = await finishComparisonItem(this.db, this.send, { organizationId, itemId: item.id, now: this.clock.now(), outcome });
    this.logger.log(`Confronto ${comparisonId}, riga ${item.position}: ${finished?.status ?? 'esito tardivo scartato'}${finished?.outcomeCode ? ` (${finished.outcomeCode})` : ''}`);
    return finished;
  }
}
