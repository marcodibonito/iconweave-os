import { Inject, Injectable } from '@nestjs/common';
import type {
  InstallmentMatchSituation,
  ListResponse,
  MovementMatchSituation,
  PaymentMatchCancel,
  PaymentMatchCreate,
  PaymentMatchDiscard,
  PaymentMatchDiscardResponse,
  PaymentMatchInstallmentQuery,
  PaymentMatchInstallmentView,
  PaymentMatchListQuery,
  PaymentMatchProposalListResponse,
  PaymentMatchProposalQuery,
  PaymentMatchResponse,
  PaymentMatchSummaryResponse,
} from '@iconweave/contracts';
import {
  addDays,
  allocationBlockers,
  amountToCents,
  centsToAmount,
  checkPaymentMatch,
  daysApart,
  installmentReferenceDate,
  PAYMENT_MATCH_AMBIGUITY_MARGIN,
  PAYMENT_MATCH_CANDIDATE_LIMIT,
  PAYMENT_MATCH_MAX_DAYS,
  type PaymentMatchAllocationInput,
  type PaymentMatchInvalidReason,
  proposePaymentMatches,
} from '@iconweave/core';
import {
  cancelPaymentMatch,
  countPaymentMatchInstallments,
  insertPaymentMatch,
  insertPaymentMatchDiscard,
  lockPaymentMatches,
  type PaymentMatchExecutor,
  type PaymentMatchInstallmentRow,
  type PaymentMatchMovementRow,
  readPaymentMatchAllocations,
  readPaymentMatchDiscardKeys,
  readPaymentMatchHeads,
  readPaymentMatchInstallments,
  readPaymentMatchMovements,
  readPaymentMatchPage,
  readPaymentMatchSummary,
  sql,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isUuid, iso } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { installmentView, movementView } from './payment-match-views.js';

// Riconciliazione delle rate delle fatture con i movimenti di banca e PayPal (puntata 57). Il codice propone gli
// abbinamenti (regola pura di core) e li ordina; la conferma è sempre del proprietario. Le scritture passano una alla
// volta per azienda (lock consultivo, lo stesso del guardiano del database), così due conferme in corsa sullo stesso
// movimento o sulla stessa rata non superano i limiti. Nessuna scrittura su Fatture in Cloud, nessun audit (come i
// giroconti). Controparti e causali sono dati: mai nei log.

const MATCH_NOT_FOUND = 'Abbinamento non trovato.';
const TRANSACTION_NOT_FOUND = 'Movimento non trovato.';
const INSTALLMENT_NOT_FOUND = 'Rata non trovata.';

/** Motivi che riguardano la rata (il campo dell'errore è la rata); gli altri riguardano il movimento. */
const INSTALLMENT_REASONS: ReadonlySet<PaymentMatchInvalidReason> = new Set(['INSTALLMENT_REMOVED', 'INSTALLMENT_REVERSED', 'CURRENCY_MISMATCH']);

@Injectable()
export class PaymentMatchesService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /**
   * Proposte: per i movimenti lordi fuori dai giroconti con qualcosa ancora da assegnare (nel conto e nel periodo
   * chiesti) e le rate aperte del verso chiesto, entro `PAYMENT_MATCH_MAX_DAYS` giorni. Il database legge al più
   * `PAYMENT_MATCH_CANDIDATE_LIMIT` movimenti e rate (oltre lo dice `truncated`); la regola di core le abbina, le
   * ordina e segna le ambigue; la pagina si taglia dopo. Mai le proposte scartate.
   */
  async proposals(owner: OwnerContext, query: PaymentMatchProposalQuery): Promise<PaymentMatchProposalListResponse> {
    const base = { limit: query.limit, offset: query.offset, maxDays: PAYMENT_MATCH_MAX_DAYS, ambiguityMargin: PAYMENT_MATCH_AMBIGUITY_MARGIN };
    if (query.accountId !== undefined && !isUuid(query.accountId)) return { ...base, items: [], total: 0, truncated: false };
    const org = owner.organizationId;
    const movements = await readPaymentMatchMovements(this.db, org, {
      onlyOpen: true,
      ...(query.accountId ? { accountId: query.accountId } : {}),
      ...(query.from ? { from: query.from } : {}),
      ...(query.to ? { to: query.to } : {}),
      limit: PAYMENT_MATCH_CANDIDATE_LIMIT + 1,
    });
    const installments = await readPaymentMatchInstallments(this.db, org, {
      onlyOpen: true,
      ...(query.direction ? { direction: query.direction } : {}),
      ...(query.from ? { referenceFrom: addDays(query.from, -PAYMENT_MATCH_MAX_DAYS) } : {}),
      ...(query.to ? { referenceTo: addDays(query.to, PAYMENT_MATCH_MAX_DAYS) } : {}),
      limit: PAYMENT_MATCH_CANDIDATE_LIMIT + 1,
    });
    const discarded = await readPaymentMatchDiscardKeys(this.db, org);
    const truncatedRead = movements.length > PAYMENT_MATCH_CANDIDATE_LIMIT || installments.length > PAYMENT_MATCH_CANDIDATE_LIMIT;
    const movementRows = movements.slice(0, PAYMENT_MATCH_CANDIDATE_LIMIT);
    const installmentRows = installments.slice(0, PAYMENT_MATCH_CANDIDATE_LIMIT);
    const byMovement = new Map(movementRows.map((row) => [row.id, row]));
    const byInstallment = new Map(installmentRows.map((row) => [row.id, row]));
    const { proposals, truncated } = proposePaymentMatches(movementRows, installmentRows, { discarded });
    return {
      ...base,
      items: proposals.slice(query.offset, query.offset + query.limit).map((proposal) => ({
        key: proposal.key,
        kind: proposal.kind,
        movement: movementView(byMovement.get(proposal.movement.id) as PaymentMatchMovementRow),
        lines: proposal.lines.map((line) => ({
          installment: installmentView(byInstallment.get(line.installment.id) as PaymentMatchInstallmentRow),
          amount: line.amount,
          daysApart: line.daysApart,
          dateBasis: line.dateBasis,
        })),
        currency: proposal.currency,
        amount: proposal.amount,
        daysApart: proposal.daysApart,
        score: proposal.score,
        scoreReasons: proposal.scoreReasons,
        ambiguous: proposal.ambiguous,
      })),
      total: proposals.length,
      truncated: truncated || truncatedRead,
    };
  }

  /** Abbinamenti registrati (confermati e annullati), dal più recente. */
  async list(owner: OwnerContext, query: PaymentMatchListQuery): Promise<ListResponse<PaymentMatchResponse>> {
    if (query.accountId !== undefined && !isUuid(query.accountId)) return { items: [], total: 0, limit: query.limit, offset: query.offset };
    const page = await readPaymentMatchPage(this.db, owner.organizationId, {
      ...(query.status ? { status: query.status } : {}),
      ...(query.direction ? { direction: query.direction } : {}),
      ...(query.accountId ? { accountId: query.accountId } : {}),
      limit: query.limit,
      offset: query.offset,
    });
    return { items: await this.readMatches(this.db, owner.organizationId, page.ids), total: page.total, limit: query.limit, offset: query.offset };
  }

  /** Abbinamenti per id, nell'ordine dato, con le assegnazioni, i movimenti e le rate. */
  private async readMatches(executor: PaymentMatchExecutor, org: string, ids: readonly string[]): Promise<PaymentMatchResponse[]> {
    if (ids.length === 0) return [];
    const heads = new Map((await readPaymentMatchHeads(executor, org, ids)).map((row) => [row.id, row]));
    const allocations = await readPaymentMatchAllocations(executor, org, { matchIds: ids });
    const movements = new Map(
      (await readPaymentMatchMovements(executor, org, { ids: [...new Set(allocations.map((a) => a.bankTransactionId))] })).map((row) => [row.id, row]),
    );
    const installments = new Map(
      (await readPaymentMatchInstallments(executor, org, { ids: [...new Set(allocations.map((a) => a.invoicePaymentId))] })).map((row) => [row.id, row]),
    );
    return ids.flatMap((id) => {
      const head = heads.get(id);
      if (!head) return [];
      const own = allocations.filter((allocation) => allocation.matchId === id);
      const lines = own.flatMap((allocation) => {
        const movement = movements.get(allocation.bankTransactionId);
        const installment = installments.get(allocation.invoicePaymentId);
        return movement && installment
          ? [{ id: allocation.id, amount: allocation.amount, currency: allocation.currency, movement: movementView(movement), installment: installmentView(installment) }]
          : [];
      });
      return [
        {
          id: head.id,
          status: head.status,
          direction: lines[0]?.installment.direction ?? 'issued',
          note: head.note,
          confirmedAt: iso(head.confirmed_at),
          cancelledAt: head.cancelled_at ? iso(head.cancelled_at) : null,
          cancelReason: head.cancel_reason,
          allocations: lines,
        },
      ];
    });
  }

  async get(owner: OwnerContext, id: string): Promise<PaymentMatchResponse> {
    if (!isUuid(id)) throw notFound(MATCH_NOT_FOUND);
    const [found] = await this.readMatches(this.db, owner.organizationId, [id]);
    if (!found) throw notFound(MATCH_NOT_FOUND);
    return found;
  }

  async summary(owner: OwnerContext): Promise<PaymentMatchSummaryResponse> {
    const summary = await readPaymentMatchSummary(this.db, owner.organizationId);
    return {
      installments: summary.installments.map((row) => ({
        direction: row.direction,
        situation: row.situation as InstallmentMatchSituation,
        currency: row.currency,
        count: row.count,
        amount: centsToAmount(amountToCents(row.amount)),
        allocated: centsToAmount(amountToCents(row.allocated)),
      })),
      movements: summary.movements.map((row) => ({
        direction: row.direction,
        situation: row.situation as MovementMatchSituation,
        count: row.count,
        amount: centsToAmount(amountToCents(row.amount)),
      })),
      confirmedMatches: summary.confirmedMatches,
    };
  }

  /**
   * Rate per situazione. Con `transactionId`: le sole rate ancora da abbinare che si possono abbinare a quel movimento
   * (verso e valuta), dalla più vicina per data, per l'abbinamento a mano; movimento assente o di un'altra azienda ⇒ 404.
   */
  async installments(owner: OwnerContext, query: PaymentMatchInstallmentQuery): Promise<ListResponse<PaymentMatchInstallmentView>> {
    const org = owner.organizationId;
    const page = { limit: query.limit, offset: query.offset };
    if (query.transactionId === undefined) {
      const filter = {
        ...(query.situation ? { situation: query.situation } : {}),
        ...(query.direction ? { direction: query.direction } : {}),
        ...(query.q ? { q: query.q } : {}),
      };
      const total = await countPaymentMatchInstallments(this.db, org, filter);
      const rows = await readPaymentMatchInstallments(this.db, org, { ...filter, limit: query.limit, offset: query.offset });
      return { items: rows.map(installmentView), total, ...page };
    }
    if (!isUuid(query.transactionId)) throw notFound(TRANSACTION_NOT_FOUND);
    const [movement] = await readPaymentMatchMovements(this.db, org, { ids: [query.transactionId] });
    if (!movement) throw notFound(TRANSACTION_NOT_FOUND);
    const candidates = await readPaymentMatchInstallments(this.db, org, {
      onlyOpen: true,
      ...(query.direction ? { direction: query.direction } : {}),
      ...(query.q ? { q: query.q } : {}),
      limit: PAYMENT_MATCH_CANDIDATE_LIMIT,
    });
    const distance = (row: PaymentMatchInstallmentRow) => {
      const reference = installmentReferenceDate(row);
      return reference === null ? Number.MAX_SAFE_INTEGER : daysApart(movement.bookingDate, reference.date);
    };
    const usable = candidates
      .filter((row) => allocationBlockers(movement, row).length === 0)
      .filter((row) => query.situation === undefined || installmentView(row).situation === query.situation)
      .map((row) => ({ row, days: distance(row) }))
      .sort((a, b) => a.days - b.days || (a.row.invoiceNumber < b.row.invoiceNumber ? -1 : a.row.invoiceNumber > b.row.invoiceNumber ? 1 : 0));
    return { items: usable.slice(query.offset, query.offset + query.limit).map(({ row }) => installmentView(row)), total: usable.length, ...page };
  }

  /**
   * Conferma del proprietario (una proposta o una scelta a mano). Sotto il lock della riconciliazione: movimenti e rate
   * letti (assenti o di un'altra azienda ⇒ 404), controllati con `checkPaymentMatch` di core (coppie non ammesse ⇒ 422
   * `PAYMENT_MATCH_INVALID`, importo oltre il totale ⇒ 422 `PAYMENT_MATCH_AMOUNT_TOO_HIGH`, oltre il residuo ⇒ 409
   * `PAYMENT_MATCH_RESIDUAL_EXCEEDED`), poi scritti; il database ricontrolla tutto.
   */
  async create(owner: OwnerContext, input: PaymentMatchCreate): Promise<PaymentMatchResponse> {
    const org = owner.organizationId;
    input.allocations.forEach((allocation, index) => {
      if (!isUuid(allocation.bankTransactionId)) throw new DomainError('NOT_FOUND', TRANSACTION_NOT_FOUND, `allocations.${index}.bankTransactionId`);
      if (!isUuid(allocation.invoicePaymentId)) throw new DomainError('NOT_FOUND', INSTALLMENT_NOT_FOUND, `allocations.${index}.invoicePaymentId`);
    });
    const id = await this.db.transaction(async (tx) => {
      await lockPaymentMatches(tx, org);
      const movementIds = [...new Set(input.allocations.map((a) => a.bankTransactionId))];
      const installmentIds = [...new Set(input.allocations.map((a) => a.invoicePaymentId))];
      const movements = new Map((await readPaymentMatchMovements(tx, org, { ids: movementIds, lock: true })).map((row) => [row.id, row]));
      const installments = new Map((await readPaymentMatchInstallments(tx, org, { ids: installmentIds, lock: true })).map((row) => [row.id, row]));
      const checked: PaymentMatchAllocationInput[] = input.allocations.map((allocation, index) => {
        const movement = movements.get(allocation.bankTransactionId);
        if (!movement) throw new DomainError('NOT_FOUND', TRANSACTION_NOT_FOUND, `allocations.${index}.bankTransactionId`);
        const installment = installments.get(allocation.invoicePaymentId);
        if (!installment) throw new DomainError('NOT_FOUND', INSTALLMENT_NOT_FOUND, `allocations.${index}.invoicePaymentId`);
        return { movement, installment, amountCents: amountToCents(allocation.amount) };
      });
      const issues = checkPaymentMatch(checked);
      const invalid = issues.filter((issue) => issue.kind === 'invalid');
      if (invalid.length > 0) {
        const first = invalid[0];
        const reasons = [...new Set(invalid.map((issue) => issue.reason).filter((reason) => reason !== null))];
        const field =
          first?.index === null || first?.index === undefined
            ? 'allocations'
            : `allocations.${first.index}.${first.reason !== null && INSTALLMENT_REASONS.has(first.reason) ? 'invoicePaymentId' : 'bankTransactionId'}`;
        throw new DomainError(
          'PAYMENT_MATCH_INVALID',
          'Il movimento e le rate scelti non si possono abbinare: servono un movimento con più rate o più movimenti con una rata, nel verso e nella valuta della fattura, senza commissioni né giroconti.',
          field,
          undefined,
          undefined,
          { reasons },
        );
      }
      const amountIssue = issues.find((issue) => issue.kind === 'amount_too_high') ?? issues.find((issue) => issue.kind === 'residual_exceeded');
      if (amountIssue) {
        const tooHigh = amountIssue.kind === 'amount_too_high';
        const what = amountIssue.limit === 'movement' ? 'del movimento' : 'della rata';
        throw new DomainError(
          tooHigh ? 'PAYMENT_MATCH_AMOUNT_TOO_HIGH' : 'PAYMENT_MATCH_RESIDUAL_EXCEEDED',
          tooHigh ? `L’importo supera il totale ${what} (al più ${amountIssue.available}).` : `L’importo supera quanto resta ${what} (resta ${amountIssue.available}).`,
          `allocations.${amountIssue.index ?? 0}.amount`,
          undefined,
          undefined,
          { limit: amountIssue.limit, available: amountIssue.available },
        );
      }
      return insertPaymentMatch(tx, {
        organizationId: org,
        confirmedBy: owner.userId,
        note: input.note,
        allocations: checked.map(({ movement, installment, amountCents }) => ({
          bankTransactionId: movement.id,
          invoicePaymentId: installment.id,
          amount: centsToAmount(amountCents),
          currency: installment.currency,
        })),
      });
    });
    return this.get(owner, id);
  }

  /** La proposta non è giusta: si ricorda con il motivo e non torna (una volta per proposta). */
  async discard(owner: OwnerContext, input: PaymentMatchDiscard): Promise<PaymentMatchDiscardResponse> {
    const org = owner.organizationId;
    if (!isUuid(input.bankTransactionId)) throw new DomainError('NOT_FOUND', TRANSACTION_NOT_FOUND, 'bankTransactionId');
    input.invoicePaymentIds.forEach((id, index) => {
      if (!isUuid(id)) throw new DomainError('NOT_FOUND', INSTALLMENT_NOT_FOUND, `invoicePaymentIds.${index}`);
    });
    const ids = [...input.invoicePaymentIds].sort();
    const id = await this.db.transaction(async (tx) => {
      await lockPaymentMatches(tx, org);
      const [movement] = await readPaymentMatchMovements(tx, org, { ids: [input.bankTransactionId] });
      if (!movement) throw new DomainError('NOT_FOUND', TRANSACTION_NOT_FOUND, 'bankTransactionId');
      const found = new Set((await readPaymentMatchInstallments(tx, org, { ids })).map((row) => row.id));
      const missing = input.invoicePaymentIds.findIndex((installmentId) => !found.has(installmentId));
      if (missing >= 0) throw new DomainError('NOT_FOUND', INSTALLMENT_NOT_FOUND, `invoicePaymentIds.${missing}`);
      const [already] = await tx.execute<{ id: string }>(sql`
        select id from payment_match_discards
        where organization_id = ${org} and bank_transaction_id = ${movement.id}
          and invoice_payment_ids = array[${sql.join(ids.map((value) => sql`${value}::uuid`), sql`, `)}]::uuid[]`);
      if (already) throw new DomainError('PAYMENT_MATCH_CONFLICT', 'Questa proposta è già stata scartata.');
      return insertPaymentMatchDiscard(tx, { organizationId: org, bankTransactionId: movement.id, invoicePaymentIds: ids, reason: input.reason, createdBy: owner.userId });
    });
    const [row] = await this.db.execute<{ id: string; bank_transaction_id: string; invoice_payment_ids: string[] | string; reason: string; created_at: string }>(sql`
      select id, bank_transaction_id, invoice_payment_ids, reason, created_at::text as created_at
      from payment_match_discards where organization_id = ${org} and id = ${id}`);
    if (!row) throw new Error('Scarto non riletto');
    return {
      id: row.id,
      bankTransactionId: row.bank_transaction_id,
      invoicePaymentIds: Array.isArray(row.invoice_payment_ids) ? row.invoice_payment_ids : ids,
      reason: row.reason,
      createdAt: iso(row.created_at),
    };
  }

  /** Annulla una conferma con il motivo: il movimento e le rate tornano liberi per quanto era assegnato. */
  async cancel(owner: OwnerContext, id: string, input: PaymentMatchCancel): Promise<PaymentMatchResponse> {
    if (!isUuid(id)) throw notFound(MATCH_NOT_FOUND);
    const org = owner.organizationId;
    await this.db.transaction(async (tx) => {
      await lockPaymentMatches(tx, org);
      const before = await cancelPaymentMatch(tx, { organizationId: org, matchId: id, cancelledBy: owner.userId, reason: input.reason });
      if (before === null) throw notFound(MATCH_NOT_FOUND);
      if (before !== 'confirmed') {
        throw new DomainError('PAYMENT_MATCH_CONFLICT', 'Si annulla solo un abbinamento confermato.', undefined, undefined, undefined, { status: before });
      }
    });
    return this.get(owner, id);
  }
}
