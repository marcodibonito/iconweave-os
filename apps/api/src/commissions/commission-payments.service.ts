import { Inject, Injectable } from '@nestjs/common';
import type {
  CommissionPaymentCreate,
  CommissionPaymentListQuery,
  CommissionPaymentResponse,
  ListResponse,
} from '@iconweave/contracts';
import { checkPaymentAllocation, parseCents, type PaymentRow, romeDate } from '@iconweave/core';
import { and, asc, count, desc, eq, gte, inArray, lockCommissions, lte, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { type Executor, iso, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { amountsOf, applyRule, selectCommissions } from './commission-records.js';

const { commissionPayments: payments, commissionPaymentItems: items, commissions, suppliers, invoices } = schema;

const PAYMENT_NOT_FOUND = 'Pagamento non trovato.';

type PaymentRecord = { payment: typeof payments.$inferSelect; supplierName: string };

/**
 * Pagamenti delle provvigioni. Pagare un agente è L3: lo fa il proprietario fuori dal sistema. Qui si registra dopo,
 * con la prova (unica), le righe liquidabili coperte (anche in parte) e, se c'è, il documento dell'agente. In sola
 * aggiunta: un pagamento registrato non si modifica né si cancella.
 */
@Injectable()
export class CommissionPaymentsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  private select(executor: Executor) {
    return executor
      .select({ payment: payments, supplierName: suppliers.name })
      .from(payments)
      .innerJoin(suppliers, and(eq(suppliers.organizationId, payments.organizationId), eq(suppliers.id, payments.supplierId)));
  }

  private async withItems(executor: Executor, owner: OwnerContext, records: PaymentRecord[]): Promise<CommissionPaymentResponse[]> {
    const ids = records.map((record) => record.payment.id);
    const rows = ids.length
      ? await executor
          .select()
          .from(items)
          .where(and(eq(items.organizationId, owner.organizationId), inArray(items.paymentId, ids)))
          .orderBy(asc(items.commissionId))
      : [];
    return records.map(({ payment, supplierName }) => ({
      id: payment.id,
      supplierId: payment.supplierId,
      supplierName,
      paidOn: payment.paidOn,
      amount: payment.amount,
      currency: payment.currency,
      proofRef: payment.proofRef,
      supplierInvoiceId: payment.supplierInvoiceId,
      confirmedBy: payment.confirmedBy,
      confirmedAt: iso(payment.confirmedAt),
      items: rows.filter((row) => row.paymentId === payment.id).map((row) => ({ commissionId: row.commissionId, amount: row.amount })),
    }));
  }

  async list(owner: OwnerContext, query: CommissionPaymentListQuery): Promise<ListResponse<CommissionPaymentResponse>> {
    const where = and(
      eq(payments.organizationId, owner.organizationId),
      query.supplierId ? eq(payments.supplierId, query.supplierId) : undefined,
      query.from ? gte(payments.paidOn, query.from) : undefined,
      query.to ? lte(payments.paidOn, query.to) : undefined,
    );
    const [total] = await this.db.select({ n: count() }).from(payments).where(where);
    const records = await this.select(this.db)
      .where(where)
      .orderBy(desc(payments.paidOn), desc(payments.confirmedAt), asc(payments.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: await this.withItems(this.db, owner, records), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  async get(owner: OwnerContext, id: string): Promise<CommissionPaymentResponse> {
    if (!isUuid(id)) throw notFound(PAYMENT_NOT_FOUND);
    const records = await this.select(this.db).where(and(eq(payments.organizationId, owner.organizationId), eq(payments.id, id)));
    const [response] = await this.withItems(this.db, owner, records);
    if (!response) throw notFound(PAYMENT_NOT_FOUND);
    return response;
  }

  async create(owner: OwnerContext, input: CommissionPaymentCreate): Promise<CommissionPaymentResponse> {
    const created = await this.db.transaction(async (tx) => {
      await lockCommissions(tx, owner.organizationId);
      const [agent] = await tx
        .select({ kind: suppliers.kind })
        .from(suppliers)
        .where(and(eq(suppliers.organizationId, owner.organizationId), eq(suppliers.id, input.supplierId)));
      if (!agent) throw invalidReference('supplierId', 'L\'agente indicato non esiste.');
      if (agent.kind !== 'sales_agent') throw invalidReference('supplierId', 'Il fornitore indicato non è un agente di vendita.');
      const now = this.clock.now();
      if (input.paidOn > romeDate(now)) {
        throw new DomainError('DATA_INVALID', 'Il pagamento si registra dopo averlo eseguito: la data non può essere futura.', 'paidOn');
      }
      if (input.supplierInvoiceId) {
        const [document] = await tx
          .select({ direction: invoices.direction, supplierId: invoices.supplierId })
          .from(invoices)
          .where(and(eq(invoices.organizationId, owner.organizationId), eq(invoices.id, input.supplierInvoiceId)));
        if (!document) throw invalidReference('supplierInvoiceId', 'Il documento indicato non esiste.');
        if (document.direction !== 'received' || document.supplierId !== input.supplierId) {
          throw invalidReference('supplierInvoiceId', 'Il documento deve essere una fattura ricevuta da questo agente.');
        }
      }

      const ids = input.items.map((item) => item.commissionId);
      // blocco delle righe coperte: il controllo dei residui e la scrittura vedono gli stessi dati
      await tx
        .select({ id: commissions.id })
        .from(commissions)
        .where(and(eq(commissions.organizationId, owner.organizationId), inArray(commissions.id, ids)))
        .for('update');
      const records = await selectCommissions(tx).where(
        and(eq(commissions.organizationId, owner.organizationId), inArray(commissions.id, ids)),
      );
      const missing = ids.find((commissionId) => !records.some((record) => record.row.id === commissionId));
      if (missing) throw invalidReference('items', `La riga ${missing} non esiste.`);
      const rows = new Map<string, PaymentRow>(
        records.map((record) => [
          record.row.id,
          {
            supplierId: record.row.supplierId,
            kind: record.row.kind === 'reversal' ? 'reversal' : 'accrual',
            status: record.row.status as PaymentRow['status'],
            currency: record.row.currency,
            residual: amountsOf(record).residual,
          },
        ]),
      );
      const { fullyCovered } = applyRule('items', () =>
        checkPaymentAllocation(
          {
            supplierId: input.supplierId,
            currency: input.currency,
            amount: parseCents(input.amount),
            items: input.items.map((item) => ({ commissionId: item.commissionId, amount: parseCents(item.amount) })),
          },
          rows,
        ),
      );

      const nowIso = now.toISOString();
      const [payment] = await tx
        .insert(payments)
        .values({
          organizationId: owner.organizationId,
          supplierId: input.supplierId,
          paidOn: input.paidOn,
          amount: input.amount,
          currency: input.currency,
          supplierInvoiceId: input.supplierInvoiceId ?? null,
          proofRef: input.proofRef,
          confirmedBy: owner.userId,
          confirmedAt: nowIso,
          createdAt: nowIso,
        })
        .returning({ id: payments.id });
      if (!payment) throw new Error('Inserimento del pagamento senza risultato');
      await tx.insert(items).values(
        input.items.map((item) => ({
          organizationId: owner.organizationId,
          paymentId: payment.id,
          commissionId: item.commissionId,
          amount: item.amount,
        })),
      );
      if (fullyCovered.length) {
        await tx
          .update(commissions)
          .set({ status: 'paid', updatedAt: nowIso })
          .where(
            and(eq(commissions.organizationId, owner.organizationId), inArray(commissions.id, fullyCovered), eq(commissions.status, 'payable')),
          );
      }
      return payment.id;
    });
    return this.get(owner, created);
  }
}
