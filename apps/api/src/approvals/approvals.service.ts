import { Inject, Injectable } from '@nestjs/common';
import {
  APPROVAL_STATUSES,
  type ApprovalDecisionRequest,
  type ApprovalDetailResponse,
  type ApprovalEvaluation,
  type ApprovalListQuery,
  type ApprovalRequeueRequest,
  type ApprovalResponse,
  type ApprovalRevokeRequest,
  type ApprovalStatusValue,
  type ApprovalSummaryResponse,
  type DecisionOutcome,
  type LedgerStatus,
  type ListResponse,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, gt, schema, sql } from '@iconweave/database';
import { approvalTimeExpired } from '@iconweave/governor';
import { type ApprovalRow, decideApproval, GovernanceError, requeueApproval, revokeApproval } from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { toAuditEventResponse } from '../governance/governance.service.js';
import { toLedgerResponses } from '../governance/ledger-view.js';
import { QueueService } from '../imports/queue.service.js';

const { approvals, agents, auditEvents, externalActionLedger: ledger } = schema;

const NOT_FOUND = 'Richiesta di consenso non trovata.';

/** Ciò che dell'audit serve a dire, per ogni consenso, che cosa è successo dopo l'ultima approvazione. */
interface AfterApproval {
  lastEvaluation: ApprovalEvaluation | null;
  lastRequeuedAt: string | null;
}

const NOTHING_AFTER: AfterApproval = { lastEvaluation: null, lastRequeuedAt: null };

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

  private toResponse(linked: LinkedRow, after: AfterApproval): ApprovalResponse {
    const { approval: row, agentKey, ledgerId } = linked;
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
      ledgerStatus: linked.ledgerStatus as LedgerStatus | null,
      lastEvaluation: after.lastEvaluation,
      lastRequeuedAt: after.lastRequeuedAt,
    };
  }

  /**
   * Dall'audit già scritto, in una sola lettura per tutta la pagina (nessuna lettura per riga): l'ultima decisione del
   * Governor dopo l'ultima approvazione (con il fornitore mancante, se l'esito l'ha registrato subito dopo) e l'ultimo
   * rilancio. «Dopo» si misura sull'ora dell'audit (`clock_timestamp()` del database), non sull'orologio dell'API.
   */
  private async afterApproval(organizationId: string, ids: readonly string[]): Promise<Map<string, AfterApproval>> {
    const result = new Map<string, AfterApproval>();
    if (ids.length === 0) return result;
    const rows = await this.db.execute<{
      approval_id: string;
      outcome: string | null;
      rule_code: string | null;
      evaluated_at: string | Date | null;
      provider_missing: boolean | null;
      requeued_at: string | Date | null;
    }>(sql`
      select a.id as approval_id, d.outcome, d.rule_code, d.created_at as evaluated_at, d.provider_missing, q.requeued_at
      from approvals a
      left join lateral (
        select max(e.created_at) as approved_at from audit_events e
        where e.organization_id = a.organization_id and e.approval_id = a.id and e.kind = 'approval_approved'
      ) ap on true
      left join lateral (
        select e.outcome, e.rule_code, e.created_at,
          exists (
            select 1 from audit_events r
            where r.organization_id = e.organization_id and r.approval_id = e.approval_id and r.kind = 'action_result'
              and r.details->>'status' = 'PROVIDER_NOT_REGISTERED' and r.created_at >= e.created_at
          ) as provider_missing
        from audit_events e
        where e.organization_id = a.organization_id and e.approval_id = a.id and e.kind = 'governor_decision'
          and e.created_at > ap.approved_at
        order by e.created_at desc, e.id desc
        limit 1
      ) d on true
      left join lateral (
        select max(e.created_at) as requeued_at from audit_events e
        where e.organization_id = a.organization_id and e.approval_id = a.id and e.kind = 'approval_requeued'
      ) q on true
      where a.organization_id = ${organizationId} and a.id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
    `);
    for (const row of rows) {
      result.set(row.approval_id, {
        lastEvaluation:
          row.outcome !== null && row.evaluated_at !== null
            ? {
                outcome: row.outcome as DecisionOutcome,
                ruleCode: row.rule_code,
                at: new Date(row.evaluated_at).toISOString(),
                providerNotRegistered: row.provider_missing === true,
              }
            : null,
        lastRequeuedAt: row.requeued_at === null ? null : new Date(row.requeued_at).toISOString(),
      });
    }
    return result;
  }

  private async responses(organizationId: string, rows: readonly LinkedRow[]): Promise<ApprovalResponse[]> {
    const after = await this.afterApproval(organizationId, rows.map((row) => row.approval.id));
    return rows.map((row) => this.toResponse(row, after.get(row.approval.id) ?? NOTHING_AFTER));
  }

  private listQuery() {
    return this.db
      .select({ approval: approvals, agentKey: agents.key, ledgerId: ledger.id, ledgerStatus: ledger.status })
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
