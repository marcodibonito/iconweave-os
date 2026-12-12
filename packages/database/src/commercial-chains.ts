import {
  AGENT_REPORT_MESSAGE_COUNT,
  AGENT_REPORT_QUEUED_EXPIRY_SECONDS,
  AGENT_REPORT_TASKS,
  checkOfferDraftUse,
  COMMERCIAL_CHAIN_CANCELLED_OUTCOME,
  COMMERCIAL_CHAIN_PROPOSAL_STEP,
  COMMERCIAL_CHAIN_REPORT_STEPS,
  type CommercialChainBlocker,
  type CommercialChainErrorCode,
  type CommercialChainEventKind,
  commercialChainNextStep,
  commercialChainPlan,
  type CommercialChainQualificationSkip,
  type CommercialChainReportStep,
  type CommercialChainStatus,
  type CommercialChainStep,
  type CommercialChainStopCode,
  type CommercialChainWarning,
  isCommercialChainReportStep,
  isCommercialChainStep,
  LEAD_QUALIFICATION_TASK,
  leadQualificationOutputSchema,
  OPEN_OPPORTUNITY_STAGES,
  parseLeadQualificationChecks,
  proposalCreateSchema,
} from '@iconweave/contracts';
import {
  agentBudgetAllows,
  type BudgetLimits,
  chainRemaining,
  chainStepFits,
  decideModelCall,
  findModelTask,
  formatEurAmount,
  maxCallCostEur,
  parseChainCap,
  parseEurAmount,
} from '@iconweave/core';
import { and, asc, count, desc, eq, gte, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { readAgentBudgetCheck } from './agent-budget.js';
import { AgentReportError, type AgentReportRow, type AgentReportSend, requestAgentReportIn } from './agent-reports.js';
import {
  agentReports,
  auditEvents,
  commercialChainEvents,
  commercialChains,
  modelCalls,
  opportunities,
  organizationControls,
  proposals,
  serviceCatalogItems,
} from './generated/schema.js';
import type { Database } from './index.js';
import { safeErrorLabel } from './database-failure.js';
import { latestInternalCost } from './internal-cost.js';
import { readModelCallFacts } from './model-calls.js';
import { budgetLimitsFromRow, latestModelBudget, readModelBudgetUsage } from './model-budget.js';
import { readOfferReviewMarginStateIn } from './offer-review-facts.js';
import { ProposalVersionError, writeProposalVersionIn } from './proposal-versions.js';

// Catena commerciale (migrazione 0069, puntata 82): avvio a mano del proprietario con il tetto scritto da lui, passi in
// fila sulla strada dei rapporti, versione in bozza scritta dal codice con la stessa funzione dell'API, arresto col
// motivo al primo problema e MAI un nuovo tentativo. Il database fa rispettare ordine, un rapporto per passo, tetto
// all'accodamento e a ogni chiamata, arresto per un passo negato, non riuscito o interrotto, righe finite immutabili.
// La catena non scrive email, consensi né righe del registro delle azioni e non cambia lo stato della trattativa.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type CommercialChainRow = typeof commercialChains.$inferSelect;
export type CommercialChainEventRow = typeof commercialChainEvents.$inferSelect;

/** Errore della catena: codice dei contratti (o `NOT_FOUND`), messaggio in parole, dettagli per l'API. */
export class CommercialChainError extends Error {
  constructor(
    readonly code: CommercialChainErrorCode | 'NOT_FOUND',
    message: string,
    readonly details: {
      chainId?: string;
      blockers?: CommercialChainBlocker[];
      maxCostEur?: string | null;
      field?: string;
    } = {},
  ) {
    super(message);
    this.name = 'CommercialChainError';
  }
}

/** Lock consultivo per azienda e trattativa: avvii concorrenti in fila (l'indice unico lo impone comunque). */
export const commercialChainLockKey = (organizationId: string, opportunityId: string): string =>
  `iconweave:commercial-chain:${organizationId}:${opportunityId}`;

const isOpenStage = (stage: string): boolean => (OPEN_OPPORTUNITY_STAGES as readonly string[]).includes(stage);

// ---------------------------------------------------------------------------------------------------------------
// Costo massimo di un passo
// ---------------------------------------------------------------------------------------------------------------

export interface ChainStepCandidate {
  role: 'primary' | 'fallback';
  entryId: string;
  route: string;
  modelId: string;
  region: string;
  forced: boolean;
  /** Costo massimo di una chiamata alla voce (decimillesimi), null se non si calcola. */
  maxCostEur: bigint | null;
}

export interface ChainStepCost {
  step: CommercialChainStep;
  agentKey: string | null;
  /** Null per la versione (la fa il codice). */
  allowed: boolean | null;
  /** Codice della decisione del modello o del costo (`MODEL_*`, `BUDGET_NOT_SET`, `BUDGET_COST_UNBOUNDED`…). */
  denyCode: string | null;
  candidates: ChainStepCandidate[];
  /**
   * Costo massimo del passo: la somma dei costi massimi delle voci che la porta dei modelli proverebbe (principale e, se
   * questa non risponde, riserva), così anche il caso peggiore sta nel residuo. 0 per la versione; null se non si calcola.
   */
  maxCostEur: bigint | null;
}

/**
 * Costo massimo del passo `step` adesso, con la stessa decisione della porta dei modelli (assegnazione, regione,
 * forzature) e lo stesso costo massimo della prenotazione (`maxCallCostEur` sul tetto d'ingresso e d'uscita del compito).
 * L'arresto di emergenza non si considera qui (lo guarda chi chiama).
 */
export async function readChainStepCostIn(
  tx: Executor,
  input: { organizationId: string; step: CommercialChainStep; now: Date; limits: BudgetLimits | null },
): Promise<ChainStepCost> {
  const { step } = input;
  if (!isCommercialChainReportStep(step)) {
    return { step, agentKey: null, allowed: null, denyCode: null, candidates: [], maxCostEur: 0n };
  }
  const task = findModelTask(step);
  if (!task) return { step, agentKey: null, allowed: false, denyCode: 'TASK_UNKNOWN', candidates: [], maxCostEur: null };
  const facts = await readModelCallFacts(tx, { organizationId: input.organizationId, agentKey: task.agentKey, now: input.now });
  const decision = decideModelCall({
    emergencyStopActive: false,
    agentKey: task.agentKey,
    agent: facts.agent,
    taskKey: step,
    assignment: facts.assignment,
    entries: facts.entries,
    overrides: facts.overrides,
    now: input.now,
  });
  if (!decision.allowed) return { step, agentKey: task.agentKey, allowed: false, denyCode: decision.code, candidates: [], maxCostEur: null };
  const spec = AGENT_REPORT_TASKS[step];
  const candidates: Array<ChainStepCandidate & { costCode: string | null }> = decision.candidates.map((candidate) => {
    const entry = facts.entries.find((e) => e.id === candidate.entryId);
    const cost =
      entry && input.limits
        ? maxCallCostEur(
            { route: entry.route, inputPricePerMTok: entry.inputPricePerMTok, outputPricePerMTok: entry.outputPricePerMTok, priceCurrency: entry.priceCurrency },
            { inputBytes: spec.maxInputBytes, messageCount: AGENT_REPORT_MESSAGE_COUNT, maxOutputTokens: spec.maxOutputTokens },
            input.limits.usdEurRate,
          )
        : null;
    return {
      role: candidate.role,
      entryId: candidate.entryId,
      route: candidate.route,
      modelId: candidate.modelId,
      region: candidate.region,
      forced: candidate.forcedBy !== null,
      maxCostEur: cost && cost.ok ? cost.reservationEur : null,
      costCode: cost && !cost.ok ? cost.code : null,
    };
  });
  if (!input.limits) return { step, agentKey: task.agentKey, allowed: false, denyCode: 'BUDGET_NOT_SET', candidates: strip(candidates), maxCostEur: null };
  const unknown = candidates.find((c) => c.maxCostEur === null);
  if (unknown) {
    return { step, agentKey: task.agentKey, allowed: false, denyCode: unknown.costCode ?? 'BUDGET_COST_UNBOUNDED', candidates: strip(candidates), maxCostEur: null };
  }
  const total = candidates.reduce((sum, c) => sum + (c.maxCostEur as bigint), 0n);
  return { step, agentKey: task.agentKey, allowed: true, denyCode: null, candidates: strip(candidates), maxCostEur: total };
}

const strip = (candidates: ChainStepCandidate[]): ChainStepCandidate[] =>
  candidates.map(({ role, entryId, route, modelId, region, forced, maxCostEur }) => ({ role, entryId, route, modelId, region, forced, maxCostEur }));

// ---------------------------------------------------------------------------------------------------------------
// Anteprima (e controllo dell'avvio)
// ---------------------------------------------------------------------------------------------------------------

export interface CommercialChainPlanRead {
  opportunity: { id: string; stage: string; currency: string; leadId: string | null };
  plannedSteps: CommercialChainStep[];
  qualificationSkipped: CommercialChainQualificationSkip | null;
  steps: ChainStepCost[];
  /** Costo massimo in tutto (decimillesimi), null se un passo non si calcola. */
  maxCostEur: bigint | null;
  budget: { configured: boolean; monthRemainingEur: bigint | null; dayRemainingEur: bigint | null };
  emergencyStopActive: boolean;
  runningChainId: string | null;
  blockers: CommercialChainBlocker[];
  warnings: CommercialChainWarning[];
  /** Agenti il cui tetto mensile (puntata 86) non regge il costo massimo dei loro passi, in ordine dei passi. */
  agentsOverBudget: string[];
}

/** Il lead ha già una qualificazione completata con i controlli superati? (la stessa lettura della bozza d'offerta) */
async function hasValidQualification(tx: Executor, organizationId: string, leadId: string): Promise<boolean> {
  const rows = await tx
    .select({ output: agentReports.output, outputChecks: agentReports.outputChecks })
    .from(agentReports)
    .where(
      and(
        eq(agentReports.organizationId, organizationId),
        eq(agentReports.taskKey, LEAD_QUALIFICATION_TASK),
        eq(agentReports.leadId, leadId),
        eq(agentReports.status, 'completed'),
        isNotNull(agentReports.finishedAt),
      ),
    )
    .orderBy(desc(agentReports.finishedAt), desc(agentReports.id))
    .limit(20);
  return rows.some((row) => leadQualificationOutputSchema.safeParse(row.output).success && parseLeadQualificationChecks(row.outputChecks)?.passed === true);
}

async function emergencyStopActive(tx: Executor, organizationId: string): Promise<boolean> {
  const [control] = await tx
    .select({ active: organizationControls.emergencyStopActive })
    .from(organizationControls)
    .where(eq(organizationControls.organizationId, organizationId))
    .limit(1);
  return control?.active ?? false;
}

/**
 * Anteprima della catena per una trattativa: passi, costo massimo per passo e in tutto, ostacoli e avvisi. Nessuna
 * scrittura. Trattativa inesistente (o di un'altra azienda) ⇒ null.
 */
export async function readCommercialChainPlanIn(
  tx: Executor,
  input: { organizationId: string; opportunityId: string; now: Date },
): Promise<CommercialChainPlanRead | null> {
  const { organizationId, opportunityId, now } = input;
  const [opportunity] = await tx
    .select({ id: opportunities.id, stage: opportunities.stage, currency: opportunities.currency, leadId: opportunities.leadId })
    .from(opportunities)
    .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, opportunityId)))
    .limit(1);
  if (!opportunity) return null;
  let qualificationSkipped: CommercialChainQualificationSkip | null = null;
  if (opportunity.leadId === null) qualificationSkipped = 'NO_LEAD';
  else if (await hasValidQualification(tx, organizationId, opportunity.leadId)) qualificationSkipped = 'ALREADY_QUALIFIED';
  const plannedSteps = commercialChainPlan(qualificationSkipped === null);

  const [budgetRow, usage, stop, internalCost, [running]] = await Promise.all([
    latestModelBudget(tx, organizationId),
    readModelBudgetUsage(tx, { organizationId, now }),
    emergencyStopActive(tx, organizationId),
    latestInternalCost(tx, organizationId),
    tx
      .select({ id: commercialChains.id })
      .from(commercialChains)
      .where(and(eq(commercialChains.organizationId, organizationId), eq(commercialChains.opportunityId, opportunityId), eq(commercialChains.status, 'running')))
      .limit(1),
  ]);
  const limits = budgetRow ? budgetLimitsFromRow(budgetRow) : null;
  const steps: ChainStepCost[] = [];
  for (const step of plannedSteps) steps.push(await readChainStepCostIn(tx, { organizationId, step, now, limits }));
  const maxCostEur = steps.every((s) => s.maxCostEur !== null) ? steps.reduce((sum, s) => sum + (s.maxCostEur as bigint), 0n) : null;

  const catalog = await tx
    .select({ kind: serviceCatalogItems.kind, vatRate: serviceCatalogItems.vatRate })
    .from(serviceCatalogItems)
    .where(
      and(
        eq(serviceCatalogItems.organizationId, organizationId),
        eq(serviceCatalogItems.currency, opportunity.currency),
        eq(serviceCatalogItems.active, true),
      ),
    );
  // Rapporti dei passi già in coda o in corso per questa trattativa (o per il suo lead): la catena non partirebbe (come
  // la verifica preliminare: quelli rimasti a metà oltre il lease o la coda non contano, la richiesta li chiude).
  const queuedLimit = new Date(now.getTime() - AGENT_REPORT_QUEUED_EXPIRY_SECONDS * 1000).toISOString();
  const subject = or(
    and(eq(agentReports.opportunityId, opportunityId), inArray(agentReports.taskKey, [...COMMERCIAL_CHAIN_REPORT_STEPS])),
    opportunity.leadId === null || qualificationSkipped !== null
      ? undefined
      : and(eq(agentReports.leadId, opportunity.leadId), eq(agentReports.taskKey, LEAD_QUALIFICATION_TASK)),
  );
  const [pending] = await tx
    .select({ n: count() })
    .from(agentReports)
    .where(
      and(
        eq(agentReports.organizationId, organizationId),
        subject,
        or(
          and(eq(agentReports.status, 'running'), gte(agentReports.leaseUntil, now.toISOString())),
          and(eq(agentReports.status, 'queued'), gte(agentReports.requestedAt, queuedLimit)),
        ),
      ),
    );

  const blockers: CommercialChainBlocker[] = [];
  if (!isOpenStage(opportunity.stage)) blockers.push('OPPORTUNITY_CLOSED');
  if (running) blockers.push('CHAIN_RUNNING');
  if (stop) blockers.push('EMERGENCY_STOP');
  if (!limits) blockers.push('BUDGET_NOT_SET');
  const reportSteps = steps.filter((s) => s.allowed !== null);
  if (reportSteps.some((s) => s.allowed === false && !s.denyCode?.startsWith('BUDGET_'))) blockers.push('STEP_MODEL_DENIED');
  if (limits && reportSteps.some((s) => s.allowed === false && s.denyCode?.startsWith('BUDGET_'))) blockers.push('STEP_COST_UNKNOWN');
  if (!internalCost) blockers.push('INTERNAL_COST_NOT_SET');
  if (catalog.length === 0) blockers.push('CATALOG_EMPTY');
  if ((pending?.n ?? 0) > 0) blockers.push('REPORT_PENDING');
  // Tetto mensile per agente (puntata 86): la somma dei costi massimi dei passi di ciascun agente deve stare nel suo
  // residuo (tetto zero ⇒ l'agente è fermo). Agenti senza versione o senza tetto proprio: vale solo il generale.
  const agentsOverBudget: string[] = [];
  if (limits) {
    const byAgent = new Map<string, bigint>();
    for (const s of reportSteps) {
      if (s.agentKey !== null) byAgent.set(s.agentKey, (byAgent.get(s.agentKey) ?? 0n) + (s.maxCostEur ?? 0n));
    }
    for (const [agentKey, stepsCost] of byAgent) {
      const check = await readAgentBudgetCheck(tx, { organizationId, agentKey, now });
      if (check && !agentBudgetAllows(check, stepsCost)) agentsOverBudget.push(agentKey);
    }
    if (agentsOverBudget.length > 0) blockers.push('BUDGET_AGENT_MONTH_EXCEEDED');
  }

  const warnings: CommercialChainWarning[] = [];
  if (catalog.some((item) => item.kind === null || item.vatRate === null)) warnings.push('CATALOG_ITEMS_INCOMPLETE');
  const monthRemaining = limits ? limits.monthlyEur - usage.month.committed : null;
  const dayRemaining = limits ? limits.dailyEur - usage.day.committed : null;
  if (maxCostEur !== null && monthRemaining !== null && maxCostEur > monthRemaining) warnings.push('TOTAL_OVER_MONTH_REMAINING');
  if (maxCostEur !== null && dayRemaining !== null && maxCostEur > dayRemaining) warnings.push('TOTAL_OVER_DAY_REMAINING');

  return {
    opportunity,
    plannedSteps,
    qualificationSkipped,
    steps,
    maxCostEur,
    budget: { configured: limits !== null, monthRemainingEur: monthRemaining, dayRemainingEur: dayRemaining },
    emergencyStopActive: stop,
    runningChainId: running?.id ?? null,
    blockers,
    warnings,
    agentsOverBudget,
  };
}

/** L'anteprima in una transazione propria di sola lettura. */
export function loadCommercialChainPlan(
  db: Database,
  input: { organizationId: string; opportunityId: string; now: Date },
): Promise<CommercialChainPlanRead | null> {
  return db.transaction((tx) => readCommercialChainPlanIn(tx, input), { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

// ---------------------------------------------------------------------------------------------------------------
// Costi della catena
// ---------------------------------------------------------------------------------------------------------------

/** Addebitato più prenotato delle chiamate dei rapporti della catena (lo stesso conto del database). */
export async function readChainCommitted(tx: Executor, organizationId: string, chainId: string): Promise<bigint> {
  const [row] = await tx.execute<{ committed: string }>(
    sql`select commercial_chain_committed(${organizationId}::uuid, ${chainId}::uuid)::text as committed`,
  );
  return parseEurAmount(row?.committed ?? '0');
}

/**
 * Tetto e impegnato della catena del rapporto indicato, oppure null se il rapporto non è un passo di una catena (per
 * la prenotazione della porta dei modelli, sotto il suo lock).
 */
export async function readChainReportBudget(
  tx: Executor,
  organizationId: string,
  agentReportId: string,
): Promise<{ capEur: bigint; committedEur: bigint } | null> {
  const [row] = await tx
    .select({ chainId: commercialChains.id, capEur: commercialChains.capEur })
    .from(agentReports)
    .innerJoin(
      commercialChains,
      and(eq(commercialChains.organizationId, agentReports.organizationId), eq(commercialChains.id, agentReports.commercialChainId)),
    )
    .where(and(eq(agentReports.organizationId, organizationId), eq(agentReports.id, agentReportId)))
    .limit(1);
  if (!row) return null;
  return { capEur: parseEurAmount(row.capEur), committedEur: await readChainCommitted(tx, organizationId, row.chainId) };
}

// ---------------------------------------------------------------------------------------------------------------
// Scritture
// ---------------------------------------------------------------------------------------------------------------

async function insertEvent(
  tx: Executor,
  values: {
    organizationId: string;
    chainId: string;
    kind: CommercialChainEventKind;
    at: string;
    step?: CommercialChainStep | null;
    reportId?: string | null;
    proposalId?: string | null;
    code?: string | null;
    maxCostEur?: string | null;
    committedEur?: string | null;
    actorUserId?: string | null;
  },
): Promise<void> {
  await tx.insert(commercialChainEvents).values({
    organizationId: values.organizationId,
    chainId: values.chainId,
    kind: values.kind,
    at: values.at,
    step: values.step ?? null,
    reportId: values.reportId ?? null,
    proposalId: values.proposalId ?? null,
    code: values.code ?? null,
    maxCostEur: values.maxCostEur ?? null,
    committedEur: values.committedEur ?? null,
    actorUserId: values.actorUserId ?? null,
  });
}

/** Ferma la catena (se è ancora in corso) col motivo; l'esito resta negli esiti. */
async function stopChainIn(
  tx: Executor,
  chain: CommercialChainRow,
  input: { code: CommercialChainStopCode; detail?: string | null; step: CommercialChainStep; now: Date; reportId?: string | null },
): Promise<CommercialChainRow | null> {
  const at = input.now.toISOString();
  const detail = input.detail && /^[A-Z][A-Z0-9_]{0,59}$/.test(input.detail) ? input.detail : null;
  const [row] = await tx
    .update(commercialChains)
    .set({ status: 'stopped', stopCode: input.code, stopDetail: detail, finishedAt: at, updatedAt: at })
    .where(and(eq(commercialChains.organizationId, chain.organizationId), eq(commercialChains.id, chain.id), eq(commercialChains.status, 'running')))
    .returning();
  if (!row) return null;
  await insertEvent(tx, {
    organizationId: chain.organizationId,
    chainId: chain.id,
    kind: 'stopped',
    at,
    step: input.step,
    reportId: input.reportId ?? null,
    code: input.code,
  });
  return row;
}

/** Codice d'arresto di una richiesta di rapporto non riuscita per un passo. */
function stopOfRequestError(error: AgentReportError): { code: CommercialChainStopCode; detail: string } {
  if (error.code === 'AGENT_REPORT_SUBJECT_CLOSED') return { code: 'OPPORTUNITY_CLOSED', detail: error.code };
  if (error.code === 'AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE') return { code: 'MARGIN_NOT_AVAILABLE', detail: error.code };
  return { code: 'STEP_NOT_STARTABLE', detail: error.code };
}

type StepQueueOutcome =
  | { queued: true; reportId: string }
  | { queued: false; code: CommercialChainStopCode; detail: string | null };

/**
 * Accoda il passo `step` (un rapporto) della catena: prima il suo costo massimo contro il residuo del tetto (sotto il
 * lock della porta dei modelli; lo ricontrolla il trigger dell'esito `step_queued`), poi il rapporto sulla strada di
 * sempre in un savepoint. Non lo accoda ⇒ l'esito dice il motivo (chi chiama ferma la catena o rifiuta l'avvio).
 */
async function queueStepIn(
  tx: Transaction,
  send: AgentReportSend,
  chain: CommercialChainRow,
  step: CommercialChainReportStep,
  now: Date,
): Promise<StepQueueOutcome> {
  const { organizationId } = chain;
  const budgetRow = await latestModelBudget(tx, organizationId);
  const limits = budgetRow ? budgetLimitsFromRow(budgetRow) : null;
  const cost = await readChainStepCostIn(tx, { organizationId, step, now, limits });
  if (!cost.allowed || cost.maxCostEur === null) return { queued: false, code: 'STEP_NOT_STARTABLE', detail: cost.denyCode };
  // Primo controllo senza lock; quello che conta lo rifà il trigger dell'esito `step_queued` sotto il lock della porta
  // dei modelli (dopo il lock del rapporto: lo stesso ordine delle altre strade).
  const committed = await readChainCommitted(tx, organizationId, chain.id);
  if (!chainStepFits({ capEur: parseEurAmount(chain.capEur), committedEur: committed, stepMaxEur: cost.maxCostEur })) {
    return { queued: false, code: 'CHAIN_BUDGET_REACHED', detail: null };
  }
  let opportunityLead: string | null = null;
  if (step === LEAD_QUALIFICATION_TASK) {
    const [row] = await tx
      .select({ leadId: opportunities.leadId })
      .from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, chain.opportunityId)))
      .limit(1);
    opportunityLead = row?.leadId ?? null;
    if (opportunityLead === null) return { queued: false, code: 'STEP_NOT_STARTABLE', detail: 'NO_LEAD' };
  }
  const maxCostEur = cost.maxCostEur;
  try {
    const report = await tx.transaction(async (sp) => {
      const row = await requestAgentReportIn(sp, send, {
        organizationId,
        taskKey: step,
        now,
        origin: 'manual',
        userId: chain.startedBy,
        ...(step === LEAD_QUALIFICATION_TASK ? { leadId: opportunityLead } : { opportunityId: chain.opportunityId }),
        commercialChainId: chain.id,
      });
      await insertEvent(sp, {
        organizationId,
        chainId: chain.id,
        kind: 'step_queued',
        at: now.toISOString(),
        step,
        reportId: row.id,
        maxCostEur: formatEurAmount(maxCostEur),
        // Il trigger lo riscrive con l'impegnato letto sotto il lock.
        committedEur: formatEurAmount(committed),
      });
      return row;
    });
    return { queued: true, reportId: report.id };
  } catch (error) {
    if (error instanceof AgentReportError) return { queued: false, ...stopOfRequestError(error) };
    if (isChainCapViolation(error)) return { queued: false, code: 'CHAIN_BUDGET_REACHED', detail: null };
    throw error;
  }
}

/**
 * SQLSTATE del rifiuto del tetto della catena, lo stesso nei trigger `commercial_chain_events_guard` (accodamento) e
 * `model_calls_chain_cap_guard` (chiamata). Classe `IW` («Iconweave»): fuori dalle classi dello standard e da quelle che
 * API e worker trattano (08 connessione, 23 vincoli, 53 risorse, 57 intervento dell'operatore). Una prova lo confronta
 * con la migrazione.
 */
export const COMMERCIAL_CHAIN_CAP_SQLSTATE = 'IWC01' as const;

/** Il rifiuto è quello del tetto della catena: riconosciuto SOLO dal codice, mai dal testo del messaggio. */
export function isChainCapViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && typeof current === 'object' && current !== null; depth += 1) {
    if ((current as { code?: unknown }).code === COMMERCIAL_CHAIN_CAP_SQLSTATE) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Avvia la catena: anteprima ricalcolata sotto il lock della trattativa, ostacoli, costo confermato, tetto; poi riga,
 * esito `started`, audit del proprietario e primo passo accodato, tutto nella stessa transazione.
 */
export async function startCommercialChain(
  db: Database,
  send: AgentReportSend,
  input: {
    organizationId: string;
    opportunityId: string;
    userId: string;
    capEur: string;
    expectedMaxCostEur: string;
    acceptCapBelowMax: boolean;
    now: Date;
  },
): Promise<CommercialChainRow> {
  const { organizationId, opportunityId, now } = input;
  const cap = parseChainCap(input.capEur);
  if (cap === null) throw new CommercialChainError('COMMERCIAL_CHAIN_BLOCKED', 'Tetto non valido.', { field: 'capEur' });
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${commercialChainLockKey(organizationId, opportunityId)}))`);
    // La trattativa resta bloccata in condivisione: non si chiude sotto l'avvio.
    const [locked] = await tx
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, opportunityId)))
      .for('share')
      .limit(1);
    if (!locked) throw new CommercialChainError('NOT_FOUND', 'Trattativa non trovata.');
    const plan = await readCommercialChainPlanIn(tx, { organizationId, opportunityId, now });
    if (!plan) throw new CommercialChainError('NOT_FOUND', 'Trattativa non trovata.');
    if (plan.runningChainId !== null) {
      throw new CommercialChainError('COMMERCIAL_CHAIN_RUNNING', 'C’è già una catena in corso per questa trattativa.', { chainId: plan.runningChainId });
    }
    if (plan.blockers.length > 0) {
      throw new CommercialChainError('COMMERCIAL_CHAIN_BLOCKED', 'La catena non può partire adesso.', { blockers: plan.blockers });
    }
    const maxCost = plan.maxCostEur as bigint;
    const maxText = formatEurAmount(maxCost);
    if (parseEurAmount(input.expectedMaxCostEur) !== maxCost) {
      throw new CommercialChainError('COMMERCIAL_CHAIN_COST_CHANGED', `Il costo massimo è cambiato: ora è ${maxText} €. Rileggi l’anteprima.`, {
        maxCostEur: maxText,
      });
    }
    if (cap < maxCost && !input.acceptCapBelowMax) {
      throw new CommercialChainError(
        'COMMERCIAL_CHAIN_CAP_BELOW_MAX',
        `Il tetto è sotto il costo massimo (${maxText} €): la catena potrebbe fermarsi prima della fine. Conferma esplicitamente o alza il tetto.`,
        { field: 'capEur', maxCostEur: maxText },
      );
    }
    const at = now.toISOString();
    const [chain] = await tx
      .insert(commercialChains)
      .values({
        organizationId,
        opportunityId,
        startedBy: input.userId,
        startedAt: at,
        capEur: formatEurAmount(cap),
        maxCostEur: maxText,
        plannedSteps: plan.plannedSteps,
        status: 'running',
        currentStep: plan.plannedSteps[0] as CommercialChainStep,
        updatedAt: at,
      })
      .returning();
    if (!chain) throw new Error('Catena non scritta');
    await insertEvent(tx, { organizationId, chainId: chain.id, kind: 'started', at, actorUserId: input.userId, maxCostEur: maxText });
    await tx.insert(auditEvents).values({
      organizationId,
      kind: 'commercial_chain_started',
      actorKind: 'owner',
      actorUserId: input.userId,
      details: { chainId: chain.id, opportunityId, capEur: chain.capEur, maxCostEur: maxText, plannedSteps: plan.plannedSteps },
    });
    const first = plan.plannedSteps[0] as CommercialChainReportStep;
    const queued = await queueStepIn(tx, send, chain, first, now);
    if (!queued.queued) {
      // L'anteprima diceva che poteva partire: qualcosa è cambiato in mezzo (un rapporto in corsa, il tetto). Nulla nasce.
      throw new CommercialChainError('COMMERCIAL_CHAIN_BLOCKED', 'Il primo passo non può partire adesso: rileggi l’anteprima.', {
        blockers: queued.code === 'CHAIN_BUDGET_REACHED' ? ['STEP_COST_UNKNOWN'] : queued.detail === 'AGENT_REPORT_PENDING' ? ['REPORT_PENDING'] : ['STEP_MODEL_DENIED'],
      });
    }
    return chain;
  });
}

/**
 * Passo completato (nella transazione che completa il rapporto, `onCompleted` della corsa): se la catena è ancora in
 * corso a quel passo, controlli, arresto di emergenza, trattativa aperta; dopo la bozza del CMO la versione in bozza;
 * poi il passo successivo accodato, oppure `ready_for_consent` dopo la valutazione del CEO. Ogni problema ferma la
 * catena col motivo; nessun nuovo tentativo. Una catena annullata (o già ferma) non va avanti: il passo partito finisce.
 */
export async function advanceCommercialChainIn(
  tx: Transaction,
  send: AgentReportSend,
  input: { report: AgentReportRow; now: Date },
): Promise<CommercialChainRow | null> {
  const { report, now } = input;
  if (report.commercialChainId === null || report.status !== 'completed') return null;
  const { organizationId } = report;
  const [chain] = await tx
    .select()
    .from(commercialChains)
    .where(and(eq(commercialChains.organizationId, organizationId), eq(commercialChains.id, report.commercialChainId)))
    .for('update')
    .limit(1);
  if (!chain || chain.status !== 'running' || chain.currentStep !== report.taskKey) return chain ?? null;
  const step = chain.currentStep as CommercialChainStep;
  const plan = chain.plannedSteps.filter(isCommercialChainStep);
  const stop = (code: CommercialChainStopCode, detail: string | null = null, at: CommercialChainStep = step) =>
    stopChainIn(tx, chain, { code, detail, step: at, now, reportId: at === step ? report.id : null });

  const checks = report.outputChecks as { passed?: unknown } | null;
  if (checks?.passed !== true) return stop('CHECKS_FAILED');
  if (await emergencyStopActive(tx, organizationId)) return stop('EMERGENCY_STOP');
  const [opportunity] = await tx
    .select()
    .from(opportunities)
    .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, chain.opportunityId)))
    .for('update')
    .limit(1);
  if (!opportunity || !isOpenStage(opportunity.stage)) return stop('OPPORTUNITY_CLOSED');

  if (report.taskKey === 'ceo.offer_assessment') {
    const at = now.toISOString();
    const [ready] = await tx
      .update(commercialChains)
      .set({ status: 'ready_for_consent' satisfies CommercialChainStatus, finishedAt: at, updatedAt: at })
      .where(and(eq(commercialChains.organizationId, organizationId), eq(commercialChains.id, chain.id), eq(commercialChains.status, 'running')))
      .returning();
    await insertEvent(tx, { organizationId, chainId: chain.id, kind: 'ready_for_consent', at, step, reportId: report.id, proposalId: chain.proposalId });
    return ready ?? null;
  }

  let current: CommercialChainRow = chain;
  let next = commercialChainNextStep(plan, step);
  if (next === COMMERCIAL_CHAIN_PROPOSAL_STEP) {
    // Versione in bozza dalla bozza del CMO: la stessa regola di «Crea la versione dalla bozza» e la stessa scrittura
    // di `POST /opportunities/{id}/proposals`. Gli importi, l'IVA e lo sconto (0) li prende il codice dal listino.
    const at = now.toISOString();
    const [moved] = await tx
      .update(commercialChains)
      .set({ currentStep: COMMERCIAL_CHAIN_PROPOSAL_STEP, updatedAt: at })
      .where(and(eq(commercialChains.organizationId, organizationId), eq(commercialChains.id, chain.id)))
      .returning();
    current = moved as CommercialChainRow;
    const catalog = await tx
      .select({
        id: serviceCatalogItems.id,
        code: serviceCatalogItems.code,
        currency: serviceCatalogItems.currency,
        active: serviceCatalogItems.active,
        vatRate: serviceCatalogItems.vatRate,
      })
      .from(serviceCatalogItems)
      .where(and(eq(serviceCatalogItems.organizationId, organizationId), eq(serviceCatalogItems.currency, opportunity.currency)))
      .orderBy(asc(serviceCatalogItems.code));
    const use = checkOfferDraftUse(
      { taskKey: report.taskKey, opportunityId: report.opportunityId, status: report.status, output: report.output as object | null, checks: report.outputChecks },
      chain.opportunityId,
      catalog,
      opportunity.currency,
    );
    if (!use.usable) {
      return stopChainIn(tx, current, { code: 'DRAFT_NOT_USABLE', detail: use.code, step: COMMERCIAL_CHAIN_PROPOSAL_STEP, now });
    }
    const parsed = proposalCreateSchema.safeParse({
      subject: use.subject,
      body: use.body,
      items: use.rows.map((row) => ({ catalogItemId: row.catalogItemId, quantity: row.quantity })),
    });
    if (!parsed.success) {
      return stopChainIn(tx, current, { code: 'PROPOSAL_INVALID', detail: 'DATA_INVALID', step: COMMERCIAL_CHAIN_PROPOSAL_STEP, now });
    }
    let proposalId: string;
    try {
      const written = await tx.transaction((sp) =>
        writeProposalVersionIn(sp, { opportunity, proposal: parsed.data, now: at, promoteStage: false }),
      );
      proposalId = written.row.id;
    } catch (error) {
      if (error instanceof ProposalVersionError) {
        return stopChainIn(tx, current, { code: 'PROPOSAL_INVALID', detail: error.code, step: COMMERCIAL_CHAIN_PROPOSAL_STEP, now });
      }
      throw error;
    }
    const [withProposal] = await tx
      .update(commercialChains)
      .set({ proposalId, updatedAt: at })
      .where(and(eq(commercialChains.organizationId, organizationId), eq(commercialChains.id, chain.id)))
      .returning();
    current = withProposal as CommercialChainRow;
    await insertEvent(tx, { organizationId, chainId: chain.id, kind: 'proposal_created', at, step: COMMERCIAL_CHAIN_PROPOSAL_STEP, proposalId });
    // Il margine deve potersi calcolare appena ci sarà la stima: costo interno dichiarato, voci con tipo e lavoro.
    const { state } = await readOfferReviewMarginStateIn(tx, { organizationId, opportunityId: chain.opportunityId, now });
    const blocking = state.reasons.filter((reason) => reason !== 'ESTIMATE_MISSING' && reason !== 'ESTIMATE_HAS_ERRORS');
    if (blocking.length > 0) {
      return stopChainIn(tx, current, { code: 'MARGIN_NOT_AVAILABLE', detail: blocking[0] ?? null, step: COMMERCIAL_CHAIN_PROPOSAL_STEP, now });
    }
    next = commercialChainNextStep(plan, COMMERCIAL_CHAIN_PROPOSAL_STEP);
  }
  if (next === null || !isCommercialChainReportStep(next)) return current;
  const at = now.toISOString();
  const [moved] = await tx
    .update(commercialChains)
    .set({ currentStep: next, updatedAt: at })
    .where(and(eq(commercialChains.organizationId, organizationId), eq(commercialChains.id, chain.id)))
    .returning();
  current = moved as CommercialChainRow;
  const queued = await queueStepIn(tx, send, current, next, now);
  if (!queued.queued) return stopChainIn(tx, current, { code: queued.code, detail: queued.detail, step: next, now });
  return current;
}

/**
 * Avanzamento isolato (nella transazione che completa il passo): `advanceCommercialChainIn` gira in un savepoint, come le
 * deleghe nella pianificazione del CEO. Se fallisce per un errore inatteso (del database o del codice), il savepoint si
 * annulla, `onError` riceve un'etichetta senza dati (`safeErrorLabel`: solo SQLSTATE, codice o nome dell'errore) e la
 * catena si ferma `ADVANCE_FAILED` in un secondo savepoint: il rapporto si completa comunque (il modello è già pagato).
 * Se non si riesce a scrivere nemmeno l'arresto, l'errore risale: si annulla anche il completamento, il rapporto resta
 * `running` e la rete del lease lo chiude `LEASE_EXPIRED`, che ferma la catena come interrotta (`STEP_INTERRUPTED`).
 * Mai un nuovo tentativo.
 */
export async function advanceCommercialChainSafelyIn(
  tx: Transaction,
  send: AgentReportSend,
  input: { report: AgentReportRow; now: Date; onError?: (label: string) => void },
): Promise<CommercialChainRow | null> {
  const { report, now } = input;
  try {
    return await tx.transaction((savepoint) => advanceCommercialChainIn(savepoint, send, { report, now }));
  } catch (error) {
    input.onError?.(safeErrorLabel(error));
  }
  return tx.transaction((savepoint) => stopAfterAdvanceErrorIn(savepoint, { report, now }));
}

/** Dopo un avanzamento annullato: la catena, se è ancora in corso al passo del rapporto, si ferma `ADVANCE_FAILED`. */
async function stopAfterAdvanceErrorIn(tx: Transaction, input: { report: AgentReportRow; now: Date }): Promise<CommercialChainRow | null> {
  const { report, now } = input;
  if (report.commercialChainId === null) return null;
  const [chain] = await tx
    .select()
    .from(commercialChains)
    .where(and(eq(commercialChains.organizationId, report.organizationId), eq(commercialChains.id, report.commercialChainId)))
    .for('update')
    .limit(1);
  if (!chain || chain.status !== 'running' || chain.currentStep !== report.taskKey) return chain ?? null;
  return stopChainIn(tx, chain, { code: 'ADVANCE_FAILED', step: chain.currentStep as CommercialChainStep, now, reportId: report.id });
}

/**
 * Annulla la catena in corso, con il motivo e l'audit del proprietario. Un passo già partito finisce (e il successivo non
 * parte); un passo accodato e non ancora preso si chiude `denied` con `CHAIN_CANCELLED`, senza chiamate.
 */
export async function cancelCommercialChain(
  db: Database,
  input: { organizationId: string; chainId: string; userId: string; reason: string; now: Date },
): Promise<CommercialChainRow> {
  const { organizationId, chainId, now } = input;
  return db.transaction(async (tx) => {
    // Prima i rapporti della catena ancora aperti, poi la catena: lo stesso ordine della chiusura di un passo (rapporto,
    // poi catena nel trigger o nel completamento), così annullamento e chiusura non si bloccano a vicenda.
    await tx
      .select({ id: agentReports.id })
      .from(agentReports)
      .where(and(eq(agentReports.organizationId, organizationId), eq(agentReports.commercialChainId, chainId), inArray(agentReports.status, ['queued', 'running'])))
      .orderBy(asc(agentReports.id))
      .for('update');
    const [chain] = await tx
      .select()
      .from(commercialChains)
      .where(and(eq(commercialChains.organizationId, organizationId), eq(commercialChains.id, chainId)))
      .for('update')
      .limit(1);
    if (!chain) throw new CommercialChainError('NOT_FOUND', 'Catena non trovata.');
    if (chain.status !== 'running') {
      throw new CommercialChainError('COMMERCIAL_CHAIN_NOT_RUNNING', 'La catena è già finita: non si annulla.', { chainId });
    }
    const at = now.toISOString();
    const reason = input.reason.trim();
    const [row] = await tx
      .update(commercialChains)
      .set({ status: 'cancelled', cancelReason: reason, cancelledBy: input.userId, finishedAt: at, updatedAt: at })
      .where(and(eq(commercialChains.organizationId, organizationId), eq(commercialChains.id, chainId), eq(commercialChains.status, 'running')))
      .returning();
    if (!row) throw new CommercialChainError('COMMERCIAL_CHAIN_NOT_RUNNING', 'La catena è già finita: non si annulla.', { chainId });
    await insertEvent(tx, { organizationId, chainId, kind: 'cancelled', at, step: chain.currentStep as CommercialChainStep, actorUserId: input.userId });
    await tx
      .update(agentReports)
      .set({ status: 'denied', outcomeCode: COMMERCIAL_CHAIN_CANCELLED_OUTCOME, finishedAt: at })
      .where(and(eq(agentReports.organizationId, organizationId), eq(agentReports.commercialChainId, chainId), eq(agentReports.status, 'queued')));
    await tx.insert(auditEvents).values({
      organizationId,
      kind: 'commercial_chain_cancelled',
      actorKind: 'owner',
      actorUserId: input.userId,
      reason,
      details: { chainId, opportunityId: chain.opportunityId, step: chain.currentStep },
    });
    return row;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Letture
// ---------------------------------------------------------------------------------------------------------------

export interface CommercialChainStepReport {
  id: string;
  taskKey: string;
  status: string;
  outcomeCode: string | null;
  outputChecks: unknown;
  requestedAt: string;
  finishedAt: string | null;
  chargedEur: bigint;
  reservedEur: bigint;
}

export interface CommercialChainRead {
  chain: CommercialChainRow;
  reports: CommercialChainStepReport[];
  events: CommercialChainEventRow[];
  proposalVersion: number | null;
  chargedEur: bigint;
  reservedEur: bigint;
}

async function readReportsOf(tx: Executor, organizationId: string, chainIds: string[]): Promise<Map<string, CommercialChainStepReport[]>> {
  const grouped = new Map<string, CommercialChainStepReport[]>();
  if (chainIds.length === 0) return grouped;
  const rows = await tx
    .select({
      chainId: agentReports.commercialChainId,
      id: agentReports.id,
      taskKey: agentReports.taskKey,
      status: agentReports.status,
      outcomeCode: agentReports.outcomeCode,
      outputChecks: agentReports.outputChecks,
      requestedAt: agentReports.requestedAt,
      finishedAt: agentReports.finishedAt,
      charged: sql<string>`coalesce(sum(case when ${modelCalls.status} <> 'started' then coalesce(${modelCalls.costEur}, 0) else 0 end), 0)::text`,
      reserved: sql<string>`coalesce(sum(case when ${modelCalls.status} = 'started' then coalesce(${modelCalls.reservedEur}, 0) else 0 end), 0)::text`,
    })
    .from(agentReports)
    .leftJoin(modelCalls, and(eq(modelCalls.organizationId, agentReports.organizationId), eq(modelCalls.agentReportId, agentReports.id)))
    .where(and(eq(agentReports.organizationId, organizationId), inArray(agentReports.commercialChainId, chainIds)))
    .groupBy(agentReports.id)
    .orderBy(asc(agentReports.requestedAt), asc(agentReports.id));
  for (const row of rows) {
    if (row.chainId === null) continue;
    const list = grouped.get(row.chainId) ?? [];
    list.push({
      id: row.id,
      taskKey: row.taskKey,
      status: row.status,
      outcomeCode: row.outcomeCode,
      outputChecks: row.outputChecks,
      requestedAt: new Date(row.requestedAt).toISOString(),
      finishedAt: row.finishedAt === null ? null : new Date(row.finishedAt).toISOString(),
      chargedEur: parseEurAmount(row.charged),
      reservedEur: parseEurAmount(row.reserved),
    });
    grouped.set(row.chainId, list);
  }
  return grouped;
}

async function proposalVersions(tx: Executor, organizationId: string, chains: CommercialChainRow[]): Promise<Map<string, number>> {
  const ids = chains.flatMap((chain) => (chain.proposalId === null ? [] : [chain.proposalId]));
  const map = new Map<string, number>();
  if (ids.length === 0) return map;
  const rows = await tx
    .select({ id: proposals.id, version: proposals.version })
    .from(proposals)
    .where(and(eq(proposals.organizationId, organizationId), inArray(proposals.id, ids)));
  for (const row of rows) map.set(row.id, row.version);
  return map;
}

function assemble(
  chain: CommercialChainRow,
  reports: CommercialChainStepReport[],
  events: CommercialChainEventRow[],
  versions: Map<string, number>,
): CommercialChainRead {
  const chargedEur = reports.reduce((sum, r) => sum + r.chargedEur, 0n);
  const reservedEur = reports.reduce((sum, r) => sum + r.reservedEur, 0n);
  return {
    chain,
    reports,
    events,
    proposalVersion: chain.proposalId === null ? null : (versions.get(chain.proposalId) ?? null),
    chargedEur,
    reservedEur,
  };
}

/** Una catena dell'azienda con passi, esiti e costi, oppure null. */
export async function readCommercialChain(db: Database, organizationId: string, chainId: string): Promise<CommercialChainRead | null> {
  return db.transaction(
    async (tx) => {
      const [chain] = await tx
        .select()
        .from(commercialChains)
        .where(and(eq(commercialChains.organizationId, organizationId), eq(commercialChains.id, chainId)))
        .limit(1);
      if (!chain) return null;
      const [reports, events, versions] = await Promise.all([
        readReportsOf(tx, organizationId, [chain.id]),
        tx
          .select()
          .from(commercialChainEvents)
          .where(and(eq(commercialChainEvents.organizationId, organizationId), eq(commercialChainEvents.chainId, chain.id)))
          .orderBy(asc(commercialChainEvents.seq)),
        proposalVersions(tx, organizationId, [chain]),
      ]);
      return assemble(chain, reports.get(chain.id) ?? [], events, versions);
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/** Elenco a pagine delle catene dell'azienda, dalla più recente (senza gli esiti). */
export async function listCommercialChains(
  db: Database,
  input: { organizationId: string; opportunityId?: string; status?: CommercialChainStatus; limit: number; offset: number },
): Promise<{ items: CommercialChainRead[]; total: number }> {
  return db.transaction(
    async (tx) => {
      const where = and(
        eq(commercialChains.organizationId, input.organizationId),
        input.opportunityId ? eq(commercialChains.opportunityId, input.opportunityId) : undefined,
        input.status ? eq(commercialChains.status, input.status) : undefined,
      );
      const [total] = await tx.select({ n: count() }).from(commercialChains).where(where);
      const chains = await tx
        .select()
        .from(commercialChains)
        .where(where)
        .orderBy(desc(commercialChains.startedAt), asc(commercialChains.id))
        .limit(input.limit)
        .offset(input.offset);
      const [reports, versions] = await Promise.all([
        readReportsOf(
          tx,
          input.organizationId,
          chains.map((c) => c.id),
        ),
        proposalVersions(tx, input.organizationId, chains),
      ]);
      return { items: chains.map((chain) => assemble(chain, reports.get(chain.id) ?? [], [], versions)), total: total?.n ?? 0 };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/** Residuo del tetto della catena, mai negativo (decimillesimi). */
export const commercialChainRemaining = (read: CommercialChainRead): bigint =>
  chainRemaining(parseEurAmount(read.chain.capEur), read.chargedEur + read.reservedEur);

