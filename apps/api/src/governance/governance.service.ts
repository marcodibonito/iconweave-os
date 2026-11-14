import { Inject, Injectable } from '@nestjs/common';
import type {
  AgentResponse,
  AuditEventResponse,
  AuditKind,
  AuditListQuery,
  CapabilityResponse,
  DecisionOutcome,
  EmergencyStopResponse,
  LedgerEntryResponse,
  LedgerListQuery,
  LedgerStatus,
  ListResponse,
  PolicyChangeRequest,
  PolicyHistoryQuery,
  PolicyResponse,
  PolicyVersionResponse,
  RiskLevel,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, schema } from '@iconweave/database';
import type { PolicyDocument } from '@iconweave/governor';
import {
  changePolicy,
  currentPolicy,
  emergencyStopState,
  type PolicyVersionRecord,
  policyHistory,
  setEmergencyStop,
} from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { notFound } from '../common/domain-error.js';
import { isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { agents, auditEvents, externalActionLedger: ledger } = schema;

const iso = (value: string | null): string | null => (value === null ? null : new Date(value).toISOString());

const capabilities = (document: PolicyDocument): CapabilityResponse[] =>
  [...document.capabilities].sort(
    (a, b) => a.agentKey.localeCompare(b.agentKey) || a.operationType.localeCompare(b.operationType),
  );

const toVersion = (record: PolicyVersionRecord): PolicyVersionResponse => {
  const { document, ...rest } = record;
  return { ...rest, capabilities: capabilities(document) };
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

/** Riga del ledger nella forma dell'API (la usano anche le schede dei consensi). */
export function toLedgerResponse(entry: typeof ledger.$inferSelect, agentKey: string): LedgerEntryResponse {
  return {
    id: entry.id,
    logicalActionId: entry.logicalActionId,
    idempotencyKey: entry.idempotencyKey,
    operationType: entry.operationType,
    provider: entry.provider,
    agentKey,
    taskId: entry.taskId,
    payload: entry.payload as Record<string, unknown>,
    payloadHash: entry.payloadHash,
    riskLevel: entry.riskLevel as RiskLevel,
    policyVersion: entry.policyVersion,
    approvalId: entry.approvalId,
    status: entry.status as LedgerStatus,
    attemptCount: entry.attemptCount,
    leaseExpiresAt: iso(entry.leaseExpiresAt),
    remoteOperationId: entry.remoteOperationId,
    result: entry.result,
    costCents: entry.costCents,
    lastError: entry.lastError,
    reconciliationEvidence: entry.reconciliationEvidence as Record<string, unknown> | null,
    createdAt: new Date(entry.createdAt).toISOString(),
    updatedAt: new Date(entry.updatedAt).toISOString(),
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
  ) {}

  private get db() {
    return this.database.db;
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

  async policy(owner: OwnerContext): Promise<PolicyResponse> {
    const snapshot = await currentPolicy(this.db, owner.organizationId);
    return { version: snapshot.version, capabilities: capabilities(snapshot.document) };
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
      items: rows.map(({ entry, agentKey }) => toLedgerResponse(entry, agentKey)),
      total: total?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async ledgerEntry(owner: OwnerContext, id: string): Promise<LedgerEntryResponse> {
    if (!isUuid(id)) throw notFound('Azione non trovata.');
    const [row] = await this.ledgerQuery()
      .where(and(eq(ledger.organizationId, owner.organizationId), eq(ledger.id, id)))
      .limit(1);
    if (!row) throw notFound('Azione non trovata.');
    return toLedgerResponse(row.entry, row.agentKey);
  }

}
