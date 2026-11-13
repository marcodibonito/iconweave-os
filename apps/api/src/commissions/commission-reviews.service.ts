import { Inject, Injectable } from '@nestjs/common';
import type {
  CommissionReviewClose,
  CommissionReviewDetailResponse,
  CommissionReviewListQuery,
  CommissionReviewResponse,
  CommissionReviewStatus,
  ListResponse,
} from '@iconweave/contracts';
import { checkReversals, formatCents, parseCents, roundHalfUp } from '@iconweave/core';
import { and, asc, count, desc, eq, lockCommissions, schema, sql } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { type Executor, iso, isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { amountsOf, applyRule, type CommissionRecord, selectCommissions, toCommissionResponse } from './commission-records.js';

const { commissionCreditNoteReviews: reviews, commissions, invoices, contracts, clients } = schema;

const REVIEW_NOT_FOUND = 'Esame della nota di credito non trovato.';

const columns = {
  review: reviews,
  clientName: clients.name,
  number: invoices.number,
  issueDate: invoices.issueDate,
  netAmount: invoices.netAmount,
  totalAmount: invoices.totalAmount,
  currency: invoices.currency,
  missingSince: invoices.missingSince,
};

type ReviewRow = {
  review: typeof reviews.$inferSelect;
  clientName: string;
  number: string;
  issueDate: string;
  netAmount: string;
  totalAmount: string;
  currency: string;
  missingSince: string | null;
};

function toReviewResponse(row: ReviewRow): CommissionReviewResponse {
  const { review } = row;
  return {
    id: review.id,
    status: review.status as CommissionReviewStatus,
    clientId: review.clientId,
    clientName: row.clientName,
    creditNote: {
      id: review.creditNoteId,
      number: row.number,
      issueDate: row.issueDate,
      netAmount: row.netAmount,
      totalAmount: row.totalAmount,
      currency: row.currency,
      missingSince: isoOrNull(row.missingSince),
    },
    openedAt: iso(review.openedAt),
    closedAt: isoOrNull(review.closedAt),
    closedBy: review.closedBy,
    resolutionNote: review.resolutionNote,
  };
}

/**
 * Esami delle note di credito: li apre il ricalcolo per ogni nota emessa a un cliente con righe di maturato (le note
 * non generano provvigioni e Fatture in Cloud non dice sempre a quale fattura si riferiscono). Li chiude il proprietario:
 * storno totale o parziale di una o più righe, oppure «nessun effetto» con il motivo. Nessuno storno automatico; uno
 * storno è una riga negativa collegata, mai una modifica della riga originale.
 */
@Injectable()
export class CommissionReviewsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  private select(executor: Executor) {
    return executor
      .select(columns)
      .from(reviews)
      .innerJoin(invoices, and(eq(invoices.organizationId, reviews.organizationId), eq(invoices.id, reviews.creditNoteId)))
      .innerJoin(clients, and(eq(clients.organizationId, reviews.organizationId), eq(clients.id, reviews.clientId)));
  }

  async list(owner: OwnerContext, query: CommissionReviewListQuery): Promise<ListResponse<CommissionReviewResponse>> {
    const where = and(
      eq(reviews.organizationId, owner.organizationId),
      query.status ? eq(reviews.status, query.status) : undefined,
      query.clientId ? eq(reviews.clientId, query.clientId) : undefined,
    );
    const [total] = await this.db.select({ n: count() }).from(reviews).where(where);
    const rows = await this.select(this.db)
      .where(where)
      // aperti prima, poi i più recenti
      .orderBy(sql`(${reviews.status} = 'open') desc`, desc(reviews.openedAt), asc(reviews.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toReviewResponse), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  private async find(executor: Executor, owner: OwnerContext, id: string, lock = false): Promise<ReviewRow> {
    if (!isUuid(id)) throw notFound(REVIEW_NOT_FOUND);
    if (lock) {
      await executor
        .select({ id: reviews.id })
        .from(reviews)
        .where(and(eq(reviews.organizationId, owner.organizationId), eq(reviews.id, id)))
        .for('update');
    }
    const [row] = await this.select(executor).where(and(eq(reviews.organizationId, owner.organizationId), eq(reviews.id, id)));
    if (!row) throw notFound(REVIEW_NOT_FOUND);
    return row;
  }

  async get(owner: OwnerContext, id: string): Promise<CommissionReviewDetailResponse> {
    return this.detail(this.db, owner, await this.find(this.db, owner, id));
  }

  private async detail(executor: Executor, owner: OwnerContext, row: ReviewRow): Promise<CommissionReviewDetailResponse> {
    const reversible = row.review.status === 'open' ? await this.reversible(executor, owner, row) : [];
    const reversals = await selectCommissions(executor)
      .where(and(eq(commissions.organizationId, owner.organizationId), eq(commissions.creditNoteReviewId, row.review.id)))
      .orderBy(asc(commissions.createdAt), asc(commissions.id));
    return {
      ...toReviewResponse(row),
      reversibleCommissions: reversible.map(toCommissionResponse),
      reversals: reversals.map(toCommissionResponse),
    };
  }

  /**
   * Righe stornabili da questo esame: maturato dello stesso cliente, con il fatto d'origine (emissione della fattura o
   * firma del contratto) non successivo alla nota, e residuo stornabile positivo.
   */
  private async reversible(executor: Executor, owner: OwnerContext, row: ReviewRow): Promise<CommissionRecord[]> {
    const records = await selectCommissions(executor)
      .leftJoin(invoices, and(eq(invoices.organizationId, commissions.organizationId), eq(invoices.id, commissions.invoiceId)))
      .leftJoin(contracts, and(eq(contracts.organizationId, commissions.organizationId), eq(contracts.id, commissions.contractId)))
      .where(
        and(
          eq(commissions.organizationId, owner.organizationId),
          eq(commissions.kind, 'accrual'),
          sql`coalesce(${invoices.clientId}, ${contracts.clientId}) = ${row.review.clientId}`,
          sql`coalesce(${invoices.issueDate}, ${contracts.signedOn}, ${commissions.accruedOn}) <= ${row.issueDate}`,
        ),
      )
      .orderBy(asc(commissions.accruedOn), asc(commissions.id));
    return records.filter((record) => amountsOf(record).reversible > 0n);
  }

  async close(owner: OwnerContext, id: string, input: CommissionReviewClose): Promise<CommissionReviewDetailResponse> {
    return this.db.transaction(async (tx) => {
      await lockCommissions(tx, owner.organizationId);
      const row = await this.find(tx, owner, id, true);
      if (row.review.status !== 'open') {
        throw new DomainError('STATE_CONFLICT', `L'esame è già chiuso (${row.review.status}).`, 'status');
      }
      const now = this.clock.now().toISOString();
      if (input.outcome === 'reversed') {
        const candidates = new Map((await this.reversible(tx, owner, row)).map((record) => [record.row.id, record]));
        const items = input.reversals.map((item) => ({ commissionId: item.commissionId, amount: parseCents(item.amount) }));
        applyRule('reversals', () =>
          checkReversals(items, new Map([...candidates].map(([key, record]) => [key, { reversible: amountsOf(record).reversible }]))),
        );
        for (const item of items) {
          const original = candidates.get(item.commissionId) as CommissionRecord;
          const amounts = amountsOf(original);
          const base = parseCents(original.row.baseAmount);
          await tx.insert(commissions).values({
            organizationId: owner.organizationId,
            agreementId: original.row.agreementId,
            supplierId: original.row.supplierId,
            kind: 'reversal',
            reversesId: original.row.id,
            creditNoteReviewId: row.review.id,
            invoiceId: row.review.creditNoteId,
            // quota della base corrispondente allo storno, arrotondata al centesimo
            baseAmount: formatCents(-roundHalfUp(base * item.amount, amounts.amount)),
            amount: formatCents(-item.amount),
            currency: original.row.currency,
            accruedOn: row.issueDate,
            status: 'accrued',
            createdAt: now,
            updatedAt: now,
          });
          // già pagata in parte e ora senza residuo ⇒ pagata
          const residual = amounts.residual - item.amount;
          if (original.row.status === 'payable' && residual === 0n && amounts.paid > 0n) {
            await tx
              .update(commissions)
              .set({ status: 'paid', updatedAt: now })
              .where(and(eq(commissions.organizationId, owner.organizationId), eq(commissions.id, original.row.id)));
          }
        }
      }
      await tx
        .update(reviews)
        .set({ status: input.outcome, closedAt: now, closedBy: owner.userId, resolutionNote: input.note ?? null })
        .where(and(eq(reviews.organizationId, owner.organizationId), eq(reviews.id, id)));
      return this.detail(tx, owner, await this.find(tx, owner, id));
    });
  }
}
