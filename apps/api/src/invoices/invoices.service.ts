import { Inject, Injectable } from '@nestjs/common';
import type {
  InstallmentStatus,
  InvoiceDetailResponse,
  InvoiceDirection,
  InvoiceDocumentType,
  InvoiceCurrencyTotal,
  InvoiceListQuery,
  InvoiceListResponse,
  InvoiceMonthlySummaryQuery,
  InvoiceMonthlySummaryResponse,
  InvoicePaymentStatus,
  InvoicePeriodTotals,
  InvoiceResponse,
  InvoiceUpdate,
} from '@iconweave/contracts';
import { and, asc, desc, eq, gte, lte, type SQL, schema, sql } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { CommissionsService } from '../commissions/commissions.service.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { type Executor, iso, isoOrNull, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { DeadlinesService } from '../deadlines/deadlines.service.js';
import { readInstallmentReconciliations } from '../payment-matches/payment-match-views.js';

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
    category: invoice.category,
    missingSince: isoOrNull(invoice.missingSince),
    importedAt: iso(invoice.importedAt),
    updatedAt: iso(invoice.updatedAt),
  };
}

/** Filtri comuni a elenco e riepilogo per mese: le stesse condizioni, così i numeri coincidono sempre. */
type InvoiceFilters = Pick<InvoiceListQuery, 'direction' | 'documentType' | 'paymentStatus' | 'clientId' | 'supplierId' | 'q'>;

function filterConditions(owner: OwnerContext, query: InvoiceFilters): SQL | undefined {
  return and(
    eq(invoices.organizationId, owner.organizationId),
    query.direction ? eq(invoices.direction, query.direction) : undefined,
    query.documentType ? eq(invoices.documentType, query.documentType) : undefined,
    query.paymentStatus ? eq(invoiceBalances.paymentStatus, query.paymentStatus) : undefined,
    query.clientId ? eq(invoices.clientId, query.clientId) : undefined,
    query.supplierId ? eq(invoices.supplierId, query.supplierId) : undefined,
    // Numero del documento o nome della controparte (cliente per le emesse, fornitore per le ricevute).
    textSearch(query.q, [invoices.number, clients.name, suppliers.name]),
  );
}

/** Anno e mese della data del documento (data senza ora: nessuna conversione di fuso). */
const issueYear = sql<number>`extract(year from ${invoices.issueDate})::int`;
const issueMonth = sql<number>`extract(month from ${invoices.issueDate})::int`;
/** Importo del documento con il segno: le note di credito si sottraggono. */
const signed = (amount: SQL) => sql`case when ${invoices.documentType} = 'credit_note' then -(${amount}) else ${amount} end`;
const signedTotal = signed(sql`${invoices.totalAmount}`);

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

interface SummaryRow {
  year: number;
  month: number | null;
  currency: string;
  count: number;
  amount: string;
}

/** Totali di un periodo dalle righe aggregate (una per valuta): conteggio di tutte le valute, importi mai sommati tra valute. */
function periodTotals(rows: readonly SummaryRow[]): InvoicePeriodTotals {
  const byCurrency: InvoiceCurrencyTotal[] = rows
    .map((row) => ({ currency: row.currency, count: row.count, amount: row.amount }))
    .sort((a, b) => compareText(a.currency, b.currency));
  return { count: byCurrency.reduce((sum, item) => sum + item.count, 0), byCurrency };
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

  /**
   * Pagina dell'elenco e totali dell'intero insieme filtrato (tutte le pagine): una lettura aggregata per valuta, con
   * somme esatte di imponibile, IVA, totale, dovuto e residuo e le note di credito sottratte, come nella fascia dei mesi.
   */
  async list(owner: OwnerContext, query: InvoiceListQuery): Promise<InvoiceListResponse> {
    const where = and(
      filterConditions(owner, query),
      query.from ? gte(invoices.issueDate, query.from) : undefined,
      query.to ? lte(invoices.issueDate, query.to) : undefined,
    );
    const sums = await this.db
      .select({
        currency: invoices.currency,
        count: sql<number>`count(*)::int`,
        netAmount: sql<string>`sum(${signed(sql`${invoices.netAmount}`)})::numeric(18,2)::text`,
        vatAmount: sql<string>`sum(${signed(sql`${invoices.vatAmount}`)})::numeric(18,2)::text`,
        totalAmount: sql<string>`sum(${signedTotal})::numeric(18,2)::text`,
        dueAmount: sql<string>`sum(${signed(sql`${invoiceBalances.dueAmount}`)})::numeric(18,2)::text`,
        openAmount: sql<string>`sum(${signed(sql`${invoiceBalances.openAmount}`)})::numeric(18,2)::text`,
      })
      .from(invoices)
      .innerJoin(invoiceBalances, eq(invoiceBalances.invoiceId, invoices.id))
      .leftJoin(clients, and(eq(clients.id, invoices.clientId), eq(clients.organizationId, invoices.organizationId)))
      .leftJoin(suppliers, and(eq(suppliers.id, invoices.supplierId), eq(suppliers.organizationId, invoices.organizationId)))
      .where(where)
      .groupBy(invoices.currency);
    const byCurrency = sums.sort((a, b) => compareText(a.currency, b.currency));
    const total = byCurrency.reduce((n, item) => n + item.count, 0);
    const rows = await this.select(this.db)
      .where(where)
      .orderBy(desc(invoices.issueDate), desc(invoices.number), asc(invoices.id))
      .limit(query.limit)
      .offset(query.offset);
    return {
      items: rows.map(toInvoiceResponse),
      total,
      limit: query.limit,
      offset: query.offset,
      totals: { count: total, byCurrency },
    };
  }

  /**
   * Riepilogo per mese di un anno, con anno precedente e successivo, per un verso e con gli stessi filtri
   * dell'elenco. Una sola lettura aggregata (grouping sets: per anno, mese e valuta, e per anno e valuta), somme
   * esatte in `numeric` nel database. Come l'elenco, conta anche i documenti non più presenti in Fatture in Cloud.
   */
  async monthlySummary(owner: OwnerContext, query: InvoiceMonthlySummaryQuery): Promise<InvoiceMonthlySummaryResponse> {
    const { year } = query;
    const rows: SummaryRow[] = await this.db
      .select({
        year: issueYear,
        month: sql<number | null>`case when grouping(${issueMonth}) = 0 then ${issueMonth} end`,
        currency: invoices.currency,
        count: sql<number>`count(*)::int`,
        amount: sql<string>`sum(${signedTotal})::numeric(18,2)::text`,
      })
      .from(invoices)
      .innerJoin(invoiceBalances, eq(invoiceBalances.invoiceId, invoices.id))
      .leftJoin(clients, and(eq(clients.id, invoices.clientId), eq(clients.organizationId, invoices.organizationId)))
      .leftJoin(suppliers, and(eq(suppliers.id, invoices.supplierId), eq(suppliers.organizationId, invoices.organizationId)))
      .where(
        and(
          filterConditions(owner, query),
          gte(invoices.issueDate, `${year - 1}-01-01`),
          lte(invoices.issueDate, `${year + 1}-12-31`),
        ),
      )
      .groupBy(sql`grouping sets ((${issueYear}, ${issueMonth}, ${invoices.currency}), (${issueYear}, ${invoices.currency}))`);
    const yearRows = (wanted: number) => rows.filter((row) => row.year === wanted && row.month === null);
    return {
      direction: query.direction,
      year,
      months: Array.from({ length: 12 }, (_, index) => ({
        month: index + 1,
        ...periodTotals(rows.filter((row) => row.year === year && row.month === index + 1)),
      })),
      total: periodTotals(yearRows(year)),
      previousYear: { year: year - 1, ...periodTotals(yearRows(year - 1)) },
      nextYear: { year: year + 1, ...periodTotals(yearRows(year + 1)) },
    };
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
    const reconciliations = await readInstallmentReconciliations(executor, owner.organizationId, payments.map((payment) => payment.id));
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
          reconciliation: reconciliations.get(payment.id) ?? { situation: null, open: false, notOpenReasons: [], allocated: '0.00', residual: payment.amount, matches: [] },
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
