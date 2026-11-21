import { Inject, Injectable } from '@nestjs/common';
import {
  APPROVAL_STATUSES,
  type ApprovalDecisionRequest,
  type ApprovalDetailResponse,
  type ApprovalListQuery,
  type ApprovalPresentationValue,
  type ApprovalPresentRequest,
  type ApprovalRequeueRequest,
  type ApprovalResponse,
  type ApprovalRevokeRequest,
  type ApprovalStatusValue,
  type ApprovalSummaryResponse,
  type LedgerStatus,
  type ListResponse,
  readOutboundMailAttachments,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, gt, isNotNull, isNull, schema } from '@iconweave/database';
import { approvalTimeExpired, expectedPresentationDay } from '@iconweave/governor';
import {
  type ApprovalQueueState,
  approvalQueueState,
  type ApprovalRow,
  decideApproval,
  GovernanceError,
  presentApprovalEarly,
  requeueApproval,
  revokeApproval,
} from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { toAuditEventResponse } from '../governance/governance.service.js';
import { toLedgerResponses } from '../governance/ledger-view.js';
import { QueueService } from '../imports/queue.service.js';
import { type AfterApproval, NOTHING_AFTER, readAfterApproval } from './approval-evaluation.js';

const { approvals, agents, auditEvents, externalActionLedger: ledger } = schema;

const NOT_FOUND = 'Richiesta di consenso non trovata.';


interface LinkedRow {
  approval: ApprovalRow;
  agentKey: string;
  ledgerId: string | null;
  ledgerStatus: string | null;
}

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

  private toResponse(linked: LinkedRow, after: AfterApproval, queue: ApprovalQueueState): ApprovalResponse {
    const { approval: row, agentKey, ledgerId } = linked;
    const expiresAt = isoOrNull(row.expiresAt);
    // In coda: posizione e giorno previsto, calcolati alla lettura (mai salvati) dal tetto in uso.
    const position = row.status === 'PENDING' && row.presentedAt === null ? (queue.positions.get(row.id) ?? null) : null;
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
      ledgerStatus: linked.ledgerStatus as LedgerStatus | null,
      lastEvaluation: after.lastEvaluation,
      lastRequeuedAt: after.lastRequeuedAt,
      presentedAt: isoOrNull(row.presentedAt),
      presentation: row.presentation as ApprovalPresentationValue | null,
      queuePosition: position,
      expectedPresentationDay:
        position === null
          ? null
          : expectedPresentationDay({ today: queue.today, cap: queue.dailyCap, presentedToday: queue.presentedToday, position }),
    };
  }

  private afterApproval(organizationId: string, ids: readonly string[]): Promise<Map<string, AfterApproval>> {
    return readAfterApproval(this.db, organizationId, ids);
  }

  private async responses(organizationId: string, rows: readonly LinkedRow[]): Promise<ApprovalResponse[]> {
    const after = await this.afterApproval(organizationId, rows.map((row) => row.approval.id));
    const queue = await approvalQueueState(this.db, organizationId, this.clock.now());
    return rows.map((row) => this.toResponse(row, after.get(row.approval.id) ?? NOTHING_AFTER, queue));
  }

  private listQuery() {
    return this.db
      .select({ approval: approvals, agentKey: agents.key, ledgerId: ledger.id, ledgerStatus: ledger.status })
      .from(approvals)
      .innerJoin(agents, and(eq(agents.organizationId, approvals.organizationId), eq(agents.id, approvals.agentId)))
      .leftJoin(ledger, and(eq(ledger.organizationId, approvals.organizationId), eq(ledger.approvalId, approvals.id)));
  }

  async list(owner: OwnerContext, query: ApprovalListQuery): Promise<ListResponse<ApprovalResponse>> {
    const queuedOnly = query.presentationState === 'queued';
    const where = and(
      eq(approvals.organizationId, owner.organizationId),
      query.status ? eq(approvals.status, query.status) : undefined,
      queuedOnly ? and(eq(approvals.status, 'PENDING'), isNull(approvals.presentedAt)) : undefined,
      query.presentationState === 'presented' ? isNotNull(approvals.presentedAt) : undefined,
    );
    const [total] = await this.db.select({ n: count() }).from(approvals).where(where);
    // Ordine totale e stabile: le richieste più recenti prima, a parità di istante per identificativo; quelle in coda
    // in ordine di arrivo, cioè nell'ordine in cui saranno presentate.
    const rows = await this.listQuery()
      .where(where)
      .orderBy(...(queuedOnly ? [asc(approvals.requestedAt), asc(approvals.id)] : [desc(approvals.requestedAt), asc(approvals.id)]))
      .limit(query.limit)
      .offset(query.offset);
    return {
      items: await this.responses(owner.organizationId, rows),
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
    const queue = await approvalQueueState(this.db, owner.organizationId, this.clock.now());
    return {
      pending: byStatus.PENDING - queue.queued,
      queued: queue.queued,
      today: queue.today,
      presentedToday: queue.presentedToday,
      presentedTodayOutsideCap: queue.presentedTodayOutsideCap,
      dailyCap: queue.dailyCap,
      capIsProposed: queue.capIsProposed,
      approvedUsable: usable?.n ?? 0,
      byStatus,
    };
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
      if (entry) {
        [ledgerEntry = null] = await toLedgerResponses(
          { db: this.db, queue: this.queue, now: this.clock.now() },
          owner.organizationId,
          [{ entry, agentKey: row.agentKey }],
        );
      }
    }
    const [response] = await this.responses(owner.organizationId, [row]);
    if (!response) throw new GovernanceError('APPROVAL_NOT_FOUND', NOT_FOUND);
    return {
      ...response,
      payload: row.approval.payload as Record<string, unknown>,
      history: history.map(toAuditEventResponse),
      ledger: ledgerEntry,
      attachments: readOutboundMailAttachments(row.approval.payload),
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

  /**
   * «Guarda adesso»: presenta subito una richiesta in coda, oltre il tetto del giorno e senza consumarlo, sulla versione
   * letta. Non decide nulla; già presentata ⇒ 409 `APPROVAL_ALREADY_PRESENTED`.
   */
  async present(owner: OwnerContext, id: string, body: ApprovalPresentRequest): Promise<ApprovalDetailResponse> {
    if (!isUuid(id)) throw new GovernanceError('APPROVAL_NOT_FOUND', NOT_FOUND);
    await presentApprovalEarly(this.db, {
      organizationId: owner.organizationId,
      userId: owner.userId,
      approvalId: id,
      expectedVersion: body.expectedVersion,
      now: this.clock.now(),
    });
    return this.detail(owner, id);
  }

  /**
   * Rilancio dell'esecuzione di un consenso dato, non scaduto e non usato: riaccoda lo stesso lavoro nella stessa
   * transazione dell'evento d'audit, senza cambiare il consenso. Il Governor rivaluta l'azione quando il worker la
   * riprende; se la causa del blocco c'è ancora, l'azione è di nuovo negata e nulla si consuma.
   */
  async requeue(owner: OwnerContext, id: string, body: ApprovalRequeueRequest): Promise<ApprovalDetailResponse> {
    if (!isUuid(id)) throw new GovernanceError('APPROVAL_NOT_FOUND', NOT_FOUND);
    const enqueue = await this.queue.readyApprovals();
    await requeueApproval(
      this.db,
      { organizationId: owner.organizationId, userId: owner.userId, approvalId: id, expectedVersion: body.expectedVersion, now: this.clock.now() },
      enqueue,
    );
    return this.detail(owner, id);
  }
}
