import { Inject, Injectable } from '@nestjs/common';
import type { BankTransactionListQuery, BankTransactionListResponse, BankTransactionResponse } from '@iconweave/contracts';
import { and, desc, eq, gt, gte, lt, lte, movementIdsInSituations, schema, sql } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { notFound } from '../common/domain-error.js';
import { isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { readMovementReconciliations } from '../payment-matches/payment-match-views.js';
import { readTransactionLinks, toBankTransactionResponse } from './bank-records.js';

const { bankAccounts, bankTransactions } = schema;

const TRANSACTION_NOT_FOUND = 'Movimento non trovato.';

/** Filtro `match` ⇒ situazioni del movimento (riconciliazione, puntata 57). */
const MATCH_SITUATIONS = { unmatched: ['unmatched'], matched: ['matched'], partial: ['partially_matched'] } as const;

/** Giroconto confermato che coinvolge il movimento (per il filtro `transfer`). */
const confirmedTransfer = sql`
  select 1 from internal_transfers t
  where t.organization_id = ${bankTransactions.organizationId} and t.status = 'confirmed'
    and (t.outgoing_transaction_id = ${bankTransactions.id} or t.incoming_transaction_id = ${bankTransactions.id})`;

/** Ordine: dal più recente; la commissione subito dopo il suo lordo. */
const transactionOrder = [
  desc(bankTransactions.bookingDate),
  desc(bankTransactions.createdAt),
  sql`coalesce(${bankTransactions.parentTransactionId}, ${bankTransactions.id}) desc`,
  sql`(${bankTransactions.entryKind} = 'fee') asc`,
];

const accountJoin = and(eq(bankAccounts.organizationId, bankTransactions.organizationId), eq(bankAccounts.id, bankTransactions.accountId));

/**
 * Movimenti bancari in sola lettura, dal più recente. I totali sono somme esatte di PostgreSQL su tutti i movimenti
 * filtrati (non solo la pagina): entrate, uscite (negative) e saldo, mai ricalcolati in virgola mobile.
 */
@Injectable()
export class BankTransactionsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async list(owner: OwnerContext, query: BankTransactionListQuery): Promise<BankTransactionListResponse> {
    const empty = (): BankTransactionListResponse => ({
      items: [],
      total: 0,
      limit: query.limit,
      offset: query.offset,
      totals: { count: 0, currency: 'EUR', incoming: '0.00', outgoing: '0.00', net: '0.00' },
    });
    // identificativi malformati: nessun movimento (come un conto o un caricamento che non esiste)
    if ((query.accountId !== undefined && !isUuid(query.accountId)) || (query.importId !== undefined && !isUuid(query.importId))) {
      return empty();
    }
    const where = and(
      eq(bankTransactions.organizationId, owner.organizationId),
      query.accountId ? eq(bankTransactions.accountId, query.accountId) : undefined,
      query.importId ? eq(bankTransactions.importId, query.importId) : undefined,
      query.from ? gte(bankTransactions.bookingDate, query.from) : undefined,
      query.to ? lte(bankTransactions.bookingDate, query.to) : undefined,
      query.direction === 'incoming' ? gt(bankTransactions.amount, '0') : undefined,
      query.direction === 'outgoing' ? lt(bankTransactions.amount, '0') : undefined,
      textSearch(query.q, [bankTransactions.counterpartyName, bankTransactions.remittance, bankTransactions.details]),
      query.transfer === undefined ? undefined : query.transfer === 'confirmed' ? sql`exists (${confirmedTransfer})` : sql`not exists (${confirmedTransfer})`,
      query.match === undefined
        ? undefined
        : sql`${bankTransactions.id} in (${movementIdsInSituations(owner.organizationId, MATCH_SITUATIONS[query.match])})`,
    );
    const [totals] = await this.db
      .select({
        count: sql<number>`count(*)::int`,
        incoming: sql<string>`coalesce(sum(${bankTransactions.amount}) filter (where ${bankTransactions.amount} > 0), 0.00)::text`,
        outgoing: sql<string>`coalesce(sum(${bankTransactions.amount}) filter (where ${bankTransactions.amount} < 0), 0.00)::text`,
        net: sql<string>`coalesce(sum(${bankTransactions.amount}), 0.00)::text`,
      })
      .from(bankTransactions)
      .where(where);
    const rows = await this.db
      .select({ row: bankTransactions, name: bankAccounts.name, kind: bankAccounts.kind })
      .from(bankTransactions)
      .innerJoin(bankAccounts, accountJoin)
      .where(where)
      .orderBy(...transactionOrder)
      .limit(query.limit)
      .offset(query.offset);
    const ids = rows.map(({ row }) => row.id);
    const links = await readTransactionLinks(this.db, owner.organizationId, ids);
    const reconciliations = await readMovementReconciliations(this.db, owner.organizationId, ids);
    return {
      items: rows.map(({ row, name, kind }) => toBankTransactionResponse(row, { name, kind }, links.get(row.id), reconciliations.get(row.id))),
      total: totals?.count ?? 0,
      limit: query.limit,
      offset: query.offset,
      totals: {
        count: totals?.count ?? 0,
        currency: 'EUR',
        incoming: totals?.incoming ?? '0.00',
        outgoing: totals?.outgoing ?? '0.00',
        net: totals?.net ?? '0.00',
      },
    };
  }

  async get(owner: OwnerContext, id: string): Promise<BankTransactionResponse> {
    if (!isUuid(id)) throw notFound(TRANSACTION_NOT_FOUND);
    const [found] = await this.db
      .select({ row: bankTransactions, name: bankAccounts.name, kind: bankAccounts.kind })
      .from(bankTransactions)
      .innerJoin(bankAccounts, accountJoin)
      .where(and(eq(bankTransactions.organizationId, owner.organizationId), eq(bankTransactions.id, id)));
    if (!found) throw notFound(TRANSACTION_NOT_FOUND);
    const links = await readTransactionLinks(this.db, owner.organizationId, [found.row.id]);
    const reconciliations = await readMovementReconciliations(this.db, owner.organizationId, [found.row.id]);
    return toBankTransactionResponse(found.row, { name: found.name, kind: found.kind }, links.get(found.row.id), reconciliations.get(found.row.id));
  }
}
