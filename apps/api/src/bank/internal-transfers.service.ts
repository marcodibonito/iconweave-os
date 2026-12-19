import { Inject, Injectable } from '@nestjs/common';
import {
  INTERNAL_TRANSFER_INVALID_REASONS,
  type InternalTransferBatch,
  type InternalTransferBatchItemResult,
  type InternalTransferBatchResponse,
  type InternalTransferCancel,
  type InternalTransferCreate,
  type InternalTransferDiscard,
  type InternalTransferInvalidReason,
  type InternalTransferListQuery,
  type InternalTransferProposalListResponse,
  type InternalTransferProposalQuery,
  type InternalTransferResponse,
  type InternalTransferSide,
  type ListResponse,
} from '@iconweave/contracts';
import { checkTransferPair, INTERNAL_TRANSFER_MAX_DAYS, proposeTransfers, type TransferMovement } from '@iconweave/core';
import { readTransferCandidatePairs, type SQL, sql, toTransferSide, transferSideSelect, type TransferSideRow } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { translateDatabaseError } from '../common/database-errors.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { type Executor, isUuid, iso } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

// Giroconti tra conti dell'azienda (puntata 56). Il codice propone le coppie (regola pura di core) e le ordina; la
// conferma è sempre del proprietario. Le scritture passano una alla volta per azienda (lock consultivo), così due
// conferme in corsa dello stesso movimento non entrano entrambe (anche il database lo impone con gli indici unici).

const TRANSFER_NOT_FOUND = 'Giroconto non trovato.';
const TRANSACTION_NOT_FOUND = 'Movimento non trovato.';

const lockKey = (organizationId: string) => `iconweave:internal-transfers:${organizationId}`;

type MovementRow = {
  id: string;
  account_id: string;
  account_kind: 'bank' | 'paypal';
  booking_date: string;
  amount: string;
  currency: string;
  entry_kind: 'transaction' | 'fee';
  counterparty_name: string | null;
  remittance: string | null;
  provider_type: string | null;
};

const toMovement = (row: MovementRow): TransferMovement => ({
  id: row.id,
  accountId: row.account_id,
  accountKind: row.account_kind,
  bookingDate: row.booking_date,
  amount: row.amount,
  currency: row.currency,
  entryKind: row.entry_kind,
  counterpartyName: row.counterparty_name,
  remittance: row.remittance,
  providerType: row.provider_type,
});

const toSide = (row: TransferSideRow): InternalTransferSide => ({
  transactionId: row.id,
  accountId: row.accountId,
  accountName: row.accountName,
  accountKind: row.accountKind,
  bookingDate: row.bookingDate,
  amount: row.amount,
  counterpartyName: row.counterpartyName,
  remittance: row.remittance,
  providerType: row.providerType,
});

const INVALID_REASONS: ReadonlySet<string> = new Set(INTERNAL_TRANSFER_INVALID_REASONS);

/**
 * Rifiuto di una coppia del blocco con il codice di sempre (errori di dominio o previsti dai vincoli). Il resto (database
 * non raggiungibile, errori imprevisti) interrompe il blocco: le coppie già confermate restano.
 */
function batchFailure(error: unknown): Pick<InternalTransferBatchItemResult, 'code' | 'message' | 'reasons'> {
  const domain = error instanceof DomainError ? error : translateDatabaseError(error);
  if (!domain) throw error;
  const { reasons } = (domain.extra ?? {}) as { reasons?: unknown };
  return {
    code: domain.code,
    message: domain.message,
    reasons: Array.isArray(reasons) ? reasons.filter((reason): reason is InternalTransferInvalidReason => typeof reason === 'string' && INVALID_REASONS.has(reason)) : [],
  };
}

@Injectable()
export class InternalTransfersService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  /**
   * Proposte: coppie di movimenti (uscita e entrata dello stesso importo in euro, conti diversi dell'azienda, nessuna
   * commissione, date entro `INTERNAL_TRANSFER_MAX_DAYS` giorni) senza giroconto confermato su nessuno dei due lati e
   * mai scartate. Il database trova le candidate (al più `INTERNAL_TRANSFER_CANDIDATE_LIMIT`), la regola di core le
   * ricontrolla, le ordina e segna le ambigue; la pagina si taglia dopo.
   */
  async proposals(owner: OwnerContext, query: InternalTransferProposalQuery): Promise<InternalTransferProposalListResponse> {
    const empty = { items: [], total: 0, limit: query.limit, offset: query.offset, maxDays: INTERNAL_TRANSFER_MAX_DAYS, truncated: false };
    if (query.accountId !== undefined && !isUuid(query.accountId)) return empty;
    const org = owner.organizationId;
    const { pairs, truncated } = await readTransferCandidatePairs(this.db, org, query.accountId ? { accountId: query.accountId } : {});
    const byId = new Map<string, TransferSideRow>();
    for (const pair of pairs) {
      byId.set(pair.outgoing.id, pair.outgoing);
      byId.set(pair.incoming.id, pair.incoming);
    }
    const proposals = proposeTransfers(pairs);
    return {
      items: proposals.slice(query.offset, query.offset + query.limit).map((proposal) => ({
        outgoing: toSide(byId.get(proposal.outgoing.id) as TransferSideRow),
        incoming: toSide(byId.get(proposal.incoming.id) as TransferSideRow),
        amount: proposal.amount,
        currency: 'EUR',
        daysApart: proposal.daysApart,
        score: proposal.score,
        scoreReasons: proposal.scoreReasons,
        ambiguous: proposal.ambiguous,
      })),
      total: proposals.length,
      limit: query.limit,
      offset: query.offset,
      maxDays: INTERNAL_TRANSFER_MAX_DAYS,
      truncated,
    };
  }

  /** Giroconti registrati (confermati, scartati, annullati), dal più recente. */
  async list(owner: OwnerContext, query: InternalTransferListQuery): Promise<ListResponse<InternalTransferResponse>> {
    if (query.accountId !== undefined && !isUuid(query.accountId)) return { items: [], total: 0, limit: query.limit, offset: query.offset };
    const where = sql`t.organization_id = ${owner.organizationId}
      ${query.status ? sql`and t.status = ${query.status}` : sql``}
      ${query.accountId ? sql`and (t.outgoing_account_id = ${query.accountId} or t.incoming_account_id = ${query.accountId})` : sql``}`;
    const [totalRow] = await this.db.execute<{ n: number }>(sql`select count(*)::int as n from internal_transfers t where ${where}`);
    const rows = await this.readTransfers(this.db, where, sql`limit ${query.limit} offset ${query.offset}`);
    return { items: rows, total: totalRow?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  private async readTransfers(executor: Executor, where: SQL, page: SQL = sql``): Promise<InternalTransferResponse[]> {
    const rows = await executor.execute<Record<string, unknown>>(sql`
      select t.id, t.status, t.amount::text as amount, t.discard_reason, t.created_at::text as created_at,
             t.cancelled_at::text as cancelled_at, t.cancel_reason, ${transferSideSelect('o')}, ${transferSideSelect('i')}
      from internal_transfers t
      join bank_transactions o on o.organization_id = t.organization_id and o.id = t.outgoing_transaction_id
      join bank_accounts ao on ao.organization_id = o.organization_id and ao.id = o.account_id
      join bank_transactions i on i.organization_id = t.organization_id and i.id = t.incoming_transaction_id
      join bank_accounts ai on ai.organization_id = i.organization_id and ai.id = i.account_id
      where ${where}
      order by t.created_at desc, t.id desc
      ${page}`);
    return rows.map((row) => ({
      id: row.id as string,
      status: row.status as InternalTransferResponse['status'],
      outgoing: toSide(toTransferSide(row, 'o')),
      incoming: toSide(toTransferSide(row, 'i')),
      amount: row.amount as string,
      currency: 'EUR',
      discardReason: (row.discard_reason as string | null) ?? null,
      createdAt: iso(row.created_at as string),
      cancelledAt: row.cancelled_at ? iso(row.cancelled_at as string) : null,
      cancelReason: (row.cancel_reason as string | null) ?? null,
    }));
  }

  async get(owner: OwnerContext, id: string): Promise<InternalTransferResponse> {
    if (!isUuid(id)) throw notFound(TRANSFER_NOT_FOUND);
    const [found] = await this.readTransfers(this.db, sql`t.organization_id = ${owner.organizationId} and t.id = ${id}`);
    if (!found) throw notFound(TRANSFER_NOT_FOUND);
    return found;
  }

  /** I due movimenti, letti `for share` nella transazione; mancanti ⇒ 404; coppia non ammessa ⇒ 422 con i motivi. */
  private async readPair(executor: Executor, org: string, input: { outgoingTransactionId: string; incomingTransactionId: string }) {
    const ids = [input.outgoingTransactionId, input.incomingTransactionId];
    const rows = await executor.execute<MovementRow>(sql`
      select t.id, t.account_id, a.kind as account_kind, t.booking_date::text as booking_date, t.amount::text as amount, t.currency,
        t.entry_kind, t.counterparty_name, t.remittance, t.provider_type
      from bank_transactions t
      join bank_accounts a on a.organization_id = t.organization_id and a.id = t.account_id
      where t.organization_id = ${org} and t.id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
      for share of t`);
    const outgoing = rows.find((row) => row.id === input.outgoingTransactionId);
    const incoming = rows.find((row) => row.id === input.incomingTransactionId);
    if (!outgoing || !incoming) throw notFound(TRANSACTION_NOT_FOUND);
    const reasons = checkTransferPair(toMovement(outgoing), toMovement(incoming));
    if (reasons.length > 0) {
      throw new DomainError(
        'INTERNAL_TRANSFER_INVALID',
        'I due movimenti non formano un giroconto: servono un’uscita e un’entrata dello stesso importo in euro, su conti diversi, senza commissioni e a pochi giorni di distanza.',
        undefined,
        undefined,
        undefined,
        { reasons },
      );
    }
    return { outgoing, incoming };
  }

  /** Conferma del proprietario: 409 se uno dei due movimenti è già in un giroconto confermato. */
  async create(owner: OwnerContext, input: InternalTransferCreate): Promise<InternalTransferResponse> {
    return this.get(owner, await this.confirmOne(owner, input));
  }

  /**
   * Conferma in blocco: ogni coppia nella sua transazione, con la funzione della conferma singola, nell'ordine della
   * richiesta. Una che non riesce non ferma le altre; due blocchi in corsa danno un solo giroconto per coppia. Movimento
   * di un'altra azienda ⇒ `NOT_FOUND`, come assente.
   */
  async confirmBatch(owner: OwnerContext, input: InternalTransferBatch): Promise<InternalTransferBatchResponse> {
    const results: InternalTransferBatchItemResult[] = [];
    for (const [index, pair] of input.pairs.entries()) {
      const base = { index, ...pair, internalTransferId: null, code: null, message: null, reasons: [] };
      try {
        results.push({ ...base, ok: true, internalTransferId: await this.confirmOne(owner, pair) });
      } catch (error) {
        results.push({ ...base, ok: false, ...batchFailure(error) });
      }
    }
    const succeeded = results.filter((result) => result.ok).length;
    return { results, succeeded, failed: results.length - succeeded };
  }

  private async confirmOne(owner: OwnerContext, input: InternalTransferCreate): Promise<string> {
    const org = owner.organizationId;
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey(org)}, 0))`);
      const { outgoing, incoming } = await this.readPair(tx, org, input);
      const [busy] = await tx.execute<{ id: string }>(sql`
        select id from internal_transfers
        where organization_id = ${org} and status = 'confirmed'
          and (outgoing_transaction_id in (${outgoing.id}, ${incoming.id}) or incoming_transaction_id in (${outgoing.id}, ${incoming.id}))
        limit 1`);
      if (busy) {
        throw new DomainError('INTERNAL_TRANSFER_CONFLICT', 'Uno dei due movimenti è già in un giroconto confermato.', undefined, undefined, undefined, {
          internalTransferId: busy.id,
        });
      }
      const [row] = await tx.execute<{ id: string }>(sql`
        insert into internal_transfers (organization_id, outgoing_transaction_id, outgoing_account_id, incoming_transaction_id,
          incoming_account_id, amount, currency, status, created_by, created_at)
        values (${org}, ${outgoing.id}, ${outgoing.account_id}, ${incoming.id}, ${incoming.account_id}, ${incoming.amount}, 'EUR',
          'confirmed', ${owner.userId}, ${this.clock.now().toISOString()})
        returning id`);
      if (!row) throw new Error('Inserimento del giroconto senza risultato');
      return row.id;
    });
  }

  /** La coppia proposta non è un giroconto: si ricorda e non torna tra le proposte (una volta per coppia). */
  async discard(owner: OwnerContext, input: InternalTransferDiscard): Promise<InternalTransferResponse> {
    const org = owner.organizationId;
    const id = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey(org)}, 0))`);
      const { outgoing, incoming } = await this.readPair(tx, org, input);
      const [already] = await tx.execute<{ id: string }>(sql`
        select id from internal_transfers
        where organization_id = ${org} and status = 'discarded' and outgoing_transaction_id = ${outgoing.id}
          and incoming_transaction_id = ${incoming.id}`);
      if (already) throw new DomainError('INTERNAL_TRANSFER_CONFLICT', 'Questa coppia è già stata scartata.');
      const [row] = await tx.execute<{ id: string }>(sql`
        insert into internal_transfers (organization_id, outgoing_transaction_id, outgoing_account_id, incoming_transaction_id,
          incoming_account_id, amount, currency, status, discard_reason, created_by, created_at)
        values (${org}, ${outgoing.id}, ${outgoing.account_id}, ${incoming.id}, ${incoming.account_id}, ${incoming.amount}, 'EUR',
          'discarded', ${input.reason}, ${owner.userId}, ${this.clock.now().toISOString()})
        returning id`);
      if (!row) throw new Error('Inserimento dello scarto senza risultato');
      return row.id;
    });
    return this.get(owner, id);
  }

  /** Annulla una conferma con il motivo; i due movimenti tornano liberi. Non confermato ⇒ 409. */
  async cancel(owner: OwnerContext, id: string, input: InternalTransferCancel): Promise<InternalTransferResponse> {
    if (!isUuid(id)) throw notFound(TRANSFER_NOT_FOUND);
    const org = owner.organizationId;
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey(org)}, 0))`);
      const [current] = await tx.execute<{ status: string }>(sql`
        select status from internal_transfers where organization_id = ${org} and id = ${id} for update`);
      if (!current) throw notFound(TRANSFER_NOT_FOUND);
      if (current.status !== 'confirmed') {
        throw new DomainError('INTERNAL_TRANSFER_CONFLICT', 'Si annulla solo un giroconto confermato.', undefined, undefined, undefined, {
          status: current.status,
        });
      }
      await tx.execute(sql`
        update internal_transfers set status = 'cancelled', cancelled_by = ${owner.userId}, cancel_reason = ${input.reason}
        where organization_id = ${org} and id = ${id}`);
    });
    return this.get(owner, id);
  }
}
