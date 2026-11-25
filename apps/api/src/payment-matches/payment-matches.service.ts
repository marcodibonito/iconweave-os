import { Inject, Injectable } from '@nestjs/common';
import type {
  InstallmentClosedReason,
  InstallmentMatchSituation,
  ListResponse,
  MovementMatchSituation,
  PaymentMatchBatch,
  PaymentMatchBatchItemResult,
  PaymentMatchBatchResponse,
  PaymentMatchCancel,
  PaymentMatchCreate,
  PaymentMatchDiscardBatch,
  PaymentMatchDiscard,
  PaymentMatchDiscardResponse,
  PaymentMatchExclusionReason,
  PaymentMatchInstallmentListResponse,
  PaymentMatchInstallmentQuery,
  PaymentMatchWarning,
  PaymentMatchListQuery,
  PaymentMatchProposalListResponse,
  PaymentMatchProposalQuery,
  PaymentMatchResponse,
  PaymentMatchSummaryResponse,
} from '@iconweave/contracts';
import { PAYMENT_MATCH_INVALID_REASONS } from '@iconweave/contracts';
import {
  addDays,
  allocationBlockers,
  amountToCents,
  centsToAmount,
  checkPaymentMatch,
  daysApart,
  INSTALLMENT_NOT_OPEN_REASONS,
  installmentReferenceDate,
  PAYMENT_MATCH_AMBIGUITY_MARGIN,
  PAYMENT_MATCH_CANDIDATE_LIMIT,
  PAYMENT_MATCH_MAX_DAYS,
  PAYMENT_MATCH_NEAR_DAYS,
  type PaymentMatchAllocationInput,
  paymentMatchProposalKey,
  type PaymentMatchInvalidReason,
  paymentMatchWarnings,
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
  readPaymentMatchInvoices,
  readPaymentMatchMovements,
  readPaymentMatchPage,
  readPaymentMatchSummary,
  sql,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { translateDatabaseError } from '../common/database-errors.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isUuid, iso } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { installmentView, movementView, readMovementCitations } from './payment-match-views.js';

// Riconciliazione delle rate delle fatture con i movimenti di banca e PayPal (puntata 57). Il codice propone gli
// abbinamenti (regola pura di core) e li ordina; la conferma è sempre del proprietario. Le scritture passano una alla
// volta per azienda (lock consultivo, lo stesso del guardiano del database), così due conferme in corsa sullo stesso
// movimento o sulla stessa rata non superano i limiti. Nessuna scrittura su Fatture in Cloud, nessun audit (come i
// giroconti). Controparti e causali sono dati: mai nei log.

const MATCH_NOT_FOUND = 'Abbinamento non trovato.';
const TRANSACTION_NOT_FOUND = 'Movimento non trovato.';
const INSTALLMENT_NOT_FOUND = 'Rata non trovata.';

/** Motivi che riguardano la rata (il campo dell'errore è la rata); gli altri riguardano il movimento. */
const INSTALLMENT_REASONS: ReadonlySet<PaymentMatchInvalidReason> = new Set([...INSTALLMENT_NOT_OPEN_REASONS, 'CURRENCY_MISMATCH']);

@Injectable()
export class PaymentMatchesService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /**
   * Proposte. Il grado (`confidence`) dice se una proposta è unica, quindi va calcolato su tutti i movimenti e le rate
   * aperti, non solo su quelli del filtro: il database legge al più `PAYMENT_MATCH_CANDIDATE_LIMIT` movimenti lordi
   * fuori dai giroconti con qualcosa ancora da assegnare e altrettante rate aperte; la regola di core le abbina, le
   * ordina, segna le ambigue e dà il grado; conto, periodo e verso si applicano dopo. Se la lettura completa supera il
   * tetto, si rilegge con i filtri (come prima) e nessuna proposta è sicura (`SEARCH_INCOMPLETE`); `truncated` lo dice.
   * Il grado si filtra per ultimo; `byConfidence` conta per grado con gli altri filtri. Mai le proposte scartate.
   * Le citazioni del movimento (puntata 57, prompt 6) si confrontano con tutte le fatture delle controparti delle rate
   * lette, anche chiuse: una proposta che non riguarda la fattura citata, quando questa esiste, non nasce, e nemmeno una
   * su una fattura emessa dopo il movimento senza citarla; `excludedByReason` le conta con gli stessi filtri.
   */
  async proposals(owner: OwnerContext, query: PaymentMatchProposalQuery): Promise<PaymentMatchProposalListResponse> {
    const base = { limit: query.limit, offset: query.offset, maxDays: PAYMENT_MATCH_MAX_DAYS, nearDays: PAYMENT_MATCH_NEAR_DAYS, ambiguityMargin: PAYMENT_MATCH_AMBIGUITY_MARGIN };
    const noCounts = { sure: 0, likely: 0, to_choose: 0 };
    const noExclusions: Record<PaymentMatchExclusionReason, number> = { CITES_OTHER_INVOICE: 0, BEFORE_ISSUE_DATE: 0 };
    if (query.accountId !== undefined && !isUuid(query.accountId)) return { ...base, items: [], total: 0, truncated: false, byConfidence: noCounts, excludedByReason: noExclusions };
    const org = owner.organizationId;
    const discarded = await readPaymentMatchDiscardKeys(this.db, org);
    const read = async (filtered: boolean) => {
      const movements = await readPaymentMatchMovements(this.db, org, {
        onlyOpen: true,
        ...(filtered && query.accountId ? { accountId: query.accountId } : {}),
        ...(filtered && query.from ? { from: query.from } : {}),
        ...(filtered && query.to ? { to: query.to } : {}),
        limit: PAYMENT_MATCH_CANDIDATE_LIMIT + 1,
      });
      const installments = await readPaymentMatchInstallments(this.db, org, {
        onlyOpen: true,
        ...(filtered && query.direction ? { direction: query.direction } : {}),
        ...(filtered && query.from ? { referenceFrom: addDays(query.from, -PAYMENT_MATCH_MAX_DAYS) } : {}),
        ...(filtered && query.to ? { referenceTo: addDays(query.to, PAYMENT_MATCH_MAX_DAYS) } : {}),
        limit: PAYMENT_MATCH_CANDIDATE_LIMIT + 1,
      });
      const over = movements.length > PAYMENT_MATCH_CANDIDATE_LIMIT || installments.length > PAYMENT_MATCH_CANDIDATE_LIMIT;
      return { movements: movements.slice(0, PAYMENT_MATCH_CANDIDATE_LIMIT), installments: installments.slice(0, PAYMENT_MATCH_CANDIDATE_LIMIT), over };
    };
    const filtersActive = Boolean(query.accountId || query.from || query.to || query.direction);
    let rows = await read(false);
    let truncatedRead = rows.over;
    if (rows.over && filtersActive) {
      rows = await read(true);
      truncatedRead = true;
    }
    const byMovement = new Map(rows.movements.map((row) => [row.id, row]));
    const byInstallment = new Map(rows.installments.map((row) => [row.id, row]));
    const counterpartyIds = [...new Set(rows.installments.map((row) => row.counterpartyId).filter((id): id is string => id !== null))];
    const invoices = counterpartyIds.length === 0 ? [] : await readPaymentMatchInvoices(this.db, org, { counterpartyIds });
    const { proposals, exclusions, truncated } = proposePaymentMatches(rows.movements, rows.installments, { discarded, complete: !truncatedRead, invoices });
    const passes = (movement: { accountId: string; bookingDate: string }, directions: ReadonlyArray<'issued' | 'received'>) =>
      (query.accountId === undefined || movement.accountId === query.accountId) &&
      (query.from === undefined || movement.bookingDate >= query.from) &&
      (query.to === undefined || movement.bookingDate <= query.to) &&
      (query.direction === undefined || directions.every((direction) => direction === query.direction));
    const inFilters = proposals.filter((proposal) => passes(proposal.movement, proposal.lines.map((line) => line.installment.direction)));
    const byConfidence = { ...noCounts };
    for (const proposal of inFilters) byConfidence[proposal.confidence] += 1;
    const excludedByReason = { ...noExclusions };
    for (const exclusion of exclusions) {
      if (passes(exclusion.movement, exclusion.installments.map((installment) => installment.direction))) excludedByReason[exclusion.reason] += 1;
    }
    const chosen = query.confidence === undefined ? inFilters : inFilters.filter((proposal) => proposal.confidence === query.confidence);
    const page = chosen.slice(query.offset, query.offset + query.limit);
    const citations = await readMovementCitations(
      this.db,
      org,
      [...new Set(page.map((proposal) => proposal.movement.id))].map((id) => byMovement.get(id) as PaymentMatchMovementRow),
    );
    return {
      ...base,
      items: page.map((proposal) => ({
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
        confidence: proposal.confidence,
        confidenceReasons: proposal.confidenceReasons,
        citations: citations.get(proposal.movement.id) ?? [],
      })),
      total: chosen.length,
      byConfidence,
      excludedByReason,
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
      closed: summary.closed.map((row) => ({
        direction: row.direction,
        reason: row.reason as InstallmentClosedReason,
        currency: row.currency,
        count: row.count,
        amount: centsToAmount(amountToCents(row.amount)),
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
   * Rate per situazione. Con `transactionId`: le sole rate aperte (`isInstallmentOpen` di core) che si possono abbinare a quel movimento
   * (verso e valuta), dalla più vicina per data, per l'abbinamento a mano, con gli avvisi per rata (`paymentMatchWarnings`
   * di core: il movimento cita un'altra fattura, o precede l'emissione; l'abbinamento si fa comunque); movimento assente o
   * di un'altra azienda ⇒ 404.
   */
  async installments(owner: OwnerContext, query: PaymentMatchInstallmentQuery): Promise<PaymentMatchInstallmentListResponse> {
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
      return { items: rows.map(installmentView), total, ...page, warnings: {} };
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
    const shown = usable.slice(query.offset, query.offset + query.limit).map(({ row }) => row);
    const counterpartyIds = [...new Set(shown.map((row) => row.counterpartyId).filter((id): id is string => id !== null))];
    const invoices = counterpartyIds.length === 0 ? [] : await readPaymentMatchInvoices(this.db, org, { counterpartyIds });
    const warnings: Record<string, PaymentMatchWarning[]> = {};
    for (const row of shown) {
      const found = paymentMatchWarnings(movement, row, invoices);
      if (found.length > 0) warnings[row.id] = found;
    }
    return { items: shown.map(installmentView), total: usable.length, ...page, warnings };
  }

  /**
   * Conferma del proprietario (una proposta o una scelta a mano). Sotto il lock della riconciliazione: movimenti e rate
   * letti (assenti o di un'altra azienda ⇒ 404), controllati con `checkPaymentMatch` di core (coppie non ammesse ⇒ 422
   * `PAYMENT_MATCH_INVALID`, importo oltre il totale ⇒ 422 `PAYMENT_MATCH_AMOUNT_TOO_HIGH`, oltre il residuo ⇒ 409
   * `PAYMENT_MATCH_RESIDUAL_EXCEEDED`), poi scritti; il database ricontrolla tutto.
   */
  async create(owner: OwnerContext, input: PaymentMatchCreate): Promise<PaymentMatchResponse> {
    return this.get(owner, await this.confirmOne(owner, input));
  }

  /** Una conferma nella sua transazione (la stessa per la conferma singola e per ogni proposta del blocco): l'id creato. */
  private async confirmOne(owner: OwnerContext, input: PaymentMatchCreate): Promise<string> {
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
          'Il movimento e le rate scelti non si possono abbinare: servono rate ancora aperte (da pagare in Fatture in Cloud, di documenti presenti e non stornati) e un movimento con più rate o più movimenti con una rata, nel verso e nella valuta della fattura, senza commissioni né giroconti.',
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
    return id;
  }

  /** La proposta non è giusta: si ricorda con il motivo e non torna (una volta per proposta). */
  async discard(owner: OwnerContext, input: PaymentMatchDiscard): Promise<PaymentMatchDiscardResponse> {
    const org = owner.organizationId;
    const ids = [...input.invoicePaymentIds].sort();
    const id = await this.discardOne(owner, input);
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

  /** Uno scarto nella sua transazione (lo stesso per lo scarto singolo e per ogni proposta del blocco): l'id creato. */
  private async discardOne(owner: OwnerContext, input: PaymentMatchDiscard): Promise<string> {
    const org = owner.organizationId;
    if (!isUuid(input.bankTransactionId)) throw new DomainError('NOT_FOUND', TRANSACTION_NOT_FOUND, 'bankTransactionId');
    input.invoicePaymentIds.forEach((id, index) => {
      if (!isUuid(id)) throw new DomainError('NOT_FOUND', INSTALLMENT_NOT_FOUND, `invoicePaymentIds.${index}`);
    });
    const ids = [...input.invoicePaymentIds].sort();
    return this.db.transaction(async (tx) => {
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
  }

  /**
   * Conferma in blocco: ogni proposta nella sua transazione, con la stessa funzione della conferma singola (stesso
   * lock, stessi controlli, stessi guardiani del database), nell'ordine della richiesta. Una che non riesce non ferma le
   * altre e non annulla quelle già confermate; due blocchi in corsa sulle stesse proposte danno un solo abbinamento per
   * proposta (l'altro trova il residuo esaurito). Movimento o rata di un'altra azienda ⇒ `NOT_FOUND`, come assenti.
   */
  async confirmBatch(owner: OwnerContext, input: PaymentMatchBatch): Promise<PaymentMatchBatchResponse> {
    const results: PaymentMatchBatchItemResult[] = [];
    for (const [index, proposal] of input.proposals.entries()) {
      const key = batchKey(proposal.allocations.map((a) => a.bankTransactionId), proposal.allocations.map((a) => a.invoicePaymentId));
      try {
        const matchId = await this.confirmOne(owner, { allocations: proposal.allocations, note: null });
        results.push({ ...emptyResult(index, key), ok: true, matchId });
      } catch (error) {
        results.push({ ...emptyResult(index, key), ...batchFailure(error) });
      }
    }
    return summarizeBatch(results);
  }

  /** Scarto in blocco con un solo motivo: ogni proposta nella sua transazione, con la funzione dello scarto singolo. */
  async discardBatch(owner: OwnerContext, input: PaymentMatchDiscardBatch): Promise<PaymentMatchBatchResponse> {
    const results: PaymentMatchBatchItemResult[] = [];
    for (const [index, proposal] of input.proposals.entries()) {
      const key = batchKey([proposal.bankTransactionId], proposal.invoicePaymentIds);
      try {
        const discardId = await this.discardOne(owner, { ...proposal, reason: input.reason });
        results.push({ ...emptyResult(index, key), ok: true, discardId });
      } catch (error) {
        results.push({ ...emptyResult(index, key), ...batchFailure(error) });
      }
    }
    return summarizeBatch(results);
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

/** Chiave della proposta di un elemento del blocco: quella dell'elenco con un movimento solo, altrimenti null. */
function batchKey(movementIds: readonly string[], installmentIds: readonly string[]): string | null {
  const movements = [...new Set(movementIds)];
  return movements.length === 1 && movements[0] !== undefined ? paymentMatchProposalKey(movements[0], [...new Set(installmentIds)]) : null;
}

const emptyResult = (index: number, key: string | null): PaymentMatchBatchItemResult => ({
  index,
  key,
  ok: false,
  matchId: null,
  discardId: null,
  code: null,
  message: null,
  field: null,
  reasons: [],
  limit: null,
  available: null,
});

const INVALID_REASONS: ReadonlySet<string> = new Set(PAYMENT_MATCH_INVALID_REASONS);

/**
 * Rifiuto di un elemento del blocco con il codice di sempre: errori di dominio ed errori previsti dei vincoli del
 * database. Tutto il resto (database non raggiungibile, errori imprevisti) interrompe il blocco come una richiesta
 * singola: le proposte già confermate restano, la risposta dice l'errore.
 */
function batchFailure(error: unknown): Partial<PaymentMatchBatchItemResult> {
  const domain = error instanceof DomainError ? error : translateDatabaseError(error);
  if (!domain) throw error;
  const extra = (domain.extra ?? {}) as { reasons?: unknown; limit?: unknown; available?: unknown };
  const reasons = Array.isArray(extra.reasons) ? extra.reasons.filter((reason): reason is PaymentMatchInvalidReason => typeof reason === 'string' && INVALID_REASONS.has(reason)) : [];
  return {
    ok: false,
    code: domain.code,
    message: domain.message,
    field: domain.field ?? null,
    reasons,
    limit: extra.limit === 'movement' || extra.limit === 'installment' ? extra.limit : null,
    available: typeof extra.available === 'string' ? extra.available : null,
  };
}

const summarizeBatch = (results: PaymentMatchBatchItemResult[]): PaymentMatchBatchResponse => ({
  results,
  succeeded: results.filter((result) => result.ok).length,
  failed: results.filter((result) => !result.ok).length,
});
