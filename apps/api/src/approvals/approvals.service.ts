import { Inject, Injectable } from '@nestjs/common';
import {
  APPROVAL_STATUSES,
  type ApprovalDecisionRequest,
  type ApprovalDetailResponse,
  type ApprovalListQuery,
  type ApprovalResponse,
  type ApprovalRevokeRequest,
  type ApprovalStatusValue,
  type ApprovalSummaryResponse,
  type ListResponse,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, gt, schema } from '@iconweave/database';
import { approvalTimeExpired } from '@iconweave/governor';
import { type ApprovalRow, decideApproval, GovernanceError, revokeApproval } from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { toAuditEventResponse, toLedgerResponse } from '../governance/governance.service.js';
import { QueueService } from '../imports/queue.service.js';

const { approvals, agents, auditEvents, externalActionLedger: ledger } = schema;

const NOT_FOUND = 'Richiesta di consenso non trovata.';

/**
 * Consensi del proprietario sulle azioni L2: elenco, conteggi, scheda con il payload esatto e la storia, decisione e
 * revoca. Le regole stanno in `@iconweave/governor` e `@iconweave/integrations`; qui l'azienda e l'autore vengono
 * sempre dalla sessione. Approvare non esegue: accoda il lavoro per il worker nella stessa transazione.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private toResponse(row: ApprovalRow, agentKey: string, ledgerId: string | null): ApprovalResponse {
    const expiresAt = isoOrNull(row.expiresAt);
    return {
      id: row.id,
      status: row.status as ApprovalStatusValue,
      expiredByTime: row.status === 'APPROVED' && approvalTimeExpired({ expiresAt }, this.clock.now()),
      version: row.version,
      logicalActionId: row.logicalActionId,
      idempotencyKey: row.idempotencyKey,
      operationType: row.operationType,
      provider: row.provider,
      agentKey,
      taskId: row.taskId,
      riskLevel: 'L2',
      payloadHash: row.payloadHash,
      policyVersion: row.policyVersion,
      maxCostCents: row.maxCostCents,
      resource: row.resource,
      recipients: row.recipients as string[],
      requestedAt: new Date(row.requestedAt).toISOString(),
      decidedBy: row.decidedBy,
      decidedAt: isoOrNull(row.decidedAt),
      decisionReason: row.decisionReason,
      expiresAt,
      revokedBy: row.revokedBy,
      revokedAt: isoOrNull(row.revokedAt),
      revocationReason: row.revocationReason,
      consumedAt: isoOrNull(row.consumedAt),
      expiredAt: isoOrNull(row.expiredAt),
      ledgerId,
    };
  }

  private listQuery() {
    return this.db
      .select({ approval: approvals, agentKey: agents.key, ledgerId: ledger.id })
      .from(approvals)
      .innerJoin(agents, and(eq(agents.organizationId, approvals.organizationId), eq(agents.id, approvals.agentId)))
      .leftJoin(ledger, and(eq(ledger.organizationId, approvals.organizationId), eq(ledger.approvalId, approvals.id)));
  }

  async list(owner: OwnerContext, query: ApprovalListQuery): Promise<ListResponse<ApprovalResponse>> {
    const where = and(eq(approvals.organizationId, owner.organizationId), query.status ? eq(approvals.status, query.status) : undefined);
    const [total] = await this.db.select({ n: count() }).from(approvals).where(where);
    // Ordine totale e stabile: le richieste più recenti prima, a parità di istante per identificativo.
    const rows = await this.listQuery()
      .where(where)
      .orderBy(desc(approvals.requestedAt), asc(approvals.id))
      .limit(query.limit)
      .offset(query.offset);
    return {
      items: rows.map((row) => this.toResponse(row.approval, row.agentKey, row.ledgerId)),
      total: total?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async summary(owner: OwnerContext): Promise<ApprovalSummaryResponse> {
    const rows = await this.db
      .select({ status: approvals.status, n: count() })
      .from(approvals)
      .where(eq(approvals.organizationId, owner.organizationId))
      .groupBy(approvals.status);
    const byStatus = Object.fromEntries(APPROVAL_STATUSES.map((status) => [status, 0])) as Record<ApprovalStatusValue, number>;
    for (const row of rows) byStatus[row.status as ApprovalStatusValue] = row.n;
    const [usable] = await this.db
      .select({ n: count() })
      .from(approvals)
      .where(
        and(
          eq(approvals.organizationId, owner.organizationId),
          eq(approvals.status, 'APPROVED'),
          gt(approvals.expiresAt, this.clock.now().toISOString()),
        ),
      );
    return { pending: byStatus.PENDING, approvedUsable: usable?.n ?? 0, byStatus };
  }

  async detail(owner: OwnerContext, id: string): Promise<ApprovalDetailResponse> {
    if (!isUuid(id)) throw new GovernanceError('APPROVAL_NOT_FOUND', NOT_FOUND);
    const [row] = await this.listQuery()
      .where(and(eq(approvals.organizationId, owner.organizationId), eq(approvals.id, id)))
      .limit(1);
    if (!row) throw new GovernanceError('APPROVAL_NOT_FOUND', NOT_FOUND);
    const history = await this.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, owner.organizationId), eq(auditEvents.approvalId, id)))
      .orderBy(asc(auditEvents.createdAt), asc(auditEvents.id));
    let ledgerEntry: ApprovalDetailResponse['ledger'] = null;
    if (row.ledgerId) {
      const [entry] = await this.db
        .select()
        .from(ledger)
        .where(and(eq(ledger.organizationId, owner.organizationId), eq(ledger.id, row.ledgerId)))
        .limit(1);
      if (entry) ledgerEntry = toLedgerResponse(entry, row.agentKey);
    }
    return {
      ...this.toResponse(row.approval, row.agentKey, row.ledgerId),
      payload: row.approval.payload as Record<string, unknown>,
      history: history.map(toAuditEventResponse),
      ledger: ledgerEntry,
    };
  }

  async decide(owner: OwnerContext, id: string, body: ApprovalDecisionRequest): Promise<ApprovalDetailResponse> {
    if (!isUuid(id)) throw new GovernanceError('APPROVAL_NOT_FOUND', NOT_FOUND);
    const enqueue = await this.queue.readyApprovals();
    await decideApproval(
      this.db,
      {
        organizationId: owner.organizationId,
        userId: owner.userId,
        approvalId: id,
        decision: body.decision,
        expectedPayloadHash: body.expectedPayloadHash,
        expectedVersion: body.expectedVersion,
        reason: body.reason ?? null,
        now: this.clock.now(),
      },
      enqueue,
    );
    return this.detail(owner, id);
  }

  async revoke(owner: OwnerContext, id: string, body: ApprovalRevokeRequest): Promise<ApprovalDetailResponse> {
    if (!isUuid(id)) throw new GovernanceError('APPROVAL_NOT_FOUND', NOT_FOUND);
    await revokeApproval(this.db, {
      organizationId: owner.organizationId,
      userId: owner.userId,
      approvalId: id,
      expectedVersion: body.expectedVersion,
      reason: body.reason,
      now: this.clock.now(),
    });
    return this.detail(owner, id);
  }
}
