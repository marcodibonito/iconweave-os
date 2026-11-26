import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type ApprovalStatusValue,
  type BankAccountFicLink,
  FIC_PAYMENT_AGENT_KEY,
  FIC_PAYMENT_OPERATION_TYPES,
  FIC_PAYMENT_OPERATIONS,
  FIC_RESOURCE,
  type FicPaymentAccountResponse,
  type FicPaymentAccountsResponse,
  type FicPaymentActionValue,
  type FicPaymentBlockerResponse,
  type FicPaymentOperation,
  type FicPaymentOriginValue,
  type FicWriteConnectionResponse,
  type FicWritePermission,
  type InvoiceDirection,
  type InvoiceDocumentType,
  type InvoicePaymentUpdateCreate,
  type InvoicePaymentUpdateCreateResponse,
  type InvoicePaymentUpdateListQuery,
  type InvoicePaymentUpdateListResponse,
  type InvoicePaymentUpdateResponse,
  invoicePaymentUpdateState,
  type LedgerStatus,
  ficPaymentPayload,
} from '@iconweave/contracts';
import { ficPaymentBlockers, ficPaymentLogicalActionId, maskIban, romeDate } from '@iconweave/core';
import {
  FIC_PAYMENT_UPDATE_ACTIVE_SQL,
  insertInvoicePaymentUpdate,
  readActiveFicPaymentUpdate,
  readFicPaymentAccounts,
  readFicPaymentInstallment,
  readFicPaymentMatch,
  type SQL,
  sql,
} from '@iconweave/database';
import { approvalTimeExpired, evaluate } from '@iconweave/governor';
import { loadContext, proposeApprovalAction } from '@iconweave/integrations';
import { readAfterApproval } from '../approvals/approval-evaluation.js';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const NOT_FOUND = 'Registrazione su Fatture in Cloud non trovata.';
const BANK_NOT_FOUND = 'Conto non trovato.';

type UpdateRow = {
  id: string;
  invoice_id: string;
  invoice_number: string;
  direction: InvoiceDirection;
  document_type: InvoiceDocumentType;
  counterparty_name: string | null;
  invoice_payment_id: string;
  amount: string;
  currency: string;
  due_date: string | null;
  action: FicPaymentActionValue;
  paid_on: string | null;
  fic_payment_account_id: string | null;
  fic_account_ref: string | null;
  account_name: string | null;
  origin: FicPaymentOriginValue;
  payment_match_id: string | null;
  note: string | null;
  fic_document_id: string;
  fic_payment_id: string;
  operation_type: FicPaymentOperation;
  logical_action_id: string;
  approval_id: string;
  payload_hash: string;
  approval_status: ApprovalStatusValue;
  approval_expires_at: string | Date | null;
  approval_presented: boolean;
  ledger_id: string | null;
  ledger_status: LedgerStatus | null;
  ledger_error: string | null;
  ledger_manual: boolean;
  created_by: string;
  created_at: string | Date;
};

const isoOf = (value: string | Date | null): string | null => (value === null ? null : new Date(value).toISOString());

/** Condizione SQL di un gruppo di stati (lo stato preciso lo calcola `invoicePaymentUpdateState`). */
function stateCondition(filter: InvoicePaymentUpdateListQuery['state']): SQL | undefined {
  switch (filter) {
    case 'active':
      return sql.raw(FIC_PAYMENT_UPDATE_ACTIVE_SQL);
    case 'registered':
      return sql`l.status = 'COMPLETED'`;
    case 'uncertain':
      return sql`l.status in ('UNKNOWN', 'RECONCILING')`;
    case 'not_registered':
      return sql`(ap.status in ('REJECTED', 'EXPIRED', 'REVOKED') or l.status in ('FAILED', 'CANCELLED')
        or (ap.status = 'APPROVED' and ap.expires_at is not null and ap.expires_at <= now()))`;
    default:
      return undefined;
  }
}

/**
 * Incassi, pagamenti e storni delle rate su Fatture in Cloud (puntata 58). L'API crea la richiesta e il consenso L2 nella
 * stessa transazione (Governor con la policy riletta dal database); non scrive mai su Fatture in Cloud: scrive il worker,
 * dal Tool Gateway, dopo l'approvazione. La rata locale cambia solo quando Fatture in Cloud conferma (trigger della 0056).
 */
@Injectable()
export class FicPaymentsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  // --- creazione ----------------------------------------------------------------------------------------------------

  async create(owner: OwnerContext, input: InvoicePaymentUpdateCreate): Promise<InvoicePaymentUpdateCreateResponse> {
    const org = owner.organizationId;
    const now = this.clock.now();
    const outcome = await this.db.transaction(async (tx) => {
      const installment = await readFicPaymentInstallment(tx, org, input.invoicePaymentId, { forUpdate: true });
      if (!installment) throw invalidReference('invoicePaymentId', 'Rata non trovata.');
      const active = await readActiveFicPaymentUpdate(tx, org, installment.id);
      if (active) {
        throw new DomainError(
          'FIC_PAYMENT_PENDING',
          'La rata ha già una registrazione in attesa del consenso o in scrittura.',
          'invoicePaymentId',
          undefined,
          undefined,
          { updateId: active.id, approvalId: active.approvalId },
        );
      }
      const extra: FicPaymentBlockerResponse[] = [];
      if (installment.ficPaymentId === null) {
        extra.push({ code: 'DOCUMENT_MISSING', field: 'invoicePaymentId', message: 'La rata non ha un identificativo di Fatture in Cloud: reimporta le fatture.' });
      }
      const origin: FicPaymentOriginValue = input.paymentMatchId ? 'match' : 'manual';
      let paidOn: string | null = input.paidOn ?? null;
      let accountId: string | null = input.ficPaymentAccountId ?? null;
      let matchAllocated: string | null = null;
      if (input.paymentMatchId) {
        const match = await readFicPaymentMatch(tx, org, input.paymentMatchId, installment.id);
        if (!match) throw invalidReference('paymentMatchId', 'Abbinamento non trovato.');
        matchAllocated = match.allocated;
        if (match.status !== 'confirmed' || match.allocated === '0.00') {
          extra.push({ code: 'MATCH_NOT_CONFIRMED', field: 'paymentMatchId', message: 'L’abbinamento è annullato o non riguarda questa rata.' });
        } else if (match.ficPaymentAccountIds.includes(null)) {
          extra.push({
            code: 'MATCH_ACCOUNT_NOT_LINKED',
            field: 'paymentMatchId',
            message: 'Il conto del movimento non è collegato a un conto di Fatture in Cloud: collegalo dalla scheda del conto.',
          });
        } else if (match.ficPaymentAccountIds.length > 1) {
          extra.push({
            code: 'MATCH_ACCOUNTS_DIFFERENT',
            field: 'paymentMatchId',
            message: 'I movimenti dell’abbinamento sono su conti di Fatture in Cloud diversi: registra la rata a mano dalla fattura.',
          });
        }
        paidOn = match.bookingDate;
        accountId = match.ficPaymentAccountIds.length === 1 ? (match.ficPaymentAccountIds[0] ?? null) : null;
      }
      let account: { id: string; ficAccountId: string } | null = null;
      if (accountId) {
        const [row] = await tx.execute<{ id: string; fic_account_id: string; missing: boolean }>(sql`
          select id, fic_account_id, (missing_since is not null) as missing from fic_payment_accounts
          where organization_id = ${org} and id = ${accountId}`);
        if (!row) {
          if (origin === 'manual') throw invalidReference('ficPaymentAccountId', 'Conto di Fatture in Cloud non trovato.');
        } else if (row.missing) {
          extra.push({
            code: 'ACCOUNT_MISSING',
            field: 'ficPaymentAccountId',
            message: 'Il conto non è più presente in Fatture in Cloud: scegline un altro o reimporta.',
          });
        } else {
          account = { id: row.id, ficAccountId: row.fic_account_id };
        }
      }
      // Con un abbinamento il conto mancante l'ha già detto il blocco dell'abbinamento; un conto non più presente il suo.
      const accountExplained = extra.some((item) => item.field === 'paymentMatchId' || item.code === 'ACCOUNT_MISSING');
      const blockers: FicPaymentBlockerResponse[] = [
        ...extra,
        ...ficPaymentBlockers({
          installment: {
            status: installment.status,
            removed: installment.removed,
            documentMissing: installment.documentMissing,
            documentReversed: installment.documentReversed,
            amount: installment.amount,
            allocated: installment.allocated,
            issueDate: installment.issueDate,
          },
          action: input.action,
          origin,
          paidOn,
          hasAccount: accountId !== null || accountExplained,
          today: romeDate(now),
          matchAllocated,
        }),
      ];
      const [first] = blockers;
      if (first) throw new DomainError('FIC_PAYMENT_NOT_ALLOWED', first.message, first.field, undefined, undefined, { blockers });
      const id = randomUUID();
      const direction = installment.direction;
      const operationType = FIC_PAYMENT_OPERATIONS[direction];
      const payload = ficPaymentPayload({
        documentId: installment.ficDocumentId as string,
        paymentId: installment.ficPaymentId as string,
        action: input.action,
        amount: installment.amount,
        dueDate: installment.dueDate,
        paidDate: input.action === 'paid' ? paidOn : null,
        paymentAccountId: input.action === 'paid' ? (account?.ficAccountId ?? null) : null,
      });
      const proposal = await proposeApprovalAction(
        tx,
        org,
        {
          organizationId: org,
          agentKey: FIC_PAYMENT_AGENT_KEY,
          logicalActionId: ficPaymentLogicalActionId(id),
          operationType,
          payload: { ...payload },
          maxCostCents: 0,
        },
        now,
      );
      if (proposal.status === 'DENIED') return { kind: 'denied' as const, ruleCode: proposal.decision.ruleCode, reason: proposal.decision.reason };
      if (proposal.status !== 'APPROVAL_REQUIRED' || !proposal.created) throw new Error('Richiesta di consenso non creata per una registrazione nuova');
      await insertInvoicePaymentUpdate(tx, {
        id,
        organizationId: org,
        invoiceId: installment.invoiceId,
        invoicePaymentId: installment.id,
        direction,
        action: input.action,
        paidOn: input.action === 'paid' ? paidOn : null,
        ficPaymentAccountId: input.action === 'paid' ? (account?.id ?? null) : null,
        ficAccountRef: input.action === 'paid' ? (account?.ficAccountId ?? null) : null,
        origin,
        paymentMatchId: input.paymentMatchId ?? null,
        note: input.note && input.note !== '' ? input.note : null,
        ficDocumentId: installment.ficDocumentId as string,
        ficPaymentId: installment.ficPaymentId as string,
        amount: installment.amount,
        currency: installment.currency,
        dueDate: installment.dueDate,
        approvalId: proposal.approval.id,
        payloadHash: proposal.approval.payloadHash,
        createdBy: owner.userId,
      });
      return { kind: 'created' as const, id, approvalId: proposal.approval.id };
    });
    if (outcome.kind === 'denied') {
      throw new DomainError('FIC_PAYMENT_DENIED', deniedMessage(outcome.ruleCode, outcome.reason), undefined, undefined, outcome.ruleCode);
    }
    return { update: await this.get(owner, outcome.id), approvalId: outcome.approvalId };
  }

  // --- lettura ------------------------------------------------------------------------------------------------------

  private async rows(organizationId: string, where: SQL, page?: { limit: number; offset: number }): Promise<UpdateRow[]> {
    const rows = await this.db.execute<UpdateRow>(sql`
      select u.id, u.invoice_id, i.number as invoice_number, u.direction, i.document_type,
        coalesce(c.name, s.name) as counterparty_name, u.invoice_payment_id, u.amount::text as amount, u.currency,
        u.due_date::text as due_date, u.action, u.paid_on::text as paid_on, u.fic_payment_account_id, u.fic_account_ref,
        fa.name as account_name, u.origin, u.payment_match_id, u.note, u.fic_document_id, u.fic_payment_id, u.operation_type,
        u.logical_action_id, u.approval_id, u.payload_hash, ap.status as approval_status, ap.expires_at as approval_expires_at,
        (ap.presented_at is not null) as approval_presented,
        l.id as ledger_id, l.status as ledger_status, l.last_error as ledger_error, (l.reconciled_by is not null) as ledger_manual,
        u.created_by, u.created_at
      from invoice_payment_updates u
      join invoices i on i.organization_id = u.organization_id and i.id = u.invoice_id
      join approvals ap on ap.organization_id = u.organization_id and ap.id = u.approval_id
      left join external_action_ledger l on l.organization_id = u.organization_id and l.approval_id = u.approval_id
      left join clients c on c.organization_id = i.organization_id and c.id = i.client_id
      left join suppliers s on s.organization_id = i.organization_id and s.id = i.supplier_id
      left join fic_payment_accounts fa on fa.organization_id = u.organization_id and fa.id = u.fic_payment_account_id
      where u.organization_id = ${organizationId} and ${where}
      order by u.created_at desc, u.id desc
      ${page ? sql`limit ${page.limit} offset ${page.offset}` : sql``}`);
    return [...rows];
  }

  private async responses(organizationId: string, rows: readonly UpdateRow[]): Promise<InvoicePaymentUpdateResponse[]> {
    const after = await readAfterApproval(this.db, organizationId, rows.map((row) => row.approval_id));
    const now = this.clock.now();
    return rows.map((row) => {
      const evaluation = after.get(row.approval_id);
      const expiresAt = isoOf(row.approval_expires_at);
      return {
        id: row.id,
        invoiceId: row.invoice_id,
        invoiceNumber: row.invoice_number,
        direction: row.direction,
        documentType: row.document_type,
        counterpartyName: row.counterparty_name,
        invoicePaymentId: row.invoice_payment_id,
        amount: row.amount,
        currency: row.currency.trim(),
        dueDate: row.due_date,
        action: row.action,
        paidOn: row.paid_on,
        ficPaymentAccount:
          row.fic_payment_account_id && row.fic_account_ref
            ? { id: row.fic_payment_account_id, ficAccountId: row.fic_account_ref, name: row.account_name ?? `Conto ${row.fic_account_ref}` }
            : null,
        origin: row.origin,
        paymentMatchId: row.payment_match_id,
        note: row.note,
        ficDocumentId: row.fic_document_id,
        ficPaymentId: row.fic_payment_id,
        operationType: row.operation_type,
        logicalActionId: row.logical_action_id,
        approvalId: row.approval_id,
        payloadHash: row.payload_hash,
        approvalStatus: row.approval_status,
        approvalExpiresAt: expiresAt,
        ledgerId: row.ledger_id,
        ledgerStatus: row.ledger_status,
        state: invoicePaymentUpdateState({
          approvalStatus: row.approval_status,
          approvalQueued: row.approval_status === 'PENDING' && row.approval_presented !== true,
          expiredByTime: row.approval_status === 'APPROVED' && approvalTimeExpired({ expiresAt }, now),
          ledgerStatus: row.ledger_status,
          ledgerManual: row.ledger_manual === true,
          ledgerError: row.ledger_error,
          lastEvaluation: evaluation?.lastEvaluation ?? null,
          lastRequeuedAt: evaluation?.lastRequeuedAt ?? null,
        }),
        createdAt: isoOf(row.created_at) as string,
        createdBy: row.created_by,
      };
    });
  }

  async list(owner: OwnerContext, query: InvoicePaymentUpdateListQuery): Promise<InvoicePaymentUpdateListResponse> {
    const conditions: SQL[] = [sql`true`];
    if (query.invoiceId) conditions.push(sql`u.invoice_id = ${query.invoiceId}`);
    if (query.invoicePaymentId) conditions.push(sql`u.invoice_payment_id = ${query.invoicePaymentId}`);
    if (query.approvalId) conditions.push(sql`u.approval_id = ${query.approvalId}`);
    if (query.paymentMatchId) conditions.push(sql`u.payment_match_id = ${query.paymentMatchId}`);
    if (query.q) {
      const pattern = `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      conditions.push(sql`(i.number ilike ${pattern} or coalesce(c.name, s.name, '') ilike ${pattern})`);
    }
    const state = stateCondition(query.state);
    if (state) conditions.push(state);
    const where = sql.join(conditions, sql` and `);
    const [count] = await this.db.execute<{ n: number }>(sql`
      select count(*)::int as n from invoice_payment_updates u
      join invoices i on i.organization_id = u.organization_id and i.id = u.invoice_id
      join approvals ap on ap.organization_id = u.organization_id and ap.id = u.approval_id
      left join external_action_ledger l on l.organization_id = u.organization_id and l.approval_id = u.approval_id
      left join clients c on c.organization_id = i.organization_id and c.id = i.client_id
      left join suppliers s on s.organization_id = i.organization_id and s.id = i.supplier_id
      where u.organization_id = ${owner.organizationId} and ${where}`);
    const rows = await this.rows(owner.organizationId, where, { limit: query.limit, offset: query.offset });
    return { items: await this.responses(owner.organizationId, rows), total: count?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  async get(owner: OwnerContext, id: string): Promise<InvoicePaymentUpdateResponse> {
    if (!isUuid(id)) throw notFound(NOT_FOUND);
    const rows = await this.rows(owner.organizationId, sql`u.id = ${id}`);
    const [response] = await this.responses(owner.organizationId, rows);
    if (!response) throw notFound(NOT_FOUND);
    return response;
  }

  // --- conti di Fatture in Cloud ------------------------------------------------------------------------------------

  async paymentAccounts(owner: OwnerContext): Promise<FicPaymentAccountsResponse> {
    const org = owner.organizationId;
    const accounts = await readFicPaymentAccounts(this.db, org);
    const banks = await this.db.execute<{ id: string; kind: string; name: string; iban: string | null; fic_payment_account_id: string | null }>(sql`
      select id, kind, name, iban, fic_payment_account_id from bank_accounts where organization_id = ${org} order by name, id`);
    const [read] = await this.db.execute<{ at: string | null }>(sql`
      select max(seen_at)::text as at from fic_payment_accounts where organization_id = ${org}`);
    const linkedTo = (accountId: string) => banks.filter((bank) => bank.fic_payment_account_id === accountId).map((bank) => bank.id);
    const response: FicPaymentAccountResponse[] = accounts.map((account) => {
      const proposed =
        account.missingSince !== null
          ? []
          : banks
              .filter((bank) => bank.fic_payment_account_id === null)
              .filter((bank) =>
                bank.kind === 'paypal'
                  ? /paypal/i.test(account.name) || account.type === 'paypal'
                  : account.iban !== null && bank.iban !== null && bank.iban === account.iban,
              )
              .map((bank) => bank.id);
      return {
        id: account.id,
        ficAccountId: account.ficAccountId,
        name: account.name,
        type: account.type,
        ibanMasked: account.iban ? maskIban(account.iban) : null,
        missingSince: account.missingSince ? new Date(account.missingSince).toISOString() : null,
        seenAt: new Date(account.seenAt).toISOString(),
        linkedBankAccountIds: linkedTo(account.id),
        proposedBankAccountIds: proposed,
      };
    });
    return { accounts: response, readAt: read?.at ? new Date(read.at).toISOString() : null };
  }

  /** Collega (o scollega, con `null`) un conto di Iconweave OS a un conto di Fatture in Cloud. */
  async linkBankAccount(owner: OwnerContext, bankAccountId: string, input: BankAccountFicLink): Promise<FicPaymentAccountsResponse> {
    if (!isUuid(bankAccountId)) throw notFound(BANK_NOT_FOUND);
    const org = owner.organizationId;
    await this.db.transaction(async (tx) => {
      const [bank] = await tx.execute<{ id: string }>(sql`
        select id from bank_accounts where organization_id = ${org} and id = ${bankAccountId} for update`);
      if (!bank) throw notFound(BANK_NOT_FOUND);
      if (input.ficPaymentAccountId) {
        const [account] = await tx.execute<{ missing: boolean }>(sql`
          select (missing_since is not null) as missing from fic_payment_accounts where organization_id = ${org} and id = ${input.ficPaymentAccountId}`);
        if (!account) throw invalidReference('ficPaymentAccountId', 'Conto di Fatture in Cloud non trovato.');
        if (account.missing) {
          throw new DomainError('DATA_INVALID', 'Il conto non è più presente in Fatture in Cloud: scegline un altro.', 'ficPaymentAccountId');
        }
      }
      await tx.execute(sql`
        update bank_accounts set fic_payment_account_id = ${input.ficPaymentAccountId}, updated_at = ${this.clock.now().toISOString()}
        where organization_id = ${org} and id = ${bankAccountId}`);
    });
    return this.paymentAccounts(owner);
  }

  // --- stato del collegamento di scrittura --------------------------------------------------------------------------

  private permission(organizationId: string, operationType: FicPaymentOperation, context: Awaited<ReturnType<typeof loadContext>>): FicWritePermission {
    const decision = evaluate({
      action: {
        organizationId,
        agentKey: FIC_PAYMENT_AGENT_KEY,
        logicalActionId: 'fic-payment-check',
        operationType,
        payload: { ...ficPaymentPayload({ documentId: '1', paymentId: '1', action: 'reversed', amount: '1.00', dueDate: null, paidDate: null, paymentAccountId: null }) },
        maxCostCents: 0,
      },
      organizationId,
      ...context,
      now: this.clock.now(),
    });
    return {
      operationType,
      agentKey: FIC_PAYMENT_AGENT_KEY,
      allowed: decision.outcome === 'REQUIRE_APPROVAL',
      ruleCode: decision.ruleCode,
      reason: decision.reason,
    };
  }

  async writeConnection(owner: OwnerContext): Promise<FicWriteConnectionResponse> {
    const org = owner.organizationId;
    const context = await loadContext(this.db, org, FIC_PAYMENT_AGENT_KEY);
    const permissions = FIC_PAYMENT_OPERATION_TYPES.map((operationType) => this.permission(org, operationType, context));
    const types = sql.join(
      FIC_PAYMENT_OPERATION_TYPES.map((type) => sql`${type}`),
      sql`, `,
    );
    // Il worker dice se ha il collegamento solo quando una scrittura approvata lo raggiunge: fornitore non registrato
    // (audit) oppure una riga del registro (fornitore registrato).
    const [last] = await this.db.execute<{ at: string | Date; configured: boolean }>(sql`
      (select e.created_at as at, false as configured from audit_events e
        where e.organization_id = ${org} and e.kind = 'action_result'
          and e.operation_type in (${types}) and e.details->>'status' = 'PROVIDER_NOT_REGISTERED'
        order by e.created_at desc limit 1)
      union all
      (select l.created_at as at, true as configured from external_action_ledger l
        where l.organization_id = ${org} and l.operation_type in (${types})
        order by l.created_at desc limit 1)
      order by at desc limit 1`);
    const [counts] = await this.db.execute<{ fic: number; linked: number; banks: number }>(sql`
      select
        (select count(*)::int from fic_payment_accounts where organization_id = ${org} and missing_since is null) as fic,
        (select count(*)::int from bank_accounts where organization_id = ${org} and fic_payment_account_id is not null) as linked,
        (select count(*)::int from bank_accounts where organization_id = ${org}) as banks`);
    return {
      resource: FIC_RESOURCE,
      configured: last ? (last.configured ? 'yes' : 'no') : 'unknown',
      configuredAt: last ? isoOf(last.at) : null,
      permissions,
      ficAccounts: counts?.fic ?? 0,
      linkedBankAccounts: counts?.linked ?? 0,
      bankAccounts: counts?.banks ?? 0,
    };
  }
}

/** Il rifiuto del Governor in parole (il codice resta in `ruleCode`). */
function deniedMessage(ruleCode: string, reason: string): string {
  if (ruleCode === 'CAPABILITY_MISSING') {
    return `Registrazione non permessa: il CFO non ha la capability L2 sulla risorsa ${FIC_RESOURCE}. Concedila da Impostazioni › Agenti e permessi. Nessuna richiesta preparata.`;
  }
  return `Registrazione non permessa dal Governor (${ruleCode}): ${reason} Nessuna richiesta preparata.`;
}
