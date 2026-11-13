import { Inject, Injectable } from '@nestjs/common';
import type {
  CommissionDetailResponse,
  CommissionListQuery,
  CommissionOrigin,
  CommissionRecalcResponse,
  CommissionResponse,
  CommissionSummaryQuery,
  CommissionSummaryResponse,
  ListResponse,
} from '@iconweave/contracts';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  isNull,
  lockCommissions,
  lte,
  recalculateCommissions,
  schema,
  sql,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { type Executor, isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { type CommissionRecord, selectCommissions, toCommissionResponse, totalsOf } from './commission-records.js';

const { commissions, commissionPaymentItems, commissionPayments, invoices, invoiceBalances, invoicePayments, contracts } = schema;

const COMMISSION_NOT_FOUND = 'Riga di provvigione non trovata.';

/** Confronto per codice dei caratteri, indipendente dalla lingua: spareggio stabile su chiavi uniche. */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Maturato e storni degli agenti di vendita: elenco, dettaglio con l'origine, riepilogo per agente, anomalie,
 * dichiarazione di liquidabilità (valore del contratto) e ricalcolo. Il ricalcolo è condiviso con il worker
 * (`recalculateCommissions` di `@iconweave/database`) e gira anche dentro le transazioni che cambiano i fatti
 * (accordi, collegamento delle fatture, contratti).
 */
@Injectable()
export class CommissionsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  /** Ricalcolo dentro una transazione già aperta dal chiamante. */
  recalculateIn(tx: Executor, owner: OwnerContext): Promise<CommissionRecalcResponse> {
    return recalculateCommissions(tx, owner.organizationId, this.now());
  }

  /** Ricalcolo a richiesta del proprietario. */
  recalculate(owner: OwnerContext): Promise<CommissionRecalcResponse> {
    return this.db.transaction((tx) => this.recalculateIn(tx, owner));
  }

  private where(owner: OwnerContext, query: Omit<CommissionListQuery, 'limit' | 'offset'>) {
    return and(
      eq(commissions.organizationId, owner.organizationId),
      query.supplierId ? eq(commissions.supplierId, query.supplierId) : undefined,
      query.agreementId ? eq(commissions.agreementId, query.agreementId) : undefined,
      query.status ? eq(commissions.status, query.status) : undefined,
      query.kind ? eq(commissions.kind, query.kind) : undefined,
      query.invoiceId ? eq(commissions.invoiceId, query.invoiceId) : undefined,
      query.contractId ? eq(commissions.contractId, query.contractId) : undefined,
      query.anomaly === true ? sql`${commissions.anomalyCode} is not null` : query.anomaly === false ? isNull(commissions.anomalyCode) : undefined,
      query.from ? gte(commissions.accruedOn, query.from) : undefined,
      query.to ? lte(commissions.accruedOn, query.to) : undefined,
    );
  }

  async list(owner: OwnerContext, query: CommissionListQuery): Promise<ListResponse<CommissionResponse>> {
    const where = this.where(owner, query);
    const [total] = await this.db.select({ n: count() }).from(commissions).where(where);
    const rows = await selectCommissions(this.db)
      .where(where)
      .orderBy(desc(commissions.accruedOn), desc(commissions.createdAt), asc(commissions.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toCommissionResponse), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  /** Righe di maturato con un'anomalia da esaminare (il fatto d'origine non vale più o è cambiato). */
  anomalies(owner: OwnerContext, query: CommissionListQuery): Promise<ListResponse<CommissionResponse>> {
    return this.list(owner, { ...query, kind: 'accrual', anomaly: true });
  }

  async find(executor: Executor, owner: OwnerContext, id: string, lock = false): Promise<CommissionRecord> {
    if (!isUuid(id)) throw notFound(COMMISSION_NOT_FOUND);
    if (lock) {
      await executor
        .select({ id: commissions.id })
        .from(commissions)
        .where(and(eq(commissions.organizationId, owner.organizationId), eq(commissions.id, id)))
        .for('update');
    }
    const [record] = await selectCommissions(executor).where(
      and(eq(commissions.organizationId, owner.organizationId), eq(commissions.id, id)),
    );
    if (!record) throw notFound(COMMISSION_NOT_FOUND);
    return record;
  }

  async get(owner: OwnerContext, id: string): Promise<CommissionDetailResponse> {
    return this.detail(this.db, owner, await this.find(this.db, owner, id));
  }

  private async detail(executor: Executor, owner: OwnerContext, record: CommissionRecord): Promise<CommissionDetailResponse> {
    const { row } = record;
    const org = owner.organizationId;
    const [invoice] = row.invoiceId
      ? await executor
          .select({ invoice: invoices, paymentStatus: invoiceBalances.paymentStatus })
          .from(invoices)
          .innerJoin(invoiceBalances, eq(invoiceBalances.invoiceId, invoices.id))
          .where(and(eq(invoices.organizationId, org), eq(invoices.id, row.invoiceId)))
      : [];
    const [installment] = row.invoicePaymentId
      ? await executor
          .select()
          .from(invoicePayments)
          .where(and(eq(invoicePayments.organizationId, org), eq(invoicePayments.id, row.invoicePaymentId)))
      : [];
    const [contract] = row.contractId
      ? await executor.select().from(contracts).where(and(eq(contracts.organizationId, org), eq(contracts.id, row.contractId)))
      : [];
    const origin: CommissionOrigin = {
      invoice: invoice
        ? {
            id: invoice.invoice.id,
            number: invoice.invoice.number,
            documentType: invoice.invoice.documentType === 'credit_note' ? 'credit_note' : 'invoice',
            issueDate: invoice.invoice.issueDate,
            clientId: invoice.invoice.clientId,
            netAmount: invoice.invoice.netAmount,
            totalAmount: invoice.invoice.totalAmount,
            currency: invoice.invoice.currency,
            paymentStatus: (invoice.paymentStatus ?? 'unpaid') as 'unpaid' | 'partial' | 'paid',
            contractId: invoice.invoice.contractId,
            subscriptionId: invoice.invoice.subscriptionId,
            missingSince: isoOrNull(invoice.invoice.missingSince),
          }
        : null,
      installment: installment
        ? {
            id: installment.id,
            amount: installment.amount,
            status: installment.status as 'not_paid' | 'paid' | 'reversed',
            dueDate: installment.dueDate,
            paidOn: installment.paidOn,
            removedAt: isoOrNull(installment.removedAt),
          }
        : null,
      contract: contract
        ? {
            id: contract.id,
            code: contract.code,
            title: contract.title,
            status: contract.status,
            signedOn: contract.signedOn,
            totalAmount: contract.totalAmount,
          }
        : null,
    };
    const reversals = await selectCommissions(executor)
      .where(and(eq(commissions.organizationId, org), eq(commissions.reversesId, row.id), eq(commissions.kind, 'reversal')))
      .orderBy(asc(commissions.createdAt), asc(commissions.id));
    const payments = await executor
      .select({
        paymentId: commissionPayments.id,
        paidOn: commissionPayments.paidOn,
        proofRef: commissionPayments.proofRef,
        amount: commissionPaymentItems.amount,
      })
      .from(commissionPaymentItems)
      .innerJoin(
        commissionPayments,
        and(
          eq(commissionPayments.organizationId, commissionPaymentItems.organizationId),
          eq(commissionPayments.id, commissionPaymentItems.paymentId),
        ),
      )
      .where(and(eq(commissionPaymentItems.organizationId, org), eq(commissionPaymentItems.commissionId, row.id)))
      // ordine totale: data del pagamento, momento della conferma, poi id (spareggio anche nello stesso istante)
      .orderBy(asc(commissionPayments.paidOn), asc(commissionPayments.confirmedAt), asc(commissionPayments.id));
    return { ...toCommissionResponse(record), origin, reversals: reversals.map(toCommissionResponse), payments };
  }

  /** Riepilogo per agente (e valuta): maturato, stornato, pagato, liquidabile, in attesa, residuo. */
  async summary(owner: OwnerContext, query: CommissionSummaryQuery): Promise<CommissionSummaryResponse> {
    const rows = await selectCommissions(this.db).where(
      and(
        eq(commissions.organizationId, owner.organizationId),
        eq(commissions.kind, 'accrual'),
        query.supplierId ? eq(commissions.supplierId, query.supplierId) : undefined,
      ),
    );
    const groups = new Map<string, CommissionRecord[]>();
    for (const record of rows) {
      const key = `${record.row.supplierId}|${record.row.currency}`;
      const list = groups.get(key) ?? [];
      list.push(record);
      groups.set(key, list);
    }
    const items = [...groups.values()].map((records) => {
      const first = records[0] as CommissionRecord;
      return {
        supplierId: first.row.supplierId,
        supplierName: first.supplierName,
        currency: first.row.currency,
        ...totalsOf(records),
        rows: records.length,
        anomalies: records.filter((record) => record.row.anomalyCode !== null).length,
      };
    });
    // ordine totale: nome dell'agente, id, valuta (un agente può avere righe in più valute)
    items.sort(
      (a, b) =>
        a.supplierName.localeCompare(b.supplierName, 'it') ||
        compareText(a.supplierId, b.supplierId) ||
        compareText(a.currency, b.currency),
    );
    return { items };
  }

  /**
   * Il proprietario dichiara liquidabile una riga maturata sul valore del contratto (le altre diventano liquidabili da
   * sole). Quando farlo è un punto aperto (C03): il sistema registra chi e quando.
   */
  async declarePayable(owner: OwnerContext, id: string): Promise<CommissionDetailResponse> {
    return this.db.transaction(async (tx) => {
      await lockCommissions(tx, owner.organizationId);
      const record = await this.find(tx, owner, id, true);
      const { row } = record;
      if (row.kind !== 'accrual' || row.invoiceId !== null) {
        throw new DomainError(
          'STATE_CONFLICT',
          'Si dichiara liquidabile a mano solo il maturato sul valore del contratto: le altre righe lo diventano da sole.',
        );
      }
      if (row.status !== 'accrued') throw new DomainError('STATE_CONFLICT', `La riga è già ${row.status}.`, 'status');
      const now = this.now();
      await tx
        .update(commissions)
        .set({ status: 'payable', payableDeclaredBy: owner.userId, payableDeclaredAt: now, updatedAt: now })
        .where(and(eq(commissions.organizationId, owner.organizationId), eq(commissions.id, row.id), eq(commissions.status, 'accrued')));
      return this.detail(tx, owner, await this.find(tx, owner, id));
    });
  }
}
