import { Inject, Injectable } from '@nestjs/common';
import type {
  DeadlineClose,
  DeadlineCreate,
  DeadlineKind,
  DeadlineListQuery,
  DeadlineOrigin,
  DeadlineResponse,
  DeadlineStatus,
  DeadlineSummaryQuery,
  DeadlineSummaryResponse,
  DeadlineUpdate,
  DeadlineView,
  ListResponse,
} from '@iconweave/contracts';
import { and, asc, count, eq, gte, inArray, lt, lte, schema, type SQL, sql } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { type Executor, iso, isoOrNull, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { DEFAULT_NOTICE_DAYS, deadlineState, invoiceDocumentLabel, noticeFrom, romeDate } from './rules.js';

const { clients, contracts, deadlines, invoicePayments, invoices, subscriptions, suppliers, taxPayments } = schema;

type DeadlineRow = typeof deadlines.$inferSelect;

const DEADLINE_NOT_FOUND = 'Scadenza non trovata.';

const isDerived = (row: DeadlineRow) => row.kind !== 'manual' || row.originId !== null;

/** Condizione SQL di una vista, alla data `today` (le stesse regole di `deadlineState`). */
function viewCondition(view: DeadlineView, today: string): SQL | undefined {
  const open = eq(deadlines.status, 'open');
  const inNotice = sql`${deadlines.dueOn} - ${deadlines.noticeDays} <= ${today}::date`;
  switch (view) {
    case 'open':
      return open;
    case 'upcoming':
      return and(open, gte(deadlines.dueOn, today));
    case 'due_soon':
      return and(open, gte(deadlines.dueOn, today), inNotice);
    case 'overdue':
      return and(open, lt(deadlines.dueOn, today));
    case 'closed':
    case 'cancelled':
      return eq(deadlines.status, view);
    case 'all':
      return undefined;
  }
}

/**
 * Scadenzario. Le scadenze manuali si creano, modificano e annullano da qui; quelle generate dai record
 * (contratti, abbonamenti, F24, e in futuro fatture e provvigioni) si modificano dal record di origine, ma si possono
 * chiudere con un'evidenza. "In scadenza" e "scaduta" si calcolano, non si salvano.
 */
@Injectable()
export class DeadlinesService {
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

  /** Oggi, nel fuso dell'azienda. */
  today(): string {
    return romeDate(this.clock.now());
  }

  async list(owner: OwnerContext, query: DeadlineListQuery): Promise<ListResponse<DeadlineResponse>> {
    const today = this.today();
    const where = and(
      eq(deadlines.organizationId, owner.organizationId),
      viewCondition(query.view, today),
      query.kind ? eq(deadlines.kind, query.kind) : undefined,
      query.from ? gte(deadlines.dueOn, query.from) : undefined,
      query.to ? lte(deadlines.dueOn, query.to) : undefined,
      textSearch(query.q, [deadlines.title]),
    );
    const [totalRow] = await this.db.select({ n: count() }).from(deadlines).where(where);
    const rows = await this.db
      .select()
      .from(deadlines)
      .where(where)
      .orderBy(asc(deadlines.dueOn), asc(deadlines.createdAt), asc(deadlines.id))
      .limit(query.limit)
      .offset(query.offset);
    return {
      items: await this.toResponses(this.db, owner, rows, today),
      total: totalRow?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /** Conteggi per stato calcolato, per la pagina iniziale. */
  async summary(owner: OwnerContext, query: DeadlineSummaryQuery): Promise<DeadlineSummaryResponse> {
    const today = this.today();
    const isOpen = sql`${deadlines.status} = 'open'`;
    const notice = sql`${deadlines.dueOn} - ${deadlines.noticeDays}`;
    const counter = (condition: SQL) => sql<number>`count(*) filter (where ${condition})`.mapWith(Number);
    const [row] = await this.db
      .select({
        open: counter(sql`${isOpen} and ${notice} > ${today}::date`),
        due_soon: counter(sql`${isOpen} and ${deadlines.dueOn} >= ${today}::date and ${notice} <= ${today}::date`),
        overdue: counter(sql`${isOpen} and ${deadlines.dueOn} < ${today}::date`),
        closed: counter(sql`${deadlines.status} = 'closed'`),
        cancelled: counter(sql`${deadlines.status} = 'cancelled'`),
      })
      .from(deadlines)
      .where(
        and(eq(deadlines.organizationId, owner.organizationId), query.kind ? eq(deadlines.kind, query.kind) : undefined),
      );
    return {
      today,
      counts: {
        open: row?.open ?? 0,
        due_soon: row?.due_soon ?? 0,
        overdue: row?.overdue ?? 0,
        closed: row?.closed ?? 0,
        cancelled: row?.cancelled ?? 0,
      },
    };
  }

  async get(owner: OwnerContext, id: string): Promise<DeadlineResponse> {
    return this.toResponse(this.db, owner, await this.find(this.db, owner, id));
  }

  /** Tutte le scadenze generate da un record (anche chiuse e annullate), per il dettaglio del record. */
  async forOrigin(executor: Executor, owner: OwnerContext, table: string, id: string): Promise<DeadlineResponse[]> {
    const rows = await executor
      .select()
      .from(deadlines)
      .where(
        and(
          eq(deadlines.organizationId, owner.organizationId),
          eq(deadlines.originTable, table),
          eq(deadlines.originId, id),
        ),
      )
      .orderBy(asc(deadlines.dueOn), asc(deadlines.createdAt), asc(deadlines.id));
    return this.toResponses(executor, owner, rows, this.today());
  }

  /** Scadenza manuale: tipo `manual`, senza origine, responsabile il proprietario. */
  async create(owner: OwnerContext, input: DeadlineCreate): Promise<DeadlineResponse> {
    const now = this.now();
    const [row] = await this.db
      .insert(deadlines)
      .values({
        organizationId: owner.organizationId,
        kind: 'manual',
        title: input.title,
        dueOn: input.dueOn,
        noticeDays: input.noticeDays ?? DEFAULT_NOTICE_DAYS.manual,
        ownerUserId: owner.userId,
        status: 'open',
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('Inserimento della scadenza senza risultato');
    return this.toResponse(this.db, owner, row);
  }

  async update(owner: OwnerContext, id: string, patch: DeadlineUpdate): Promise<DeadlineResponse> {
    return this.db.transaction(async (tx) => {
      const deadline = await this.find(tx, owner, id, true);
      if (isDerived(deadline)) {
        throw new DomainError(
          'STATE_CONFLICT',
          'La scadenza è generata da un record: si modifica dal record di origine (si può solo chiudere con un\'evidenza).',
        );
      }
      this.assertOpen(deadline);
      const [row] = await tx
        .update(deadlines)
        .set({ ...patch, updatedAt: this.now() })
        .where(eq(deadlines.id, deadline.id))
        .returning();
      if (!row) throw notFound(DEADLINE_NOT_FOUND);
      return this.toResponse(tx, owner, row);
    });
  }

  /** Chiusura con evidenza obbligatoria, per qualsiasi tipo di scadenza aperta. */
  async close(owner: OwnerContext, id: string, input: DeadlineClose): Promise<DeadlineResponse> {
    return this.db.transaction(async (tx) => {
      const deadline = await this.find(tx, owner, id, true);
      this.assertOpen(deadline);
      const now = this.now();
      const [row] = await tx
        .update(deadlines)
        .set({ status: 'closed', closedAt: now, closedBy: owner.userId, closureEvidence: input.evidence, updatedAt: now })
        .where(eq(deadlines.id, deadline.id))
        .returning();
      if (!row) throw notFound(DEADLINE_NOT_FOUND);
      return this.toResponse(tx, owner, row);
    });
  }

  /** Annullamento: solo per le manuali aperte. Le derivate si annullano dal record (disdetta, cessazione, …). */
  async cancel(owner: OwnerContext, id: string): Promise<DeadlineResponse> {
    return this.db.transaction(async (tx) => {
      const deadline = await this.find(tx, owner, id, true);
      if (isDerived(deadline)) {
        throw new DomainError(
          'STATE_CONFLICT',
          'La scadenza è generata da un record: si annulla dal record di origine (per esempio con la disdetta).',
        );
      }
      this.assertOpen(deadline);
      const [row] = await tx
        .update(deadlines)
        .set({ status: 'cancelled', updatedAt: this.now() })
        .where(eq(deadlines.id, deadline.id))
        .returning();
      if (!row) throw notFound(DEADLINE_NOT_FOUND);
      return this.toResponse(tx, owner, row);
    });
  }

  private async find(executor: Executor, owner: OwnerContext, id: string, lock = false): Promise<DeadlineRow> {
    if (!isUuid(id)) throw notFound(DEADLINE_NOT_FOUND);
    const query = executor
      .select()
      .from(deadlines)
      .where(and(eq(deadlines.id, id), eq(deadlines.organizationId, owner.organizationId)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound(DEADLINE_NOT_FOUND);
    return row;
  }

  private assertOpen(row: DeadlineRow): void {
    if (row.status !== 'open') {
      throw new DomainError('STATE_CONFLICT', `La scadenza è ${row.status === 'closed' ? 'chiusa' : 'annullata'}: non cambia più.`);
    }
  }

  private async toResponse(executor: Executor, owner: OwnerContext, row: DeadlineRow): Promise<DeadlineResponse> {
    const [response] = await this.toResponses(executor, owner, [row], this.today());
    if (!response) throw new Error('Scadenza senza risposta');
    return response;
  }

  /** Risposte con lo stato calcolato a `today` e i dati essenziali dei record di origine (letti in blocco). */
  private async toResponses(
    executor: Executor,
    owner: OwnerContext,
    rows: DeadlineRow[],
    today: string,
  ): Promise<DeadlineResponse[]> {
    const origins = await this.loadOrigins(executor, owner, rows);
    return rows.map((row) => {
      const status = row.status as DeadlineStatus;
      let origin: DeadlineOrigin | null = null;
      if (row.originTable && row.originId) {
        origin = origins.get(`${row.originTable}:${row.originId}`) ?? {
          table: row.originTable,
          id: row.originId,
          found: false,
          label: null,
          status: null,
          counterparty: null,
          amount: null,
          currency: null,
        };
      }
      return {
        id: row.id,
        kind: row.kind as DeadlineKind,
        title: row.title,
        dueOn: row.dueOn,
        noticeDays: row.noticeDays,
        noticeFrom: noticeFrom(row.dueOn, row.noticeDays),
        status,
        state: deadlineState({ status, dueOn: row.dueOn, noticeDays: row.noticeDays }, today),
        origin,
        ownerUserId: row.ownerUserId,
        closedAt: isoOrNull(row.closedAt),
        closedBy: row.closedBy,
        closureEvidence: row.closureEvidence,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
      };
    });
  }

  private async loadOrigins(
    executor: Executor,
    owner: OwnerContext,
    rows: DeadlineRow[],
  ): Promise<Map<string, DeadlineOrigin>> {
    const ids = (table: string) => [
      ...new Set(rows.filter((r) => r.originTable === table && r.originId).map((r) => r.originId as string)),
    ];
    const result = new Map<string, DeadlineOrigin>();
    const put = (table: string, origin: Omit<DeadlineOrigin, 'table' | 'found'>) =>
      result.set(`${table}:${origin.id}`, { table, found: true, ...origin });

    const contractIds = ids('contracts');
    if (contractIds.length) {
      const found = await executor
        .select({
          id: contracts.id,
          code: contracts.code,
          title: contracts.title,
          status: contracts.status,
          amount: contracts.totalAmount,
          currency: contracts.currency,
          client: clients.name,
        })
        .from(contracts)
        .innerJoin(clients, and(eq(clients.id, contracts.clientId), eq(clients.organizationId, contracts.organizationId)))
        .where(and(eq(contracts.organizationId, owner.organizationId), inArray(contracts.id, contractIds)));
      for (const c of found) {
        put('contracts', {
          id: c.id,
          label: `${c.code} · ${c.title}`,
          status: c.status,
          counterparty: c.client,
          amount: c.amount,
          currency: c.currency,
        });
      }
    }

    const subscriptionIds = ids('subscriptions');
    if (subscriptionIds.length) {
      const found = await executor
        .select({
          id: subscriptions.id,
          serviceName: subscriptions.serviceName,
          status: subscriptions.status,
          amount: subscriptions.amount,
          currency: subscriptions.currency,
          client: clients.name,
          supplier: suppliers.name,
        })
        .from(subscriptions)
        .leftJoin(clients, and(eq(clients.id, subscriptions.clientId), eq(clients.organizationId, subscriptions.organizationId)))
        .leftJoin(
          suppliers,
          and(eq(suppliers.id, subscriptions.supplierId), eq(suppliers.organizationId, subscriptions.organizationId)),
        )
        .where(and(eq(subscriptions.organizationId, owner.organizationId), inArray(subscriptions.id, subscriptionIds)));
      for (const s of found) {
        put('subscriptions', {
          id: s.id,
          label: s.serviceName,
          status: s.status,
          counterparty: s.client ?? s.supplier,
          amount: s.amount,
          currency: s.currency,
        });
      }
    }

    const taxPaymentIds = ids('tax_payments');
    if (taxPaymentIds.length) {
      const found = await executor
        .select({
          id: taxPayments.id,
          title: taxPayments.title,
          status: taxPayments.status,
          amount: taxPayments.amount,
          currency: taxPayments.currency,
        })
        .from(taxPayments)
        .where(and(eq(taxPayments.organizationId, owner.organizationId), inArray(taxPayments.id, taxPaymentIds)));
      for (const t of found) {
        put('tax_payments', {
          id: t.id,
          label: t.title,
          status: t.status,
          counterparty: null,
          amount: t.amount,
          currency: t.currency,
        });
      }
    }

    // Rate delle fatture importate da Fatture in Cloud: la fattura e la controparte.
    const paymentIds = ids('invoice_payments');
    if (paymentIds.length) {
      const found = await executor
        .select({
          id: invoicePayments.id,
          status: invoicePayments.status,
          removedAt: invoicePayments.removedAt,
          amount: invoicePayments.amount,
          currency: invoicePayments.currency,
          invoiceId: invoices.id,
          number: invoices.number,
          direction: invoices.direction,
          documentType: invoices.documentType,
          client: clients.name,
          supplier: suppliers.name,
        })
        .from(invoicePayments)
        .innerJoin(
          invoices,
          and(eq(invoices.id, invoicePayments.invoiceId), eq(invoices.organizationId, invoicePayments.organizationId)),
        )
        .leftJoin(clients, and(eq(clients.id, invoices.clientId), eq(clients.organizationId, invoices.organizationId)))
        .leftJoin(suppliers, and(eq(suppliers.id, invoices.supplierId), eq(suppliers.organizationId, invoices.organizationId)))
        .where(and(eq(invoicePayments.organizationId, owner.organizationId), inArray(invoicePayments.id, paymentIds)));
      for (const p of found) {
        put('invoice_payments', {
          id: p.id,
          label: invoiceDocumentLabel(
            p.direction === 'issued' ? 'issued' : 'received',
            p.documentType === 'credit_note' ? 'credit_note' : 'invoice',
            p.number,
          ),
          status: p.removedAt ? 'removed' : p.status,
          counterparty: p.client ?? p.supplier,
          amount: p.amount,
          currency: p.currency,
          // La fattura della rata: letta con la stessa condizione sull'azienda (join su organization_id).
          invoiceId: p.invoiceId,
        });
      }
    }
    return result;
  }
}
