import { Inject, Injectable } from '@nestjs/common';
import {
  CONTRACT_TRANSITIONS,
  type ContractCreate,
  type ContractDetailResponse,
  type ContractKind,
  type ContractListQuery,
  type ContractResponse,
  type ContractStatus,
  type ContractStatusChange,
  type ContractUpdate,
  EDITABLE_CONTRACT_STATUSES,
  type ListResponse,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { ClientsService } from '../clients/clients.service.js';
import { CommissionsService } from '../commissions/commissions.service.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { type Executor, iso, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { DeadlinesService } from '../deadlines/deadlines.service.js';
import { type DerivedOrigin, syncDerivedDeadline } from '../deadlines/derived-deadlines.js';
import { contractDeadline } from '../deadlines/rules.js';
import { toSubscriptionResponse } from '../subscriptions/subscription-response.js';

const { contracts, opportunities, proposals, subscriptions } = schema;

type ContractRow = typeof contracts.$inferSelect;

export function toContractResponse(row: ContractRow): ContractResponse {
  return {
    id: row.id,
    clientId: row.clientId,
    proposalId: row.proposalId,
    code: row.code,
    title: row.title,
    kind: row.kind as ContractKind,
    status: row.status as ContractStatus,
    signedOn: row.signedOn,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    autoRenew: row.autoRenew,
    renewalNoticeDays: row.renewalNoticeDays,
    totalAmount: row.totalAmount,
    currency: row.currency,
    documentRef: row.documentRef,
    documentChecksum: row.documentChecksum,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

const CONTRACT_NOT_FOUND = 'Contratto non trovato.';

const origin = (id: string): DerivedOrigin => ({ kind: 'contract_renewal', table: 'contracts', id });

const isEditable = (status: string) => EDITABLE_CONTRACT_STATUSES.includes(status as ContractStatus);

/** Coerenza delle date e della firma, sui valori che il contratto avrà dopo la scrittura. */
function assertCoherent(contract: {
  status: string;
  signedOn: string | null;
  startsOn: string | null;
  endsOn: string | null;
}): void {
  if (contract.startsOn && contract.endsOn && contract.endsOn < contract.startsOn) {
    throw new DomainError('DATA_INVALID', 'La data di fine non può precedere la decorrenza.', 'endsOn');
  }
  if (contract.status === 'active' && !contract.signedOn) {
    throw new DomainError('DATA_INVALID', 'Un contratto attivo è firmato: indica la data di firma.', 'signedOn');
  }
}

/**
 * Contratti con i clienti, inseriti a mano dal proprietario. Firmare, modificare o disdire un contratto sono atti suoi
 * fuori dal sistema (L3): qui se ne registra l'esito. Un contratto attivo o sospeso con data di fine ha una scadenza
 * `contract_renewal` a quella data, generata nella stessa transazione. Nessuna cancellazione.
 */
@Injectable()
export class ContractsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ClientsService) private readonly clients: ClientsService,
    @Inject(DeadlinesService) private readonly deadlines: DeadlinesService,
    @Inject(CommissionsService) private readonly commissions: CommissionsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  async list(owner: OwnerContext, query: ContractListQuery): Promise<ListResponse<ContractResponse>> {
    const where = and(
      eq(contracts.organizationId, owner.organizationId),
      query.status ? eq(contracts.status, query.status) : undefined,
      query.clientId ? eq(contracts.clientId, query.clientId) : undefined,
      textSearch(query.q, [contracts.code, contracts.title]),
    );
    const [totalRow] = await this.db.select({ n: count() }).from(contracts).where(where);
    const rows = await this.db
      .select()
      .from(contracts)
      .where(where)
      .orderBy(desc(contracts.createdAt), asc(contracts.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toContractResponse), total: totalRow?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  private async find(executor: Executor, owner: OwnerContext, id: string, lock = false): Promise<ContractRow> {
    if (!isUuid(id)) throw notFound(CONTRACT_NOT_FOUND);
    const query = executor
      .select()
      .from(contracts)
      .where(and(eq(contracts.id, id), eq(contracts.organizationId, owner.organizationId)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound(CONTRACT_NOT_FOUND);
    return row;
  }

  async get(owner: OwnerContext, id: string): Promise<ContractDetailResponse> {
    const contract = await this.find(this.db, owner, id);
    const linked = await this.db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.organizationId, owner.organizationId), eq(subscriptions.contractId, contract.id)))
      .orderBy(asc(subscriptions.createdAt), asc(subscriptions.id));
    return {
      ...toContractResponse(contract),
      subscriptions: linked.map(toSubscriptionResponse),
      deadlines: await this.deadlines.forOrigin(this.db, owner, 'contracts', contract.id),
    };
  }

  async create(owner: OwnerContext, input: ContractCreate): Promise<ContractResponse> {
    return this.db.transaction(async (tx) => {
      await this.clients.requireUsable(tx, owner, input.clientId);
      if (input.proposalId) await this.requireProposal(tx, owner, input.proposalId, input.clientId);
      assertCoherent({
        status: input.status,
        signedOn: input.signedOn ?? null,
        startsOn: input.startsOn ?? null,
        endsOn: input.endsOn ?? null,
      });
      const now = this.now();
      const [row] = await tx
        .insert(contracts)
        .values({
          organizationId: owner.organizationId,
          clientId: input.clientId,
          proposalId: input.proposalId ?? null,
          code: input.code,
          title: input.title,
          kind: input.kind,
          status: input.status,
          signedOn: input.signedOn ?? null,
          startsOn: input.startsOn ?? null,
          endsOn: input.endsOn ?? null,
          autoRenew: input.autoRenew,
          renewalNoticeDays: input.renewalNoticeDays ?? null,
          totalAmount: input.totalAmount ?? null,
          currency: input.currency,
          documentRef: input.documentRef ?? null,
          documentChecksum: input.documentChecksum ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!row) throw new Error('Inserimento del contratto senza risultato');
      await this.syncDeadline(tx, owner, row, now);
      return toContractResponse(row);
    });
  }

  async update(owner: OwnerContext, id: string, patch: ContractUpdate): Promise<ContractResponse> {
    return this.db.transaction(async (tx) => {
      const contract = await this.find(tx, owner, id, true);
      this.assertEditable(contract);
      if (patch.proposalId) await this.requireProposal(tx, owner, patch.proposalId, contract.clientId);
      assertCoherent({
        status: contract.status,
        signedOn: patch.signedOn === undefined ? contract.signedOn : patch.signedOn,
        startsOn: patch.startsOn === undefined ? contract.startsOn : patch.startsOn,
        endsOn: patch.endsOn === undefined ? contract.endsOn : patch.endsOn,
      });
      const now = this.now();
      const [row] = await tx
        .update(contracts)
        .set({ ...patch, updatedAt: now })
        .where(eq(contracts.id, contract.id))
        .returning();
      if (!row) throw notFound(CONTRACT_NOT_FOUND);
      await this.syncDeadline(tx, owner, row, now);
      // valore, firma o stato cambiati: le provvigioni sul contratto si ricalcolano nella stessa transazione
      await this.commissions.recalculateIn(tx, owner);
      return toContractResponse(row);
    });
  }

  /** Cambio di stato registrato (vedi `CONTRACT_TRANSITIONS`); la scadenza segue il nuovo stato. */
  async setStatus(owner: OwnerContext, id: string, input: ContractStatusChange): Promise<ContractResponse> {
    return this.db.transaction(async (tx) => {
      const contract = await this.find(tx, owner, id, true);
      const current = contract.status as ContractStatus;
      const allowed = CONTRACT_TRANSITIONS[current];
      if (!allowed.includes(input.status)) {
        throw new DomainError(
          'STATE_CONFLICT',
          `Il contratto è ${current}: ${allowed.length ? `può passare solo a ${allowed.join(', ')}` : 'stato finale'}.`,
          'status',
        );
      }
      const signedOn = input.signedOn ?? contract.signedOn;
      assertCoherent({ ...contract, status: input.status, signedOn });
      if (input.status === 'expired' && !contract.endsOn) {
        throw new DomainError('DATA_INVALID', 'Un contratto scade alla data di fine: indicala prima.', 'endsOn');
      }
      const now = this.now();
      const [row] = await tx
        .update(contracts)
        .set({ status: input.status, signedOn, updatedAt: now })
        .where(eq(contracts.id, contract.id))
        .returning();
      if (!row) throw notFound(CONTRACT_NOT_FOUND);
      await this.syncDeadline(tx, owner, row, now);
      await this.commissions.recalculateIn(tx, owner);
      return toContractResponse(row);
    });
  }

  /**
   * Contratto a cui collegare un abbonamento: dell'azienda, non chiuso e, se `clientId` è indicato, dello stesso
   * cliente. Altrimenti 422 sul campo.
   */
  async requireLinkable(
    executor: Executor,
    owner: OwnerContext,
    contractId: string,
    clientId: string | null,
    field = 'contractId',
  ): Promise<void> {
    const [row] = await executor
      .select({ clientId: contracts.clientId, status: contracts.status })
      .from(contracts)
      .where(and(eq(contracts.id, contractId), eq(contracts.organizationId, owner.organizationId)));
    if (!row) throw invalidReference(field, 'Il contratto indicato non esiste.');
    if (!isEditable(row.status)) throw invalidReference(field, `Il contratto indicato è chiuso (${row.status}).`);
    if (clientId && row.clientId !== clientId) {
      throw invalidReference(field, 'Il contratto indicato è di un altro cliente.');
    }
  }

  private async requireProposal(executor: Executor, owner: OwnerContext, proposalId: string, clientId: string) {
    const [row] = await executor
      .select({ clientId: opportunities.clientId })
      .from(proposals)
      .innerJoin(
        opportunities,
        and(eq(opportunities.id, proposals.opportunityId), eq(opportunities.organizationId, proposals.organizationId)),
      )
      .where(and(eq(proposals.id, proposalId), eq(proposals.organizationId, owner.organizationId)));
    if (!row) throw invalidReference('proposalId', 'L\'offerta indicata non esiste.');
    if (row.clientId !== clientId) throw invalidReference('proposalId', 'L\'offerta indicata è di un altro cliente.');
  }

  private assertEditable(row: ContractRow): void {
    if (!isEditable(row.status)) {
      throw new DomainError('STATE_CONFLICT', `Il contratto è chiuso (${row.status}): non si modifica più.`);
    }
  }

  private syncDeadline(executor: Executor, owner: OwnerContext, row: ContractRow, now: string) {
    return syncDerivedDeadline(
      executor,
      owner,
      origin(row.id),
      contractDeadline({ ...row, status: row.status as ContractStatus }),
      now,
    );
  }
}
