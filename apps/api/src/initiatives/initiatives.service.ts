import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type {
  InitiativeBlocker,
  InitiativeCapsResponse,
  InitiativeCreateRequest,
  InitiativeDecision,
  InitiativeDetailResponse,
  InitiativeEvidence,
  InitiativeKind,
  InitiativeListQuery,
  InitiativeListResponse,
  InitiativeNextTransition,
  InitiativeOrigin,
  InitiativeOutcome,
  InitiativeResponse,
  InitiativeStatus,
  InitiativeSummaryResponse,
  InitiativeTransitionRequest,
  InitiativeTransitionResponse,
  InitiativeUpdateRequest,
} from '@iconweave/contracts';
import {
  canTransitionInitiative,
  INITIATIVE_STATUSES,
  INITIATIVE_TRANSITIONS,
  initiativeBlockers,
  initiativeOverBudget,
  initiativeOverdue,
  initiativeReasonRequired,
  isEditableInitiativeStatus,
  isFinalInitiativeStatus,
  isInitiativeJournalOpen,
  reportCostDifference,
  romeDate,
} from '@iconweave/core';
import {
  and,
  applyInitiativeTransition,
  countActiveResearch,
  countAutonomousInitiatives,
  count,
  type Database,
  desc,
  eq,
  initiativeHistory,
  type InitiativeContent,
  type InitiativeRow,
  type InitiativeTransitionRow,
  type InitiativeSpendingSums,
  insertInitiative,
  lockInitiativeCaps,
  readInitiativeSpendingSums,
  schema,
  updateInitiativeContent,
} from '@iconweave/database';
import {
  concurrentResearchCapOf,
  dailyInitiativeCapOf,
  decideInitiativeAuthorization,
} from '@iconweave/governor';
import { currentPolicy } from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { type Executor, iso, isoOrNull, isUuid, type Transaction } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { spendingResponse } from './initiative-journal.service.js';

const { initiatives, agents, leads, opportunities } = schema;

const INITIATIVE_NOT_FOUND = 'Iniziativa non trovata.';

/** Requisiti mancanti in parole brevi, per il messaggio del 422 (l'interfaccia li spiega uno per uno). */
const BLOCKER_TEXT: Readonly<Record<InitiativeBlocker['code'], string>> = {
  ALTERNATIVES_TOO_FEW: 'almeno tre alternative',
  MAX_COST_MISSING: 'il costo massimo',
  DEADLINE_MISSING: 'la scadenza',
  DEADLINE_PASSED: 'una scadenza non passata',
  STOP_RULE_MISSING: 'la regola di stop',
  COMPLETION_CRITERION_MISSING: 'il criterio di completamento',
  EVIDENCE_MISSING: 'almeno un’evidenza',
  REPORT_INCOMPLETE: 'il consuntivo completo (esito, costo effettivo, decisione e resoconto)',
};

const badRequest = (message: string, field: string) =>
  new BadRequestException({ statusCode: 400, code: 'REQUEST_INVALID', message, field, issues: [message] });

/** Il primo passo «in avanti» del ciclo da uno stato (quello che non annulla e non rifiuta). */
function forwardStep(status: InitiativeStatus): InitiativeStatus | null {
  return INITIATIVE_TRANSITIONS[status].find((to) => to !== 'CANCELLED' && to !== 'REJECTED') ?? null;
}

function evidenceOf(value: unknown): InitiativeEvidence[] {
  return Array.isArray(value) ? (value as InitiativeEvidence[]) : [];
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function toResponse(row: InitiativeRow, today: string, sums?: InitiativeSpendingSums): InitiativeResponse {
  const status = row.status as InitiativeStatus;
  return {
    id: row.id,
    origin: row.origin as InitiativeOrigin,
    kind: row.kind as InitiativeKind,
    title: row.title,
    objective: row.objective,
    responsibleAgentKey: row.responsibleAgentKey,
    evidence: evidenceOf(row.evidence),
    risks: stringsOf(row.risks),
    alternatives: stringsOf(row.alternatives),
    maxCostEur: row.maxCostEur,
    deadline: row.deadline,
    environment: row.environment,
    completionCriterion: row.completionCriterion,
    stopRule: row.stopRule,
    leadId: row.leadId,
    opportunityId: row.opportunityId,
    status,
    outcome: (row.outcome as InitiativeOutcome | null) ?? null,
    actualCostEur: row.actualCostEur,
    decision: (row.decision as InitiativeDecision | null) ?? null,
    report: row.report,
    reviewedBy: row.reviewedBy,
    completedAt: isoOrNull(row.completedAt),
    version: row.version,
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    overBudget: initiativeOverBudget(row.maxCostEur, row.actualCostEur),
    overdue: initiativeOverdue(row.deadline, status, today),
    spending: spendingResponse(row.maxCostEur, sums),
  };
}

function toTransition(row: InitiativeTransitionRow): InitiativeTransitionResponse {
  return {
    id: row.id,
    version: row.version,
    fromStatus: (row.fromStatus as InitiativeStatus | null) ?? null,
    toStatus: row.toStatus as InitiativeStatus,
    reason: row.reason,
    actorUserId: row.actorUserId,
    actorAgentKey: row.actorAgentKey,
    createdAt: iso(row.createdAt),
  };
}

const requirementInput = (row: InitiativeRow) => ({
  alternatives: stringsOf(row.alternatives),
  evidence: evidenceOf(row.evidence),
  maxCostEur: row.maxCostEur,
  deadline: row.deadline,
  stopRule: row.stopRule,
  completionCriterion: row.completionCriterion,
});

/**
 * Registro delle iniziative dell'azienda della sessione (migrazione 0043). L'API crea solo iniziative del proprietario
 * (il CEO è al grado A); i tetti della regola 6 li legge dalla policy a versioni (valori proposti se mancano) e li fa
 * rispettare sotto il lock consultivo, come il database. Oltre il tetto si rifiuta: nessuna coda, nessun via libera.
 */
@Injectable()
export class InitiativesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  private today(): string {
    return romeDate(this.clock.now());
  }

  /** Tetti in uso e conteggi di adesso. */
  private async caps(executor: Database | Transaction, organizationId: string): Promise<InitiativeCapsResponse> {
    const today = this.today();
    const policy = await currentPolicy(executor, organizationId);
    const daily = dailyInitiativeCapOf(policy.document);
    const research = concurrentResearchCapOf(policy.document);
    return {
      dailyInitiativeCap: daily.cap,
      dailyIsProposed: daily.proposed,
      autonomousToday: await countAutonomousInitiatives(executor, organizationId, today),
      concurrentResearchCap: research.cap,
      researchIsProposed: research.proposed,
      researchActive: await countActiveResearch(executor, organizationId),
      today,
    };
  }

  async list(owner: OwnerContext, query: InitiativeListQuery): Promise<InitiativeListResponse> {
    const where = and(
      eq(initiatives.organizationId, owner.organizationId),
      query.status ? eq(initiatives.status, query.status) : undefined,
      query.kind ? eq(initiatives.kind, query.kind) : undefined,
      query.origin ? eq(initiatives.origin, query.origin) : undefined,
    );
    const [total] = await this.db.select({ n: count() }).from(initiatives).where(where);
    const rows = await this.db
      .select()
      .from(initiatives)
      .where(where)
      .orderBy(desc(initiatives.createdAt), desc(initiatives.id))
      .limit(query.limit)
      .offset(query.offset);
    const today = this.today();
    // totale speso del diario per le iniziative della pagina: una sola lettura aggregata, mai una per riga
    const sums = await readInitiativeSpendingSums(
      this.db,
      owner.organizationId,
      rows.map((row) => row.id),
    );
    return {
      items: rows.map((row) => toResponse(row, today, sums.get(row.id))),
      total: total?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
      caps: await this.caps(this.db, owner.organizationId),
    };
  }

  async summary(owner: OwnerContext): Promise<InitiativeSummaryResponse> {
    const rows = await this.db
      .select({ status: initiatives.status, n: count() })
      .from(initiatives)
      .where(eq(initiatives.organizationId, owner.organizationId))
      .groupBy(initiatives.status);
    const byStatus = Object.fromEntries(INITIATIVE_STATUSES.map((status) => [status, 0])) as Record<InitiativeStatus, number>;
    for (const row of rows) {
      if ((INITIATIVE_STATUSES as readonly string[]).includes(row.status)) byStatus[row.status as InitiativeStatus] = row.n;
    }
    return {
      byStatus,
      total: rows.reduce((sum, row) => sum + row.n, 0),
      caps: await this.caps(this.db, owner.organizationId),
    };
  }

  /** Responsabile (agente attivo), lead e trattativa della stessa azienda; altrimenti 422 sul campo. */
  private async checkReferences(
    executor: Executor,
    organizationId: string,
    refs: { responsibleAgentKey?: string | undefined; leadId?: string | null | undefined; opportunityId?: string | null | undefined },
  ): Promise<void> {
    if (refs.responsibleAgentKey !== undefined) {
      const [agent] = await executor
        .select({ active: agents.active })
        .from(agents)
        .where(and(eq(agents.organizationId, organizationId), eq(agents.key, refs.responsibleAgentKey)));
      if (!agent || !agent.active) {
        throw invalidReference('responsibleAgentKey', 'Agente responsabile non trovato o non attivo.');
      }
    }
    if (refs.leadId) {
      const [lead] = await executor
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.organizationId, organizationId), eq(leads.id, refs.leadId)));
      if (!lead) throw invalidReference('leadId', 'Lead non trovato.');
    }
    if (refs.opportunityId) {
      const [opportunity] = await executor
        .select({ id: opportunities.id })
        .from(opportunities)
        .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, refs.opportunityId)));
      if (!opportunity) throw invalidReference('opportunityId', 'Trattativa non trovata.');
    }
  }

  /** Nuova iniziativa del proprietario, in DRAFT. Non conta nel tetto delle iniziative autonome. */
  async create(owner: OwnerContext, input: InitiativeCreateRequest): Promise<InitiativeDetailResponse> {
    const row = await this.db.transaction(async (tx) => {
      await this.checkReferences(tx, owner.organizationId, input);
      return insertInitiative(tx, {
        organizationId: owner.organizationId,
        origin: 'owner',
        kind: input.kind,
        createdBy: owner.userId,
        now: this.clock.now(),
        title: input.title,
        objective: input.objective,
        responsibleAgentKey: input.responsibleAgentKey,
        evidence: input.evidence,
        risks: input.risks,
        alternatives: input.alternatives,
        maxCostEur: input.maxCostEur ?? null,
        deadline: input.deadline ?? null,
        environment: input.environment ?? null,
        completionCriterion: input.completionCriterion ?? null,
        stopRule: input.stopRule ?? null,
        leadId: input.leadId ?? null,
        opportunityId: input.opportunityId ?? null,
      });
    });
    return this.get(owner, row.id);
  }

  private async read(executor: Executor, organizationId: string, id: string, forUpdate = false): Promise<InitiativeRow> {
    if (!isUuid(id)) throw notFound(INITIATIVE_NOT_FOUND);
    const query = executor
      .select()
      .from(initiatives)
      .where(and(eq(initiatives.organizationId, organizationId), eq(initiatives.id, id)));
    const [row] = forUpdate ? await query.for('update') : await query;
    if (!row) throw notFound(INITIATIVE_NOT_FOUND);
    return row;
  }

  async get(owner: OwnerContext, id: string): Promise<InitiativeDetailResponse> {
    const row = await this.read(this.db, owner.organizationId, id);
    const today = this.today();
    const status = row.status as InitiativeStatus;
    const requirements = requirementInput(row);
    const allowedTransitions: InitiativeNextTransition[] = INITIATIVE_TRANSITIONS[status].map((to) => ({
      to,
      reasonRequired: initiativeReasonRequired(status, to),
      reportRequired: to === 'COMPLETED',
      blockers: to === 'COMPLETED' ? [] : initiativeBlockers(requirements, to, { today }),
    }));
    const forward = forwardStep(status);
    const [lead] = row.leadId
      ? await this.db
          .select({ id: leads.id, contactName: leads.contactName, companyName: leads.companyName })
          .from(leads)
          .where(and(eq(leads.organizationId, owner.organizationId), eq(leads.id, row.leadId)))
      : [];
    const [opportunity] = row.opportunityId
      ? await this.db
          .select({ id: opportunities.id, title: opportunities.title })
          .from(opportunities)
          .where(and(eq(opportunities.organizationId, owner.organizationId), eq(opportunities.id, row.opportunityId)))
      : [];
    const history = await initiativeHistory(this.db, owner.organizationId, row.id);
    const sums = await readInitiativeSpendingSums(this.db, owner.organizationId, [row.id]);
    const response = toResponse(row, today, sums.get(row.id));
    return {
      ...response,
      transitions: history.map(toTransition),
      allowedTransitions,
      blockers: forward && forward !== 'COMPLETED' ? initiativeBlockers(requirements, forward, { today }) : [],
      editable: isEditableInitiativeStatus(status),
      lead: lead ? { id: lead.id, name: lead.companyName ?? lead.contactName ?? 'Lead senza nome' } : null,
      opportunity: opportunity ? { id: opportunity.id, title: opportunity.title } : null,
      caps: await this.caps(this.db, owner.organizationId),
      journalOpen: isInitiativeJournalOpen(status),
      costDifference:
        status === 'COMPLETED' && row.actualCostEur !== null ? reportCostDifference(row.actualCostEur, response.spending.spentEur) : null,
    };
  }

  /** Modifica del contenuto, solo in DRAFT, PROPOSED o EVALUATING, con il compare-and-set sulla versione letta. */
  async update(owner: OwnerContext, id: string, patch: InitiativeUpdateRequest): Promise<InitiativeDetailResponse> {
    await this.db.transaction(async (tx) => {
      const current = await this.read(tx, owner.organizationId, id, true);
      const status = current.status as InitiativeStatus;
      if (!isEditableInitiativeStatus(status)) {
        throw new DomainError(
          'INITIATIVE_NOT_EDITABLE',
          'Il contenuto si modifica solo in bozza, proposta o valutazione: da adesso in poi resta com’è.',
          'expectedVersion',
        );
      }
      if (current.version !== patch.expectedVersion) {
        throw new DomainError(
          'INITIATIVE_VERSION_CONFLICT',
          'L’iniziativa è stata cambiata nel frattempo: ricarica e riprova.',
          'expectedVersion',
        );
      }
      const { expectedVersion, ...fields } = patch;
      await this.checkReferences(tx, owner.organizationId, fields);
      const changes: Partial<InitiativeContent> = {};
      for (const [key, value] of Object.entries(fields)) {
        if (value !== undefined) (changes as Record<string, unknown>)[key] = value;
      }
      const row = await updateInitiativeContent(tx, {
        organizationId: owner.organizationId,
        id: current.id,
        expectedVersion,
        changes,
        now: this.clock.now(),
      });
      if (!row) {
        throw new DomainError('INITIATIVE_VERSION_CONFLICT', 'L’iniziativa è stata cambiata nel frattempo: ricarica e riprova.', 'expectedVersion');
      }
    });
    return this.get(owner, id);
  }

  /**
   * Cambio di stato. Ordine dei controlli: esistenza (404), versione (409), transizione ammessa (409), forma di motivo e
   * consuntivo (400), requisiti (422), tetto della ricerca (409, sotto il lock consultivo). Il database li ricontrolla.
   */
  async transition(owner: OwnerContext, id: string, body: InitiativeTransitionRequest): Promise<InitiativeDetailResponse> {
    if (!isUuid(id)) throw notFound(INITIATIVE_NOT_FOUND);
    await this.db.transaction(async (tx) => {
      // il lock prima di leggere: due autorizzazioni in corsa contano una dopo l'altra
      if (body.to === 'AUTHORIZED') await lockInitiativeCaps(tx, owner.organizationId);
      const current = await this.read(tx, owner.organizationId, id, true);
      const from = current.status as InitiativeStatus;
      if (current.version !== body.expectedVersion) {
        throw new DomainError('INITIATIVE_VERSION_CONFLICT', 'L’iniziativa è stata cambiata nel frattempo: ricarica e riprova.', 'expectedVersion');
      }
      if (!canTransitionInitiative(from, body.to)) {
        throw new DomainError(
          'INITIATIVE_TRANSITION_NOT_ALLOWED',
          isFinalInitiativeStatus(from)
            ? 'L’iniziativa è conclusa: il suo stato non cambia più.'
            : 'Questo cambio di stato non è ammesso da quello di adesso.',
          'to',
        );
      }
      if (body.report !== undefined && body.to !== 'COMPLETED') {
        throw badRequest('Il consuntivo si scrive solo chiudendo l’iniziativa.', 'report');
      }
      const reason = body.reason ?? null;
      if (initiativeReasonRequired(from, body.to) && !reason) {
        throw badRequest('Scrivi il motivo di questo cambio di stato.', 'reason');
      }
      const blockers = initiativeBlockers(requirementInput(current), body.to, { today: this.today(), report: body.report });
      const first = blockers[0];
      if (first) {
        throw new DomainError(
          'INITIATIVE_REQUIREMENTS_MISSING',
          `Mancano: ${[...new Set(blockers.map((blocker) => BLOCKER_TEXT[blocker.code]))].join(', ')}.`,
          first.field,
          undefined,
          undefined,
          { blockers },
        );
      }
      if (body.to === 'AUTHORIZED') {
        const policy = await currentPolicy(tx, owner.organizationId);
        const { cap } = concurrentResearchCapOf(policy.document);
        const decision = decideInitiativeAuthorization({
          kind: current.kind as InitiativeKind,
          activeResearch: current.kind === 'research' ? await countActiveResearch(tx, owner.organizationId) : 0,
          cap,
        });
        if (decision.kind === 'cap_reached') throw researchCapReached(decision.cap, decision.used);
      }
      const report = body.report;
      const row = await applyInitiativeTransition(tx, {
        organizationId: owner.organizationId,
        id: current.id,
        expectedVersion: body.expectedVersion,
        from,
        to: body.to,
        reason,
        actor: { userId: owner.userId },
        report:
          body.to === 'COMPLETED' && report?.outcome && report.actualCostEur && report.decision && report.report
            ? {
                outcome: report.outcome,
                actualCostEur: report.actualCostEur,
                decision: report.decision,
                report: report.report,
                reviewedBy: owner.userId,
              }
            : undefined,
        now: this.clock.now(),
      });
      if (!row) {
        throw new DomainError('INITIATIVE_VERSION_CONFLICT', 'L’iniziativa è stata cambiata nel frattempo: ricarica e riprova.', 'expectedVersion');
      }
    });
    return this.get(owner, id);
  }
}

/** Tetto della ricerca contemporanea raggiunto: 409 con i numeri. */
export const researchCapReached = (cap: number, used: number) =>
  new DomainError(
    'INITIATIVE_RESEARCH_CAP_REACHED',
    `Ci sono già ${used} iniziative di ricerca in corso su un tetto di ${cap}: chiudine o annullane una prima di autorizzarne un’altra.`,
    'to',
    { cap, used },
  );

/** Tetto giornaliero delle iniziative autonome raggiunto: 409 con i numeri. */
export const dailyCapReached = (cap: number, used: number) =>
  new DomainError(
    'INITIATIVE_DAILY_CAP_REACHED',
    `Oggi sono già nate ${used} iniziative autonome su un tetto di ${cap}: la richiesta è rifiutata, non messa in coda.`,
    undefined,
    { cap, used },
  );
