import { Inject, Injectable } from '@nestjs/common';
import {
  COMMERCIAL_CHAIN_PROPOSAL_STEP,
  type CommercialChainCancelRequest,
  type CommercialChainEventKind,
  type CommercialChainEventView,
  type CommercialChainListItem,
  type CommercialChainListQuery,
  type CommercialChainPreviewResponse,
  type CommercialChainResponse,
  type CommercialChainStartRequest,
  type CommercialChainStatus,
  type CommercialChainStep,
  type CommercialChainStepState,
  type CommercialChainStepView,
  type CommercialChainStopCode,
  isCommercialChainStep,
  type ListResponse,
  type ModelDataRegion,
  type ModelRouteValue,
} from '@iconweave/contracts';
import { chainRemaining, formatEurAmount, parseEurAmount } from '@iconweave/core';
import {
  cancelCommercialChain,
  CommercialChainError,
  type CommercialChainRead,
  listCommercialChains,
  loadCommercialChainPlan,
  readCommercialChain,
  startCommercialChain,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { QueueService } from '../imports/queue.service.js';

const OPPORTUNITY_NOT_FOUND = 'Trattativa non trovata.';
const CHAIN_NOT_FOUND = 'Catena non trovata.';

const eur = (value: bigint | null): string | null => (value === null ? null : formatEurAmount(value));
const iso = (value: string | null): string | null => (value === null ? null : new Date(value).toISOString());

/** Errore del database della catena ⇒ errore dell'API, con i dettagli nel corpo della risposta. */
function domainErrorOf(error: CommercialChainError): DomainError {
  if (error.code === 'NOT_FOUND') return notFound(error.message);
  const extra: Record<string, unknown> = {};
  if (error.details.chainId !== undefined) extra.chainId = error.details.chainId;
  if (error.details.blockers !== undefined) extra.blockers = error.details.blockers;
  if (error.details.maxCostEur !== undefined) extra.maxCostEur = error.details.maxCostEur;
  return new DomainError(error.code, error.message, error.details.field, undefined, undefined, extra);
}

/** Stato di un passo dalla catena e dal suo rapporto (calcolato alla lettura, mai salvato). */
function stepView(read: CommercialChainRead, step: CommercialChainStep, queuedCost: Map<string, string | null>): CommercialChainStepView {
  const { chain } = read;
  const plan = chain.plannedSteps;
  const reached = plan.indexOf(step) <= plan.indexOf(chain.currentStep);
  const base = { step, reportId: null, outcomeCode: null, checksPassed: null, maxCostEur: null, chargedEur: '0.0000', reservedEur: '0.0000', queuedAt: null, finishedAt: null };
  if (step === COMMERCIAL_CHAIN_PROPOSAL_STEP) {
    const created = read.events.find((e) => e.kind === 'proposal_created');
    const state: CommercialChainStepState =
      chain.proposalId !== null ? 'completed' : !reached ? (chain.status === 'running' ? 'pending' : 'not_reached') : chain.status === 'running' ? 'running' : 'failed';
    return { ...base, maxCostEur: '0.0000', state, finishedAt: created ? new Date(created.at).toISOString() : null };
  }
  const report = read.reports.find((r) => r.taskKey === step);
  if (!report) return { ...base, state: chain.status === 'running' ? 'pending' : 'not_reached' };
  const checks = report.outputChecks as { passed?: unknown } | null;
  return {
    step,
    state: report.status as CommercialChainStepState,
    reportId: report.id,
    outcomeCode: report.outcomeCode,
    checksPassed: report.status === 'completed' && checks !== null && typeof checks.passed === 'boolean' ? checks.passed : null,
    maxCostEur: queuedCost.get(report.id) ?? null,
    chargedEur: formatEurAmount(report.chargedEur),
    reservedEur: formatEurAmount(report.reservedEur),
    queuedAt: report.requestedAt,
    finishedAt: report.finishedAt,
  };
}

function chainView(read: CommercialChainRead): CommercialChainResponse {
  const { chain } = read;
  const committed = read.chargedEur + read.reservedEur;
  const queuedCost = new Map(read.events.filter((e) => e.kind === 'step_queued' && e.reportId !== null).map((e) => [e.reportId as string, e.maxCostEur]));
  const steps = chain.plannedSteps.filter(isCommercialChainStep);
  return {
    id: chain.id,
    opportunityId: chain.opportunityId,
    status: chain.status as CommercialChainStatus,
    plannedSteps: steps,
    currentStep: chain.currentStep as CommercialChainStep,
    capEur: chain.capEur,
    maxCostEur: chain.maxCostEur,
    committedEur: formatEurAmount(committed),
    chargedEur: formatEurAmount(read.chargedEur),
    reservedEur: formatEurAmount(read.reservedEur),
    remainingEur: formatEurAmount(chainRemaining(parseEurAmount(chain.capEur), committed)),
    startedAt: new Date(chain.startedAt).toISOString(),
    startedBy: chain.startedBy,
    finishedAt: iso(chain.finishedAt),
    stopCode: chain.stopCode as CommercialChainStopCode | null,
    stopDetail: chain.stopDetail,
    cancelReason: chain.cancelReason,
    cancelledBy: chain.cancelledBy,
    proposalId: chain.proposalId,
    proposalVersion: read.proposalVersion,
    steps: steps.map((step) => stepView(read, step, queuedCost)),
    events: read.events.map(
      (e): CommercialChainEventView => ({
        kind: e.kind as CommercialChainEventKind,
        step: e.step !== null && isCommercialChainStep(e.step) ? e.step : null,
        reportId: e.reportId,
        proposalId: e.proposalId,
        code: e.code,
        maxCostEur: e.maxCostEur,
        committedEur: e.committedEur,
        at: new Date(e.at).toISOString(),
      }),
    ),
  };
}

/**
 * Catena commerciale (puntata 82): anteprima, avvio a mano con il tetto scritto dal proprietario, elenco, scheda e
 * annullamento con il motivo. L'API accoda soltanto: i modelli li chiama il worker. Nessun invio, nessun consenso.
 */
@Injectable()
export class CommercialChainsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  async preview(owner: OwnerContext, opportunityId: string): Promise<CommercialChainPreviewResponse> {
    const plan = await loadCommercialChainPlan(this.database.db, { organizationId: owner.organizationId, opportunityId, now: this.clock.now() });
    if (!plan) throw notFound(OPPORTUNITY_NOT_FOUND);
    return {
      opportunityId,
      currency: plan.opportunity.currency,
      steps: plan.steps.map((step) => ({
        step: step.step,
        agentKey: step.agentKey,
        allowed: step.allowed,
        denyCode: step.denyCode,
        candidates: step.candidates.map((c) => ({
          role: c.role,
          entryId: c.entryId,
          route: c.route as ModelRouteValue,
          modelId: c.modelId,
          region: c.region as ModelDataRegion,
          forced: c.forced,
          maxCostEur: eur(c.maxCostEur),
        })),
        maxCostEur: eur(step.maxCostEur),
      })),
      qualificationSkipped: plan.qualificationSkipped,
      maxCostEur: eur(plan.maxCostEur),
      budget: {
        configured: plan.budget.configured,
        monthRemainingEur: eur(plan.budget.monthRemainingEur),
        dayRemainingEur: eur(plan.budget.dayRemainingEur),
      },
      emergencyStopActive: plan.emergencyStopActive,
      runningChainId: plan.runningChainId,
      blockers: plan.blockers,
      warnings: plan.warnings,
      agentsOverBudget: plan.agentsOverBudget,
      canStart: plan.blockers.length === 0,
      sendsNothing: true,
    };
  }

  async start(owner: OwnerContext, input: CommercialChainStartRequest): Promise<CommercialChainResponse> {
    const send = await this.queue.readyAgentReports();
    let chainId: string;
    try {
      const chain = await startCommercialChain(this.database.db, send, {
        organizationId: owner.organizationId,
        opportunityId: input.opportunityId,
        userId: owner.userId,
        capEur: input.capEur,
        expectedMaxCostEur: input.expectedMaxCostEur,
        acceptCapBelowMax: input.acceptCapBelowMax,
        now: this.clock.now(),
      });
      chainId = chain.id;
    } catch (error) {
      if (error instanceof CommercialChainError) throw domainErrorOf(error);
      throw error;
    }
    return this.get(owner, chainId);
  }

  async list(owner: OwnerContext, query: CommercialChainListQuery): Promise<ListResponse<CommercialChainListItem>> {
    const { items, total } = await listCommercialChains(this.database.db, {
      organizationId: owner.organizationId,
      ...(query.opportunityId ? { opportunityId: query.opportunityId } : {}),
      ...(query.status ? { status: query.status } : {}),
      limit: query.limit,
      offset: query.offset,
    });
    return {
      items: items.map((read) => {
        const { events: _events, ...rest } = chainView(read);
        return rest;
      }),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async get(owner: OwnerContext, id: string): Promise<CommercialChainResponse> {
    if (!isUuid(id)) throw notFound(CHAIN_NOT_FOUND);
    const read = await readCommercialChain(this.database.db, owner.organizationId, id);
    if (!read) throw notFound(CHAIN_NOT_FOUND);
    return chainView(read);
  }

  async cancel(owner: OwnerContext, id: string, input: CommercialChainCancelRequest): Promise<CommercialChainResponse> {
    if (!isUuid(id)) throw notFound(CHAIN_NOT_FOUND);
    try {
      await cancelCommercialChain(this.database.db, {
        organizationId: owner.organizationId,
        chainId: id,
        userId: owner.userId,
        reason: input.reason,
        now: this.clock.now(),
      });
    } catch (error) {
      if (error instanceof CommercialChainError) throw domainErrorOf(error);
      throw error;
    }
    return this.get(owner, id);
  }
}
