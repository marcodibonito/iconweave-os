import { Inject, Injectable } from '@nestjs/common';
import type {
  InstallmentStatus,
  InvoiceDetailResponse,
  InvoiceDirection,
  InvoiceDocumentType,
  InvoiceListQuery,
  InvoicePaymentStatus,
  InvoiceResponse,
  InvoiceUpdate,
  ListResponse,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, gte, lte, schema, sql } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { CommissionsService } from '../commissions/commissions.service.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { type Executor, iso, isoOrNull, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { DeadlinesService } from '../deadlines/deadlines.service.js';

const { invoices, invoiceBalances, invoicePayments, clients, suppliers, contracts, subscriptions } = schema;

const INVOICE_NOT_FOUND = 'Fattura non trovata.';

/** Colonne della fattura con saldo (vista `invoice_balances`) e controparte. */
const invoiceColumns = {
  invoice: invoices,
  dueAmount: sql<string>`(${invoiceBalances.dueAmount})::numeric(14,2)::text`,
  paidAmount: sql<string>`(${invoiceBalances.paidAmount})::numeric(14,2)::text`,
  openAmount: sql<string>`(${invoiceBalances.openAmount})::numeric(14,2)::text`,
  paymentStatus: invoiceBalances.paymentStatus,
  nextDueDate: invoiceBalances.nextDueDate,
  lastPaidOn: invoiceBalances.lastPaidOn,
  clientName: clients.name,
  clientVat: clients.vatNumber,
  clientImported: sql<boolean>`${clients.importRunId} is not null`,
  supplierName: suppliers.name,
  supplierVat: suppliers.vatNumber,
  supplierImported: sql<boolean>`${suppliers.importRunId} is not null`,
};

type InvoiceRow = {
  invoice: typeof invoices.$inferSelect;
  dueAmount: string;
  paidAmount: string;
  openAmount: string;
  paymentStatus: string | null;
  nextDueDate: string | null;
  lastPaidOn: string | null;
  clientName: string | null;
  clientVat: string | null;
  clientImported: boolean;
  supplierName: string | null;
  supplierVat: string | null;
  supplierImported: boolean;
};

function toInvoiceResponse(row: InvoiceRow): InvoiceResponse {
  const { invoice } = row;
  return {
    id: invoice.id,
    direction: invoice.direction as InvoiceDirection,
    documentType: invoice.documentType as InvoiceDocumentType,
    ficDocumentId: invoice.ficDocumentId,
    number: invoice.number,
    issueDate: invoice.issueDate,
    client:
      invoice.clientId && row.clientName !== null
        ? { id: invoice.clientId, name: row.clientName, vatNumber: row.clientVat, createdByImport: row.clientImported }
        : null,
    supplier:
      invoice.supplierId && row.supplierName !== null
        ? { id: invoice.supplierId, name: row.supplierName, vatNumber: row.supplierVat, createdByImport: row.supplierImported }
        : null,
    netAmount: invoice.netAmount,
    vatAmount: invoice.vatAmount,
    totalAmount: invoice.totalAmount,
    currency: invoice.currency,
    dueDate: invoice.dueDate,
    dueAmount: row.dueAmount,
    paidAmount: row.paidAmount,
    openAmount: row.openAmount,
    paymentStatus: (row.paymentStatus ?? 'unpaid') as InvoicePaymentStatus,
    nextDueDate: row.nextDueDate,
    lastPaidOn: row.lastPaidOn,
    contractId: invoice.contractId,
    subscriptionId: invoice.subscriptionId,
    missingSince: isoOrNull(invoice.missingSince),
    importedAt: iso(invoice.importedAt),
    updatedAt: iso(invoice.updatedAt),
  };
}

/**
 * Fatture importate da Fatture in Cloud (fa fede Fatture in Cloud): elenco, dettaglio con rate, saldo e scadenze.
 * L'unica modifica ammessa è il collegamento a un contratto o a un abbonamento dell'azienda, che l'importazione non
 * tocca. Nessuna cancellazione.
 */
@Injectable()
export class InvoicesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DeadlinesService) private readonly deadlines: DeadlinesService,
    @Inject(CommissionsService) private readonly commissions: CommissionsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private select(executor: Executor) {
    return executor
      .select(invoiceColumns)
      .from(invoices)
      .innerJoin(invoiceBalances, eq(invoiceBalances.invoiceId, invoices.id))
      .leftJoin(clients, and(eq(clients.id, invoices.clientId), eq(clients.organizationId, invoices.organizationId)))
      .leftJoin(suppliers, and(eq(suppliers.id, invoices.supplierId), eq(suppliers.organizationId, invoices.organizationId)));
  }

  async list(owner: OwnerContext, query: InvoiceListQuery): Promise<ListResponse<InvoiceResponse>> {
    const where = and(
      eq(invoices.organizationId, owner.organizationId),
      query.direction ? eq(invoices.direction, query.direction) : undefined,
      query.documentType ? eq(invoices.documentType, query.documentType) : undefined,
      query.paymentStatus ? eq(invoiceBalances.paymentStatus, query.paymentStatus) : undefined,
      query.clientId ? eq(invoices.clientId, query.clientId) : undefined,
      query.supplierId ? eq(invoices.supplierId, query.supplierId) : undefined,
      query.from ? gte(invoices.issueDate, query.from) : undefined,
      query.to ? lte(invoices.issueDate, query.to) : undefined,
      // Numero del documento o nome della controparte (cliente per le emesse, fornitore per le ricevute).
      textSearch(query.q, [invoices.number, clients.name, suppliers.name]),
    );
    const [total] = await this.db
      .select({ n: count() })
      .from(invoices)
      .innerJoin(invoiceBalances, eq(invoiceBalances.invoiceId, invoices.id))
      .leftJoin(clients, and(eq(clients.id, invoices.clientId), eq(clients.organizationId, invoices.organizationId)))
      .leftJoin(suppliers, and(eq(suppliers.id, invoices.supplierId), eq(suppliers.organizationId, invoices.organizationId)))
      .where(where);
    const rows = await this.select(this.db)
      .where(where)
      .orderBy(desc(invoices.issueDate), desc(invoices.number), asc(invoices.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toInvoiceResponse), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  private async find(executor: Executor, owner: OwnerContext, id: string): Promise<InvoiceRow> {
    if (!isUuid(id)) throw notFound(INVOICE_NOT_FOUND);
    const [row] = await this.select(executor)
      .where(and(eq(invoices.organizationId, owner.organizationId), eq(invoices.id, id)))
      .limit(1);
    if (!row) throw notFound(INVOICE_NOT_FOUND);
    return row;
  }

  async get(owner: OwnerContext, id: string): Promise<InvoiceDetailResponse> {
    return this.detail(this.db, owner, await this.find(this.db, owner, id));
  }

  private async detail(executor: Executor, owner: OwnerContext, row: InvoiceRow): Promise<InvoiceDetailResponse> {
    const { invoice } = row;
    const payments = await executor
      .select()
      .from(invoicePayments)
      .where(and(eq(invoicePayments.organizationId, owner.organizationId), eq(invoicePayments.invoiceId, invoice.id)))
      .orderBy(asc(invoicePayments.dueDate), asc(invoicePayments.ficPaymentId));
    const [contract] = invoice.contractId
      ? await executor
          .select({ id: contracts.id, code: contracts.code, title: contracts.title })
          .from(contracts)
          .where(and(eq(contracts.organizationId, owner.organizationId), eq(contracts.id, invoice.contractId)))
      : [];
    const [subscription] = invoice.subscriptionId
      ? await executor
          .select({ id: subscriptions.id, serviceName: subscriptions.serviceName })
          .from(subscriptions)
          .where(and(eq(subscriptions.organizationId, owner.organizationId), eq(subscriptions.id, invoice.subscriptionId)))
      : [];
    return {
      ...toInvoiceResponse(row),
      payments: await Promise.all(
        payments.map(async (payment) => ({
          id: payment.id,
          ficPaymentId: payment.ficPaymentId,
          dueDate: payment.dueDate,
          amount: payment.amount,
          currency: payment.currency,
          status: payment.status as InstallmentStatus,
          paidOn: payment.paidOn,
          method: payment.method,
          removedAt: isoOrNull(payment.removedAt),
          deadlines: await this.deadlines.forOrigin(executor, owner, 'invoice_payments', payment.id),
        })),
      ),
      contract: contract ?? null,
      subscription: subscription ?? null,
    };
  }

  /**
   * Collegamento a contratto o abbonamento (null lo toglie). Coerenza: il contratto è con il cliente della fattura
   * emessa; l'abbonamento è venduto allo stesso cliente (emesse) o acquistato dallo stesso fornitore (ricevute).
   */
  async update(owner: OwnerContext, id: string, patch: InvoiceUpdate): Promise<InvoiceDetailResponse> {
    return this.db.transaction(async (tx) => {
      if (!isUuid(id)) throw notFound(INVOICE_NOT_FOUND);
      const [locked] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.organizationId, owner.organizationId), eq(invoices.id, id)))
        .for('update');
      if (!locked) throw notFound(INVOICE_NOT_FOUND);
      const set: { contractId?: string | null; subscriptionId?: string | null; updatedAt: string } = {
        updatedAt: this.clock.now().toISOString(),
      };
      if (patch.contractId !== undefined) {
        if (patch.contractId !== null) {
          const [contract] = await tx
            .select({ clientId: contracts.clientId })
            .from(contracts)
            .where(and(eq(contracts.organizationId, owner.organizationId), eq(contracts.id, patch.contractId)));
          if (!contract) throw invalidReference('contractId', 'Contratto non trovato.');
          if (locked.direction !== 'issued' || contract.clientId !== locked.clientId) {
            throw new DomainError('DATA_INVALID', 'Il contratto deve essere con il cliente della fattura emessa.', 'contractId');
          }
        }
        set.contractId = patch.contractId;
      }
      if (patch.subscriptionId !== undefined) {
        if (patch.subscriptionId !== null) {
          const [subscription] = await tx
            .select({ direction: subscriptions.direction, clientId: subscriptions.clientId, supplierId: subscriptions.supplierId })
            .from(subscriptions)
            .where(and(eq(subscriptions.organizationId, owner.organizationId), eq(subscriptions.id, patch.subscriptionId)));
          if (!subscription) throw invalidReference('subscriptionId', 'Abbonamento non trovato.');
          const coherent =
            locked.direction === 'issued'
              ? subscription.direction === 'sold' && subscription.clientId === locked.clientId
              : subscription.direction === 'purchased' && subscription.supplierId === locked.supplierId;
          if (!coherent) {
            throw new DomainError(
              'DATA_INVALID',
              "L'abbonamento deve essere venduto al cliente della fattura emessa o acquistato dal fornitore della fattura ricevuta.",
              'subscriptionId',
            );
          }
        }
        set.subscriptionId = patch.subscriptionId;
      }
      await tx.update(invoices).set(set).where(and(eq(invoices.organizationId, owner.organizationId), eq(invoices.id, id)));
      // il collegamento decide l'ambito delle provvigioni: ricalcolo nella stessa transazione
      await this.commissions.recalculateIn(tx, owner);
      return this.detail(tx, owner, await this.find(tx, owner, id));
    });
  }
}
