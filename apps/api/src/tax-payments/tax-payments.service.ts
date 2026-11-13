import { Inject, Injectable } from '@nestjs/common';
import {
  EDITABLE_TAX_PAYMENT_STATUSES,
  type ListResponse,
  type TaxPaymentCreate,
  type TaxPaymentDetailResponse,
  type TaxPaymentListQuery,
  type TaxPaymentPay,
  type TaxPaymentResponse,
  type TaxPaymentSource,
  type TaxPaymentStatus,
  type TaxPaymentUpdate,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { type Executor, iso, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { DeadlinesService } from '../deadlines/deadlines.service.js';
import { closeDerivedDeadlines, type DerivedOrigin, syncDerivedDeadline } from '../deadlines/derived-deadlines.js';
import { romeDate, taxPaymentDeadline } from '../deadlines/rules.js';

const { taxPayments } = schema;

type TaxPaymentRow = typeof taxPayments.$inferSelect;

function toTaxPaymentResponse(row: TaxPaymentRow): TaxPaymentResponse {
  return {
    id: row.id,
    form: 'f24',
    title: row.title,
    referenceYear: row.referenceYear,
    referencePeriod: row.referencePeriod,
    dueOn: row.dueOn,
    amount: row.amount,
    currency: row.currency,
    documentRef: row.documentRef,
    documentChecksum: row.documentChecksum,
    source: row.source as TaxPaymentSource,
    sourceRef: row.sourceRef,
    status: row.status as TaxPaymentStatus,
    paidOn: row.paidOn,
    receiptRef: row.receiptRef,
    confirmedBy: row.confirmedBy,
    note: row.note,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

const TAX_PAYMENT_NOT_FOUND = 'F24 non trovato.';

const origin = (id: string): DerivedOrigin => ({ kind: 'f24', table: 'tax_payments', id });

/**
 * F24 da pagare. L'importo è quello comunicato dal commercialista: il sistema non calcola tasse. Pagare è un atto del
 * proprietario fuori dal sistema (L3): qui si registra con data e quietanza, e la scadenza `f24` si chiude con la
 * quietanza come evidenza, nella stessa transazione. Nessuna cancellazione: un F24 si annulla.
 */
@Injectable()
export class TaxPaymentsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DeadlinesService) private readonly deadlines: DeadlinesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  async list(owner: OwnerContext, query: TaxPaymentListQuery): Promise<ListResponse<TaxPaymentResponse>> {
    const where = and(
      eq(taxPayments.organizationId, owner.organizationId),
      query.status ? eq(taxPayments.status, query.status) : undefined,
      query.referenceYear !== undefined ? eq(taxPayments.referenceYear, query.referenceYear) : undefined,
      query.source ? eq(taxPayments.source, query.source) : undefined,
      textSearch(query.q, [taxPayments.title]),
    );
    const [totalRow] = await this.db.select({ n: count() }).from(taxPayments).where(where);
    const rows = await this.db
      .select()
      .from(taxPayments)
      .where(where)
      .orderBy(desc(taxPayments.dueOn), desc(taxPayments.createdAt), asc(taxPayments.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toTaxPaymentResponse), total: totalRow?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  private async find(executor: Executor, owner: OwnerContext, id: string, lock = false): Promise<TaxPaymentRow> {
    if (!isUuid(id)) throw notFound(TAX_PAYMENT_NOT_FOUND);
    const query = executor
      .select()
      .from(taxPayments)
      .where(and(eq(taxPayments.id, id), eq(taxPayments.organizationId, owner.organizationId)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound(TAX_PAYMENT_NOT_FOUND);
    return row;
  }

  async get(owner: OwnerContext, id: string): Promise<TaxPaymentDetailResponse> {
    const taxPayment = await this.find(this.db, owner, id);
    return {
      ...toTaxPaymentResponse(taxPayment),
      deadlines: await this.deadlines.forOrigin(this.db, owner, 'tax_payments', taxPayment.id),
    };
  }

  /** Inserimento manuale: `source = manual`, subito da pagare, con la sua scadenza. */
  async create(owner: OwnerContext, input: TaxPaymentCreate): Promise<TaxPaymentResponse> {
    return this.db.transaction(async (tx) => {
      const now = this.now();
      const [row] = await tx
        .insert(taxPayments)
        .values({
          organizationId: owner.organizationId,
          form: 'f24',
          title: input.title,
          referenceYear: input.referenceYear,
          referencePeriod: input.referencePeriod ?? null,
          dueOn: input.dueOn,
          amount: input.amount,
          currency: input.currency,
          documentRef: input.documentRef ?? null,
          documentChecksum: input.documentChecksum ?? null,
          source: 'manual',
          status: 'to_pay',
          note: input.note ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!row) throw new Error('Inserimento dell\'F24 senza risultato');
      await this.syncDeadline(tx, owner, row, now);
      return toTaxPaymentResponse(row);
    });
  }

  /** Modifica di una bozza o di un F24 da pagare; la scadenza segue data e titolo. */
  async update(owner: OwnerContext, id: string, patch: TaxPaymentUpdate): Promise<TaxPaymentResponse> {
    return this.db.transaction(async (tx) => {
      const taxPayment = await this.find(tx, owner, id, true);
      if (!EDITABLE_TAX_PAYMENT_STATUSES.includes(taxPayment.status as TaxPaymentStatus)) {
        throw this.closed(taxPayment);
      }
      return this.write(tx, owner, taxPayment, patch);
    });
  }

  /**
   * Pagamento registrato: data e quietanza obbligatorie, confermato dal proprietario della sessione. Nella stessa
   * transazione la scadenza aperta si chiude con la quietanza come evidenza.
   */
  async pay(owner: OwnerContext, id: string, input: TaxPaymentPay): Promise<TaxPaymentResponse> {
    return this.db.transaction(async (tx) => {
      const taxPayment = await this.find(tx, owner, id, true);
      if (taxPayment.status === 'draft') {
        throw new DomainError('STATE_CONFLICT', 'L\'F24 è una bozza: va confermato prima di registrarne il pagamento.');
      }
      if (taxPayment.status !== 'to_pay') throw this.closed(taxPayment);
      if (input.paidOn > romeDate(this.clock.now())) {
        throw new DomainError('DATA_INVALID', 'Il pagamento si registra quando è avvenuto: la data non può essere futura.', 'paidOn');
      }
      const now = this.now();
      await closeDerivedDeadlines(tx, owner, origin(taxPayment.id), `Quietanza: ${input.receiptRef}`, now);
      return this.write(tx, owner, taxPayment, {
        status: 'paid',
        paidOn: input.paidOn,
        receiptRef: input.receiptRef,
        confirmedBy: owner.userId,
      });
    });
  }

  /** Annullamento di una bozza o di un F24 da pagare: la scadenza aperta si annulla. */
  async cancel(owner: OwnerContext, id: string): Promise<TaxPaymentResponse> {
    return this.db.transaction(async (tx) => {
      const taxPayment = await this.find(tx, owner, id, true);
      if (!EDITABLE_TAX_PAYMENT_STATUSES.includes(taxPayment.status as TaxPaymentStatus)) {
        throw this.closed(taxPayment);
      }
      return this.write(tx, owner, taxPayment, { status: 'cancelled' });
    });
  }

  /**
   * Conferma di una bozza (preparata dalla lettura della posta): diventa da pagare ed entra nello scadenzario. Importo
   * e scadenza li decide il proprietario: se la bozza non li ha (non letti con certezza dal PDF), la conferma si rifiuta
   * finché non li completa con la modifica.
   */
  async confirm(owner: OwnerContext, id: string): Promise<TaxPaymentResponse> {
    return this.db.transaction(async (tx) => {
      const taxPayment = await this.find(tx, owner, id, true);
      if (taxPayment.status !== 'draft') {
        throw new DomainError('STATE_CONFLICT', `L'F24 non è una bozza (${taxPayment.status}): non c'è nulla da confermare.`);
      }
      if (taxPayment.amount === null) {
        throw new DomainError('DATA_INVALID', "Manca l'importo: completalo dal modello F24 prima di confermare.", 'amount');
      }
      if (taxPayment.dueOn === null) {
        throw new DomainError('DATA_INVALID', 'Manca la scadenza: completala dal modello F24 prima di confermare.', 'dueOn');
      }
      return this.write(tx, owner, taxPayment, { status: 'to_pay' });
    });
  }

  private closed(row: TaxPaymentRow): DomainError {
    return new DomainError(
      'STATE_CONFLICT',
      `L'F24 è ${row.status === 'paid' ? 'pagato' : row.status === 'cancelled' ? 'annullato' : row.status}: non cambia più.`,
    );
  }

  /** Scrive le modifiche e riallinea la scadenza, nella stessa transazione. */
  private async write(
    tx: Executor,
    owner: OwnerContext,
    taxPayment: TaxPaymentRow,
    changes: Partial<Omit<TaxPaymentRow, 'id' | 'organizationId' | 'createdAt' | 'updatedAt'>>,
  ): Promise<TaxPaymentResponse> {
    const now = this.now();
    const [row] = await tx
      .update(taxPayments)
      .set({ ...changes, updatedAt: now })
      .where(eq(taxPayments.id, taxPayment.id))
      .returning();
    if (!row) throw notFound(TAX_PAYMENT_NOT_FOUND);
    await this.syncDeadline(tx, owner, row, now);
    return toTaxPaymentResponse(row);
  }

  private syncDeadline(executor: Executor, owner: OwnerContext, row: TaxPaymentRow, now: string) {
    return syncDerivedDeadline(
      executor,
      owner,
      origin(row.id),
      taxPaymentDeadline({ ...row, status: row.status as TaxPaymentStatus }),
      now,
    );
  }
}
