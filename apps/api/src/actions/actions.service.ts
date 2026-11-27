import { Inject, Injectable } from '@nestjs/common';
import {
  type ActionApprovalView,
  type ActionDetailResponse,
  type ActionFacts,
  actionHistory,
  type ActionListQuery,
  actionMatches,
  type ActionResponse,
  type ActionSummary,
  actionVerificationOf,
  type ApprovalStatusValue,
  compareActions,
  composeAction,
  type ListResponse,
  LOGICAL_ACTION_ID_PATTERN,
} from '@iconweave/contracts';
import { findOperation } from '@iconweave/core';
import {
  type LogicalActionApprovalRow,
  type LogicalActionRecord,
  readLedgerRowsByLogicalIds,
  readLogicalActionDetail,
  readLogicalActionRecords,
} from '@iconweave/database';
import { approvalTimeExpired } from '@iconweave/governor';
import { requestVerification } from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { DatabaseService } from '../database/database.service.js';
import { toAuditEventResponse } from '../governance/governance.service.js';
import { type LedgerViewDeps, reconciliationStates, toLedgerResponses } from '../governance/ledger-view.js';
import { QueueService } from '../imports/queue.service.js';

const NOT_FOUND = 'Azione non trovata.';
const iso = (value: string | null): string | null => (value === null ? null : new Date(value).toISOString());

/** I fatti del database più ciò che sanno solo core (lettura o effetto) e governor (consenso scaduto per il tempo). */
export function actionFactsOf(record: LogicalActionRecord, now: Date): ActionFacts {
  const operation = record.operationType === null ? undefined : findOperation(record.operationType);
  return {
    ...record,
    operationKnown: operation !== undefined,
    registryEffect: operation?.effect ?? null,
    approval:
      record.approval === null
        ? null
        : {
            id: record.approval.id,
            status: record.approval.status,
            expiredByTime: record.approval.status === 'APPROVED' && approvalTimeExpired(record.approval, now),
          },
  };
}

function approvalView(row: LogicalActionApprovalRow, now: Date): ActionApprovalView {
  const status = row.status as ApprovalStatusValue;
  const expiresAt = iso(row.expiresAt);
  return {
    id: row.id,
    status,
    expiredByTime: status === 'APPROVED' && approvalTimeExpired({ expiresAt }, now),
    version: row.version,
    requestedAt: new Date(row.requestedAt).toISOString(),
    presentedAt: iso(row.presentedAt),
    decidedAt: iso(row.decidedAt),
    decisionReason: row.decisionReason,
    expiresAt,
    revokedAt: iso(row.revokedAt),
    revocationReason: row.revocationReason,
    consumedAt: iso(row.consumedAt),
    expiredAt: iso(row.expiredAt),
  };
}

/**
 * Azioni logiche viste dal proprietario. Le letture sono quelle di `@iconweave/database` (una istruzione aggregata per
 * tutto l'elenco, la riga del registro e la riconciliazione solo per la pagina), lo stato è `composeAction`, la
 * verifica è `requestVerification` della riconciliazione: nessun fornitore chiamato di qui, nessuna esecuzione.
 */
@Injectable()
export class ActionsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private view(now: Date): LedgerViewDeps {
    return { db: this.db, queue: this.queue, now };
  }

  async list(owner: OwnerContext, query: ActionListQuery): Promise<ListResponse<ActionResponse>> {
    const now = this.clock.now();
    const records = await readLogicalActionRecords(this.db, owner.organizationId);
    const { limit, offset, ...filters } = query;
    const matching = records
      .map((record) => ({ ...composeAction(actionFactsOf(record, now)), startedOn: record.startedOn }))
      .filter((action) => actionMatches(action, filters))
      .sort(compareActions);
    const page = matching.slice(offset, offset + limit).map(({ startedOn: _day, ...action }): ActionSummary => action);
    const ledgerIds = page.filter((action) => action.ledgerId !== null).map((action) => action.logicalActionId);
    const rows = await readLedgerRowsByLogicalIds(this.db, owner.organizationId, ledgerIds);
    const states = await reconciliationStates(this.view(now), owner.organizationId, rows.map((row) => row.entry));
    const items = page.map((action): ActionResponse => ({
      ...action,
      reconciliation: action.ledgerId === null ? null : (states.get(action.ledgerId) ?? null),
    }));
    return { items, total: matching.length, limit, offset };
  }

  async detail(owner: OwnerContext, id: string): Promise<ActionDetailResponse> {
    if (!LOGICAL_ACTION_ID_PATTERN.test(id)) throw notFound(NOT_FOUND);
    const now = this.clock.now();
    const found = await readLogicalActionDetail(this.db, { organizationId: owner.organizationId, logicalActionId: id });
    if (found === null) throw notFound(NOT_FOUND);
    const summary = composeAction(actionFactsOf(found.record, now));
    const [ledger] = found.ledger === null ? [] : await toLedgerResponses(this.view(now), owner.organizationId, [found.ledger]);
    const ledgerResponse = ledger ?? null;
    const approval = found.approval === null ? null : approvalView(found.approval, now);
    const payload = ledgerResponse?.payload ?? (found.approval?.payload as Record<string, unknown> | undefined) ?? null;
    return {
      ...summary,
      reconciliation: ledgerResponse?.reconciliation ?? null,
      payload,
      payloadSource: ledgerResponse !== null ? 'ledger' : found.approval !== null ? 'approval' : null,
      history: actionHistory(found.events.map(toAuditEventResponse)),
      approval,
      ledger: ledgerResponse,
      subject: found.subject,
      verification: actionVerificationOf(ledgerResponse),
    };
  }

  /**
   * Avvio della verifica presso il fornitore. Nessuna riga nel registro ⇒ 409 `ACTION_NOT_EXECUTED`; poi decide la
   * riconciliazione di sempre sotto il lock della riga (non incerta ⇒ `RECONCILIATION_NOT_UNCERTAIN`, già in coda o in
   * corso ⇒ `RECONCILIATION_VERIFICATION_PENDING`; due richieste in corsa ⇒ una sola verifica).
   */
  async reconcile(owner: OwnerContext, id: string): Promise<ActionDetailResponse> {
    const action = await this.detail(owner, id);
    if (action.ledgerId === null) {
      throw new DomainError(
        'ACTION_NOT_EXECUTED',
        "L'azione non è mai arrivata al registro: non c'è un esito presso il fornitore da verificare.",
      );
    }
    const enqueue = await this.queue.readyVerifications();
    await requestVerification(
      this.db,
      { organizationId: owner.organizationId, userId: owner.userId, ledgerId: action.ledgerId },
      enqueue,
    );
    return this.detail(owner, id);
  }
}
