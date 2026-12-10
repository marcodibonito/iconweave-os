import { Inject, Injectable } from '@nestjs/common';
import type {
  AgentResponse,
  AuditEventResponse,
  AuditKind,
  AuditListQuery,
  CapabilityResponse,
  DecisionOutcome,
  DelegationResponse,
  EmergencyStopResponse,
  LedgerEntryDetailResponse,
  LedgerEntryResponse,
  LedgerListQuery,
  LedgerSummaryResponse,
  ManualReconciliationRequest,
  ListResponse,
  PolicyChangeRequest,
  PolicyHistoryQuery,
  PolicyResponse,
  PolicyVersionResponse,
  RiskLevel,
} from '@iconweave/contracts';
import { ACCESS_UNUSED_DAYS, delegationsOf } from '@iconweave/core';
import { and, asc, count, desc, eq, GATE_FACTS_READ_TRANSACTION, inArray, or, readAccessBoundaryIn, schema, sql } from '@iconweave/database';
import { concurrentResearchCapOf, dailyDecisionCapOf, dailyInitiativeCapOf, dailyTaskProposalCapOf, type PolicyDocument } from '@iconweave/governor';
import {
  changePolicy,
  closeManually,
  currentPolicy,
  emergencyStopState,
  type PolicyVersionRecord,
  policyHistory,
  requestVerification,
  setEmergencyStop,
} from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { notFound } from '../common/domain-error.js';
import { isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { QueueService } from '../imports/queue.service.js';
import { type LedgerViewDeps, reconciliationStates, toLedgerResponses } from './ledger-view.js';

const { agents, auditEvents, externalActionLedger: ledger } = schema;

const capabilities = (document: PolicyDocument): CapabilityResponse[] =>
  [...document.capabilities].sort(
    (a, b) => a.agentKey.localeCompare(b.agentKey) || a.operationType.localeCompare(b.operationType),
  );

/** Deleghe come sono scritte (stato e conteggi in `GET /delegations`); una forma illeggibile non ne mostra nessuna. */
const delegations = (document: PolicyDocument): DelegationResponse[] => delegationsOf(document) ?? [];

/** Il tetto delle decisioni come vale: quello indicato o, se manca, il valore proposto. */
const limits = (document: PolicyDocument): PolicyResponse['limits'] => {
  const { cap, proposed } = dailyDecisionCapOf(document);
  const initiatives = dailyInitiativeCapOf(document);
  const research = concurrentResearchCapOf(document);
  const proposals = dailyTaskProposalCapOf(document);
  return {
    dailyDecisionCap: cap,
    dailyDecisionCapIsProposed: proposed,
    dailyInitiativeCap: initiatives.cap,
    dailyInitiativeCapIsProposed: initiatives.proposed,
    concurrentResearchCap: research.cap,
    concurrentResearchCapIsProposed: research.proposed,
    dailyTaskProposalCap: proposals.cap,
    dailyTaskProposalCapIsProposed: proposals.proposed,
  };
};

const toVersion = (record: PolicyVersionRecord): PolicyVersionResponse => {
  const { document, ...rest } = record;
  return { ...rest, capabilities: capabilities(document), limits: limits(document), delegations: delegations(document) };
};

/** Evento d'audit nella forma dell'API (lo usano anche le schede dei consensi). */
export function toAuditEventResponse(row: typeof auditEvents.$inferSelect): AuditEventResponse {
  return {
    id: row.id,
    kind: row.kind as AuditKind,
    actorKind: row.actorKind as AuditEventResponse['actorKind'],
    actorUserId: row.actorUserId,
    agentKey: row.agentKey,
    operationType: row.operationType,
    riskLevel: row.riskLevel as RiskLevel | null,
    outcome: row.outcome as DecisionOutcome | null,
    ruleCode: row.ruleCode,
    payloadHash: row.payloadHash,
    policyVersion: row.policyVersion,
    logicalActionId: row.logicalActionId,
    ledgerId: row.ledgerId,
    approvalId: row.approvalId,
    reason: row.reason,
    details: row.details as Record<string, unknown>,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

/**
 * Governo delle azioni visto dal proprietario: arresto di emergenza, policy, agenti, audit e ledger.
 * Le regole stanno nel Governor e nei servizi di `@iconweave/integrations`; qui l'azienda e l'autore vengono
 * dalla sessione.
 */
@Injectable()
export class GovernanceService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private get view(): LedgerViewDeps {
    return { db: this.db, queue: this.queue, now: this.clock.now() };
  }

  emergencyStop(owner: OwnerContext): Promise<EmergencyStopResponse> {
    return emergencyStopState(this.db, owner.organizationId);
  }

  setEmergencyStop(owner: OwnerContext, active: boolean, reason: string): Promise<EmergencyStopResponse> {
    return setEmergencyStop(this.db, {
      organizationId: owner.organizationId,
      userId: owner.userId,
      active,
      reason,
      now: this.clock.now(),
    });
  }

  /**
   * Policy vigente con i confini dei permessi attivi (puntata 78): policy e confini nella stessa fotografia di sola
   * lettura, con la stessa funzione dei fatti dei gate (`readAccessBoundaryIn`), quindi gli stessi numeri dell'evidenza
   * `ACCESS_BOUNDED`.
   */
  async policy(owner: OwnerContext): Promise<PolicyResponse> {
    const now = this.clock.now();
    return this.db.transaction(async (tx) => {
      const snapshot = await currentPolicy(tx, owner.organizationId);
      const access = await readAccessBoundaryIn(tx, { organizationId: owner.organizationId, now });
      return {
        version: snapshot.version,
        capabilities: capabilities(snapshot.document),
        limits: limits(snapshot.document),
        delegations: delegations(snapshot.document),
        access: {
          evaluatedAt: now.toISOString(),
          unusedDays: ACCESS_UNUSED_DAYS,
          counts: { ...access.counts, unusedRecently: access.counts.unusedRecently ?? 0 },
          unbounded: access.unbounded,
          informative: access.informative,
        },
      };
    }, GATE_FACTS_READ_TRANSACTION);
  }

  async policyHistory(owner: OwnerContext, query: PolicyHistoryQuery): Promise<ListResponse<PolicyVersionResponse>> {
    const page = await policyHistory(this.db, owner.organizationId, query);
    return { items: page.items.map(toVersion), total: page.total, limit: query.limit, offset: query.offset };
  }

  async changePolicy(owner: OwnerContext, body: PolicyChangeRequest): Promise<PolicyVersionResponse> {
    const record = await changePolicy(this.db, {
      organizationId: owner.organizationId,
      actor: { kind: 'owner', userId: owner.userId },
      expectedVersion: body.expectedVersion,
      command: body.command,
      reason: body.reason,
      evidence: body.evidence ?? null,
      now: this.clock.now(),
    });
    return toVersion(record);
  }

  async agents(owner: OwnerContext): Promise<ListResponse<AgentResponse>> {
    const rows = await this.db
      .select()
      .from(agents)
      .where(eq(agents.organizationId, owner.organizationId))
      .orderBy(asc(agents.key));
    const items = rows.map((row) => ({
      id: row.id,
      key: row.key,
      name: row.name,
      active: row.active,
      createdAt: new Date(row.createdAt).toISOString(),
    }));
    return { items, total: items.length, limit: items.length, offset: 0 };
  }

  async auditEvents(owner: OwnerContext, query: AuditListQuery): Promise<ListResponse<AuditEventResponse>> {
    const where = and(
      eq(auditEvents.organizationId, owner.organizationId),
      query.kind ? eq(auditEvents.kind, query.kind) : undefined,
      query.outcome ? eq(auditEvents.outcome, query.outcome) : undefined,
      query.ruleCode ? eq(auditEvents.ruleCode, query.ruleCode) : undefined,
      query.agentKey ? eq(auditEvents.agentKey, query.agentKey) : undefined,
      query.operationType ? eq(auditEvents.operationType, query.operationType) : undefined,
      query.ledgerId ? eq(auditEvents.ledgerId, query.ledgerId) : undefined,
    );
    const [total] = await this.db.select({ n: count() }).from(auditEvents).where(where);
    const rows = await this.db
      .select()
      .from(auditEvents)
      .where(where)
      .orderBy(desc(auditEvents.createdAt), asc(auditEvents.id))
      .limit(query.limit)
      .offset(query.offset);
    return {
      items: rows.map(toAuditEventResponse),
      total: total?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  private ledgerQuery() {
    return this.db.select({ entry: ledger, agentKey: agents.key }).from(ledger).innerJoin(agents, eq(agents.id, ledger.agentId));
  }

  async ledger(owner: OwnerContext, query: LedgerListQuery): Promise<ListResponse<LedgerEntryResponse>> {
    const where = and(
      eq(ledger.organizationId, owner.organizationId),
      query.status ? eq(ledger.status, query.status) : undefined,
      query.operationType ? eq(ledger.operationType, query.operationType) : undefined,
      query.agentKey ? eq(agents.key, query.agentKey) : undefined,
    );
    const [total] = await this.db
      .select({ n: count() })
      .from(ledger)
      .innerJoin(agents, eq(agents.id, ledger.agentId))
      .where(where);
    const rows = await this.ledgerQuery()
      .where(where)
      .orderBy(desc(ledger.createdAt), asc(ledger.id))
      .limit(query.limit)
      .offset(query.offset);
    return {
      items: await toLedgerResponses(this.view, owner.organizationId, rows),
      total: total?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async ledgerEntry(owner: OwnerContext, id: string): Promise<LedgerEntryDetailResponse> {
    if (!isUuid(id)) throw notFound('Azione non trovata.');
    const [row] = await this.ledgerQuery()
      .where(and(eq(ledger.organizationId, owner.organizationId), eq(ledger.id, id)))
      .limit(1);
    if (!row) throw notFound('Azione non trovata.');
    const [entry] = await toLedgerResponses(this.view, owner.organizationId, [row]);
    if (!entry) throw notFound('Azione non trovata.');
    // Storia dell'esito incerto: ingresso nello stato incerto, richieste di verifica, verifiche, chiusura a mano.
    const history = await this.db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, owner.organizationId),
          eq(auditEvents.ledgerId, id),
          or(
            inArray(auditEvents.kind, ['reconciliation', 'reconciliation_requested', 'reconciliation_manual']),
            and(eq(auditEvents.kind, 'action_result'), sql`${auditEvents.details} ->> 'status' = 'UNKNOWN'`),
          ),
        ),
      )
      .orderBy(asc(auditEvents.createdAt), asc(auditEvents.id));
    return { ...entry, reconciliationHistory: history.map(toAuditEventResponse) };
  }

  /** Conteggi delle azioni incerte (per la Home e per le voci da guardare). */
  async ledgerSummary(owner: OwnerContext): Promise<LedgerSummaryResponse> {
    const rows = await this.db
      .select()
      .from(ledger)
      .where(and(eq(ledger.organizationId, owner.organizationId), inArray(ledger.status, ['UNKNOWN', 'RECONCILING'])));
    const states = await reconciliationStates(this.view, owner.organizationId, rows);
    const [executing] = await this.db
      .select({ n: count() })
      .from(ledger)
      .where(and(eq(ledger.organizationId, owner.organizationId), eq(ledger.status, 'EXECUTING')));
    let overdue = 0;
    let manualCloseAllowed = 0;
    for (const state of states.values()) {
      if (state.overdue) overdue += 1;
      if (state.manualCloseAllowed) manualCloseAllowed += 1;
    }
    return { uncertain: rows.length, overdue, manualCloseAllowed, executing: executing?.n ?? 0 };
  }

  /**
   * Il proprietario chiede di verificare presso il fornitore un'azione incerta: audit e lavoro per il worker nella
   * stessa transazione. La verifica la fa il worker tramite il Tool Gateway (non passa dal Governor: è una lettura
   * di riconciliazione, ammessa anche con l'arresto di emergenza).
   */
  async requestVerification(owner: OwnerContext, id: string): Promise<LedgerEntryDetailResponse> {
    if (!isUuid(id)) throw notFound('Azione non trovata.');
    const enqueue = await this.queue.readyVerifications();
    await requestVerification(this.db, { organizationId: owner.organizationId, userId: owner.userId, ledgerId: id }, enqueue);
    return this.ledgerEntry(owner, id);
  }

  /** Chiusura a mano del proprietario, con la prova; ammessa solo dopo una verifica che non ha concluso. */
  async closeManually(owner: OwnerContext, id: string, body: ManualReconciliationRequest): Promise<LedgerEntryDetailResponse> {
    if (!isUuid(id)) throw notFound('Azione non trovata.');
    await closeManually(
      this.db,
      {
        organizationId: owner.organizationId,
        userId: owner.userId,
        ledgerId: id,
        outcome: body.outcome,
        checked: body.checked,
        remoteReference: body.outcome === 'occurred' ? body.remoteReference : null,
        duplicatePrevention: body.outcome === 'not_occurred' ? body.duplicatePrevention : null,
        now: this.clock.now(),
      },
      {
        verificationPending: async (tx, ledgerId) =>
          (await this.queue.pendingVerifications(owner.organizationId, [ledgerId], tx)).has(ledgerId),
      },
    );
    return this.ledgerEntry(owner, id);
  }
}
