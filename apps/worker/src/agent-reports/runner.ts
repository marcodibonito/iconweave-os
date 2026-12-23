import {
  AGENT_REPORT_MESSAGE_COUNT,
  AGENT_REPORT_TASKS,
  type AgentReportJob,
  type AgentReportOutput,
  type AgentReportTaskSpec,
} from '@iconweave/contracts';
import { findModelTask, type JsonObject, maxInputTokens, type ModelTiming, reportModelTiming } from '@iconweave/core';
import {
  advanceCommercialChainSafelyIn,
  AgentReportError,
  type AgentReportOutcome,
  type AgentReportSend,
  type AgentReportRow,
  type AgentReportTransaction,
  agentReportTaskKey,
  claimAgentReport,
  type Database,
  closeInterruptedModelCalls,
  type ExpiredAgentReport,
  expireStaleReports,
  type InterruptedModelCall,
  failQueuedAgentReport,
  finishAgentReport,
  loadAgentReport,
  loadReportModelTiming,
} from '@iconweave/database';
import { type ModelGateway, modelRequestInputBytes, type ModelRequest, type ModelRunResult } from '@iconweave/integrations';
import type { QueueLogger } from '../fic/queue.js';
import { WORKER_REPORT_TASKS } from './tasks.js';

/** Chiamate chiuse per lotto e lotti al più per giro: il resto al giro dopo. */
export const INTERRUPTED_CALLS_BATCH = 200;
export const INTERRUPTED_CALLS_MAX_BATCHES = 10;

// Esecuzione di un rapporto degli agenti (lavoro `agent-report` `{organizationId, reportId}`): rapporto tecnico del CTO,
// briefing del mattino del CEO, qualificazione di un lead o smistamento di un candidato della posta del CMO, con dati, schemi e istruzioni scelti dal registro dei compiti (`tasks.ts`). Il lavoro è consegnato almeno una volta: è idempotente perché tutto passa da compare-and-set sullo
// stato del rapporto.
// 1. chiude i rapporti dell'azienda rimasti a metà (lease scaduto ⇒ `failed LEASE_EXPIRED`, mai una nuova chiamata);
// 2. se il rapporto non è `queued` (già preso da un'altra consegna, finito, di un'altra azienda) non fa nulla;
// 3. legge i dati del compito (transazione di sola lettura) e li ricontrolla con lo schema chiuso del compito;
//    e controlla che la richiesta non superi la dimensione massima del compito (stima del tetto di spesa: `INPUT_TOO_LARGE`);
// 4. presa in carico: `queued → running` con dati, impronta e lease nella stessa transazione, poi chiusa;
// 5. chiama `ModelGateway.run` (agente del compito, con il rapporto: ogni chiamata nasce collegata, migrazione 0067)
//    SENZA transazioni aperte; nessun nuovo tentativo dopo;
// 6. ricontrolla la risposta con lo schema e salva l'esito con un compare-and-set su `running`.
// I log portano solo identificativi, stati e codici: mai i dati né il rapporto.

/** Errori della lettura dei dati che dicono «soggetto non più leggibile» (`SUBJECT_MISSING`). */
const SUBJECT_MISSING_ERRORS = new Set([
  'ReportSubjectMissing',
  'LeadQualificationSubjectMissing',
  'MailTriageSubjectMissing',
  'OfferDraftSubjectMissing',
  'OfferEstimateSubjectMissing',
  'OfferReviewSubjectMissing',
  'InitiativeDossierSubjectMissing',
  'AgentTaskSubjectMissing',
]);
/** Soggetto presente ma non più adatto al compito: il rapporto si nega con il codice, senza chiamare il modello. */
const SUBJECT_DENIED_ERRORS: Readonly<Record<string, string>> = {
  MailTriageSubjectNotPending: 'SUBJECT_NOT_PENDING',
  OfferDraftSubjectClosed: 'SUBJECT_CLOSED',
  OfferEstimateSubjectClosed: 'SUBJECT_CLOSED',
  OfferReviewSubjectClosed: 'SUBJECT_CLOSED',
  OfferReviewMarginNotAvailable: 'MARGIN_NOT_AVAILABLE',
  OfferDraftCatalogEmpty: 'CATALOG_EMPTY',
  OfferDraftCatalogTooLarge: 'CATALOG_TOO_LARGE',
  WeeklyReviewNothingToReview: 'NOTHING_TO_REVIEW',
  InitiativeDossierSubjectClosed: 'SUBJECT_CLOSED',
  AgentTaskSubjectClosed: 'SUBJECT_CLOSED',
  AgentTaskSubjectAgentMismatch: 'SUBJECT_AGENT_MISMATCH',
};

export interface AgentReportRunnerOptions {
  db: Database;
  gateway: Pick<ModelGateway, 'run'>;
  logger: QueueLogger;
  clock?: { now(): Date };
  /** Istanza del worker registrata all'avvio (migrazione 0063): il rapporto preso la porta con sé. */
  workerInstanceId?: string | null;
  /**
   * Accodamento del passo successivo di una catena commerciale (puntata 82), nella transazione che completa il passo.
   * Il worker lo collega all'avvio delle code (`attachSend`); le prove lo passano qui.
   */
  send?: AgentReportSend | null;
}

export class AgentReportRunner {
  private readonly db: Database;
  private readonly gateway: Pick<ModelGateway, 'run'>;
  private readonly logger: QueueLogger;
  private readonly clock: { now(): Date };
  private readonly workerInstanceId: string | null;
  private send: AgentReportSend | null;

  constructor(options: AgentReportRunnerOptions) {
    this.workerInstanceId = options.workerInstanceId ?? null;
    this.send = options.send ?? null;
    this.db = options.db;
    this.gateway = options.gateway;
    this.logger = options.logger;
    this.clock = options.clock ?? { now: () => new Date() };
  }

  /** Collega l'accodamento dei passi delle catene (all'avvio delle code: pg-boss esiste solo allora). */
  attachSend(send: AgentReportSend): void {
    this.send = send;
  }

  /** Controllo periodico (tutte le aziende): rapporti `running` oltre il lease e `queued` da troppo. */
  async expire(): Promise<ExpiredAgentReport[]> {
    const closed = await expireStaleReports(this.db, { now: this.clock.now() });
    for (const row of closed) this.logger.warn(`Rapporto ${row.id}: ${row.status} (${row.outcomeCode ?? '-'})`);
    // Stesso giro (ogni 5 minuti): le chiamate rimaste aperte (puntata 106). Un errore non ferma la scadenza dei rapporti.
    try {
      await this.closeInterruptedCalls();
    } catch (error) {
      this.logger.warn(`Chiamate interrotte: giro non riuscito (${error instanceof Error ? error.name : 'errore'})`);
    }
    return closed;
  }

  /**
   * Chiude come interrotte le chiamate ai modelli rimaste `started` (puntata 106): rapporto o riga di confronto già finiti
   * (righe di prima della migrazione 0084) e chiamate senza padrone oltre `MODEL_CALL_ORPHAN_AFTER_MINUTES`. Lotti brevi,
   * ognuno un'istruzione sola, al più `INTERRUPTED_CALLS_MAX_BATCHES` per giro; mai una chiamata nuova. Nel registro solo
   * l'identificativo e il perché.
   */
  async closeInterruptedCalls(): Promise<InterruptedModelCall[]> {
    const closed: InterruptedModelCall[] = [];
    for (let batch = 0; batch < INTERRUPTED_CALLS_MAX_BATCHES; batch += 1) {
      const rows = await closeInterruptedModelCalls(this.db, { limit: INTERRUPTED_CALLS_BATCH });
      for (const row of rows) this.logger.warn(`Chiamata ${row.callId}: chiusa come interrotta (${row.reason})`);
      closed.push(...rows);
      if (rows.length < INTERRUPTED_CALLS_BATCH) break;
    }
    return closed;
  }

  async run(job: AgentReportJob): Promise<AgentReportRow | null> {
    const { organizationId, reportId } = job;
    await expireStaleReports(this.db, { organizationId, now: this.clock.now() });
    const report = await loadAgentReport(this.db, organizationId, reportId);
    if (!report) {
      this.logger.warn(`Rapporto ${reportId}: non trovato in questa azienda, lavoro ignorato`);
      return null;
    }
    if (report.status !== 'queued') {
      this.logger.log(`Rapporto ${reportId}: già ${report.status}, lavoro ignorato`);
      return report;
    }
    const taskKey = agentReportTaskKey(report);
    const task = taskKey ? findModelTask(taskKey) : null;
    if (!taskKey || !task) return this.failQueued(report, 'TASK_UNKNOWN');

    const spec = WORKER_REPORT_TASKS[taskKey];
    // Dati in ingresso: forma chiusa, ricontrollata qui prima di partire (ai limiti la forma si ricontrolla).
    let facts: Record<string, unknown>;
    try {
      facts = spec.checkFacts(
        await spec.readFacts(this.db, {
          organizationId,
          now: this.clock.now(),
          leadId: report.leadId,
          mailCandidateId: report.mailCandidateId,
          opportunityId: report.opportunityId,
          initiativeId: report.initiativeId,
          periodYear: report.periodYear,
          agentTaskId: report.agentTaskId,
          requestedAt: new Date(report.requestedAt),
        }),
      );
    } catch (error) {
      // Un dato fuori forma: nulla parte verso il modello. Il database spento invece si rilancia (il lease non c'è
      // ancora: il rapporto resta in coda e scade da sé).
      if (error instanceof Error && error.name === 'ZodError') return this.failQueued(report, 'INPUT_INVALID');
      // Soggetto (il lead, il candidato) assente o non più leggibile in questa azienda: nulla parte.
      if (error instanceof Error && SUBJECT_MISSING_ERRORS.has(error.name)) return this.failQueued(report, 'SUBJECT_MISSING');
      // Candidato della posta già deciso dal proprietario, trattativa chiusa, listino vuoto o troppo lungo, margine
      // dell'ultima versione non più calcolato (parere del CFO): si nega, senza chiamare il modello.
      const deniedCode = error instanceof Error ? SUBJECT_DENIED_ERRORS[error.name] : undefined;
      if (deniedCode !== undefined) return this.failQueued(report, deniedCode, 'denied');
      throw error;
    }
    // Richiesta più grande di quella su cui la verifica preliminare stima il costo massimo: non parte.
    const built = spec.buildRequest(facts);
    if (!requestWithinBounds(built, AGENT_REPORT_TASKS[taskKey])) return this.failQueued(report, 'INPUT_TOO_LARGE');
    // Tempi per strada (puntata 65): timeout della chiamata dal più lento tra principale e riserva (LM Studio più lungo
    // delle API in rete) e lease della presa in carico che lo copre sempre. Lettura non riuscita ⇒ tempi in rete.
    const timing: ModelTiming = await loadReportModelTiming(this.db, { organizationId, agentKey: task.agentKey, now: this.clock.now() }).catch(
      () => reportModelTiming([]),
    );
    const request = { ...built, timeoutMs: timing.timeoutSeconds * 1000 };

    let claimed: AgentReportRow | null;
    try {
      claimed = await claimAgentReport(this.db, {
        organizationId,
        reportId,
        input: facts as unknown as JsonObject,
        now: this.clock.now(),
        leaseSeconds: timing.leaseSeconds,
        workerInstanceId: this.workerInstanceId,
      });
    } catch (error) {
      // Battito su un compito la cui delega è venuta meno dopo l'accodamento (puntata 80): negato, nessuna chiamata.
      if (error instanceof AgentReportError && error.code === 'AGENT_REPORT_DELEGATION_NOT_VALID') {
        return this.failQueued(report, 'DELEGATION_NOT_VALID', 'denied');
      }
      throw error;
    }
    if (!claimed) {
      this.logger.log(`Rapporto ${reportId}: preso in carico da un'altra consegna, lavoro ignorato`);
      return loadAgentReport(this.db, organizationId, reportId);
    }

    // Nessuna transazione aperta da qui alla risposta del modello.
    let outcome: AgentReportOutcome;
    try {
      const result = await this.gateway.run({
        organizationId,
        agentKey: task.agentKey,
        taskKey,
        // Ogni chiamata nasce collegata al rapporto (migrazione 0067): anche se da qui in poi qualcosa va storto, la
        // chiusura del rapporto la ritrova da sé.
        agentReportId: reportId,
        request,
      });
      outcome = outcomeOf(result, AGENT_REPORT_TASKS[taskKey].outputSchema);
      // Controlli deterministici sulla risposta (solo i compiti che ne hanno): salvati con il rapporto, mai decisivi.
      if (outcome.status === 'completed' && spec.checkOutput) {
        outcome = { ...outcome, outputChecks: spec.checkOutput(outcome.output, facts) as JsonObject };
      }
    } catch {
      // La porta d'ingresso non dovrebbe lanciare (errori del fornitore già tradotti); se succede (database), esito
      // generico e nessun nuovo tentativo. Le chiamate già scritte non si perdono: sono collegate al rapporto dalla
      // nascita e la chiusura le aggiunge a `model_call_ids` (trigger `agent_reports_calls_fill`).
      outcome = { status: 'failed', outcomeCode: 'UNKNOWN', modelCallIds: [] };
    }
    const finishedAt = this.clock.now();
    const completed = outcome.status === 'completed' ? outcome : null;
    const chainId = report.commercialChainId;
    const send = this.send;
    const onCompleted =
      completed && (spec.onCompleted || chainId !== null)
        ? async (tx: AgentReportTransaction, row: AgentReportRow) => {
            if (spec.onCompleted) {
              await spec.onCompleted(tx, {
                organizationId,
                reportId,
                now: finishedAt,
                facts,
                output: completed.output as AgentReportOutput,
                outputChecks: (completed.outputChecks ?? null) as Record<string, unknown> | null,
                report: row,
                warn: (message) => this.logger.warn(message),
              });
            }
            // Passo di una catena commerciale: il successivo si accoda (o la catena si ferma col motivo) nella stessa
            // transazione che completa questo, in un savepoint. Un errore inatteso dell'avanzamento non annulla il
            // completamento: la catena si ferma `ADVANCE_FAILED` e nel log va solo l'etichetta dell'errore. Se nemmeno
            // l'arresto si scrive, la chiusura non si fa: il lease la chiude e la catena si ferma come interrotta.
            if (chainId !== null) {
              if (!send) throw new Error('Accodamento dei passi delle catene non collegato');
              const chain = await advanceCommercialChainSafelyIn(tx, send, {
                report: row,
                now: finishedAt,
                onError: (label) => this.logger.warn(`Catena ${chainId}: avanzamento dopo il rapporto ${reportId} non riuscito (${label})`),
              });
              if (chain) this.logger.log(`Catena ${chain.id}: ${chain.status} (${chain.currentStep}${chain.stopCode ? `, ${chain.stopCode}` : ''})`);
            }
          }
        : undefined;
    const finished = await finishAgentReport(this.db, {
      organizationId,
      reportId,
      now: finishedAt,
      outcome,
      ...(onCompleted ? { onCompleted } : {}),
    });
    if (!finished) {
      this.logger.warn(`Rapporto ${reportId}: non più in corso alla fine della chiamata (esito scartato)`);
      return loadAgentReport(this.db, organizationId, reportId);
    }
    this.logger.log(
      `Rapporto ${reportId}: ${finished.status}${finished.outcomeCode ? ` (${finished.outcomeCode})` : ''}, ` +
        `${finished.modelCallIds.length} chiamate al modello`,
    );
    return finished;
  }

  private async failQueued(report: AgentReportRow, outcomeCode: string, status: 'failed' | 'denied' = 'failed'): Promise<AgentReportRow | null> {
    const row = await failQueuedAgentReport(this.db, {
      organizationId: report.organizationId,
      reportId: report.id,
      now: this.clock.now(),
      outcomeCode,
      status,
    });
    this.logger.warn(`Rapporto ${report.id}: ${status} (${outcomeCode}) senza chiamare il modello`);
    return row;
  }
}

/**
 * Vero se la richiesta resta entro i limiti del compito: token d'ingresso stimati (byte UTF-8 più il margine per
 * messaggio) non oltre quelli della richiesta massima (`maxInputBytes`, un messaggio) e token d'uscita non oltre
 * `maxOutputTokens`. Sono i limiti con cui la verifica preliminare calcola il costo massimo.
 */
export function requestWithinBounds(
  request: ModelRequest<unknown>,
  spec: Pick<AgentReportTaskSpec, 'maxInputBytes' | 'maxOutputTokens'>,
): boolean {
  const tokens = maxInputTokens({ inputBytes: modelRequestInputBytes(request), messageCount: request.messages.length });
  const bound = maxInputTokens({ inputBytes: spec.maxInputBytes, messageCount: AGENT_REPORT_MESSAGE_COUNT });
  return tokens <= bound && request.maxTokens <= spec.maxOutputTokens;
}

/**
 * Esito della porta d'ingresso ⇒ esito del rapporto. La risposta si ricontrolla qui, all'arrivo, con lo schema del
 * compito: fuori forma ⇒ `OUTPUT_INVALID`, nessun nuovo tentativo.
 */
export function outcomeOf(result: ModelRunResult<AgentReportOutput>, outputSchema: AgentReportTaskSpec['outputSchema']): AgentReportOutcome {
  const modelCallIds = [...result.callIds];
  if (result.status === 'denied') return { status: 'denied', outcomeCode: result.code, modelCallIds };
  const target = { modelEntryId: result.candidate.entryId, region: result.candidate.region, forced: result.forced };
  if (result.status === 'refused') return { status: 'failed', outcomeCode: 'MODEL_REFUSED', modelCallIds, ...target };
  if (result.status === 'failed') return { status: 'failed', outcomeCode: result.code, modelCallIds, ...target };
  const checked = outputSchema.safeParse(result.parsed);
  if (!checked.success) return { status: 'failed', outcomeCode: 'OUTPUT_INVALID', modelCallIds, ...target };
  return {
    status: 'completed',
    output: checked.data,
    modelCallIds,
    ...target,
    estimatedCost: result.estimatedCost,
    currency: result.currency,
  };
}
