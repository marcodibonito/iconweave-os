import { Inject, Injectable } from '@nestjs/common';
import {
  type ListResponse,
  OPEN_OPPORTUNITY_STAGES,
  type OpportunityClose,
  type OpportunityCreate,
  type OpportunityDetailResponse,
  type OpportunityDraft,
  type OpportunityListQuery,
  type OpportunityResponse,
  type OpportunityStage,
  type OpportunityUpdate,
  PROPOSAL_TRANSITIONS,
  type ProposalCreate,
  type ProposalResponse,
  type ProposalStatus,
  type ProposalStatusChange,
  RESERVED_PROPOSAL_STATUSES,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, max, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { ClientsService } from '../clients/clients.service.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { type Executor, iso, isoOrNull, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { SuppliersService } from '../suppliers/suppliers.service.js';

const { leads, opportunities, proposals } = schema;

type OpportunityRow = typeof opportunities.$inferSelect;
type ProposalRow = typeof proposals.$inferSelect;

export function toOpportunityResponse(row: OpportunityRow): OpportunityResponse {
  return {
    id: row.id,
    clientId: row.clientId,
    leadId: row.leadId,
    salesAgentId: row.salesAgentId,
    title: row.title,
    stage: row.stage as OpportunityStage,
    estimatedValue: row.estimatedValue,
    currency: row.currency,
    expectedCloseDate: row.expectedCloseDate,
    lostReason: row.lostReason,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function toProposalResponse(row: ProposalRow): ProposalResponse {
  return {
    id: row.id,
    opportunityId: row.opportunityId,
    version: row.version,
    status: row.status as ProposalStatus,
    amount: row.amount,
    currency: row.currency,
    validUntil: row.validUntil,
    documentRef: row.documentRef,
    sentAt: isoOrNull(row.sentAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

const OPPORTUNITY_NOT_FOUND = 'Trattativa non trovata.';
const PROPOSAL_NOT_FOUND = 'Offerta non trovata.';

const isOpen = (row: OpportunityRow) => OPEN_OPPORTUNITY_STAGES.includes(row.stage as OpportunityStage);
const isReserved = (status: ProposalStatus) => (RESERVED_PROPOSAL_STATUSES as readonly ProposalStatus[]).includes(status);

/**
 * Trattative e offerte a versioni. Fasi: `open` → `proposal` (alla prima offerta) → `won` | `lost` (chiusura).
 * Una trattativa chiusa non si modifica e non riceve offerte. Nessuna azione verso l'esterno.
 */
@Injectable()
export class OpportunitiesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ClientsService) private readonly clients: ClientsService,
    @Inject(SuppliersService) private readonly suppliers: SuppliersService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  async list(owner: OwnerContext, query: OpportunityListQuery): Promise<ListResponse<OpportunityResponse>> {
    const where = and(
      eq(opportunities.organizationId, owner.organizationId),
      query.stage ? eq(opportunities.stage, query.stage) : undefined,
      query.clientId ? eq(opportunities.clientId, query.clientId) : undefined,
      query.salesAgentId ? eq(opportunities.salesAgentId, query.salesAgentId) : undefined,
      textSearch(query.q, [opportunities.title]),
    );
    const [totalRow] = await this.db.select({ n: count() }).from(opportunities).where(where);
    const rows = await this.db
      .select()
      .from(opportunities)
      .where(where)
      .orderBy(desc(opportunities.createdAt), asc(opportunities.id))
      .limit(query.limit)
      .offset(query.offset);
    return {
      items: rows.map(toOpportunityResponse),
      total: totalRow?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /** Trattativa dell'azienda, oppure 404. Con `lock` resta bloccata fino alla fine della transazione. */
  private async find(executor: Executor, owner: OwnerContext, id: string, lock = false): Promise<OpportunityRow> {
    if (!isUuid(id)) throw notFound(OPPORTUNITY_NOT_FOUND);
    const query = executor
      .select()
      .from(opportunities)
      .where(and(eq(opportunities.id, id), eq(opportunities.organizationId, owner.organizationId)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound(OPPORTUNITY_NOT_FOUND);
    return row;
  }

  private assertOpen(row: OpportunityRow): void {
    if (!isOpen(row)) {
      throw new DomainError('STATE_CONFLICT', `La trattativa è chiusa (${row.stage}): non si modifica più.`);
    }
  }

  async get(owner: OwnerContext, id: string): Promise<OpportunityDetailResponse> {
    const opportunity = await this.find(this.db, owner, id);
    const rows = await this.db
      .select()
      .from(proposals)
      .where(and(eq(proposals.opportunityId, opportunity.id), eq(proposals.organizationId, owner.organizationId)))
      .orderBy(asc(proposals.version));
    return { ...toOpportunityResponse(opportunity), proposals: rows.map(toProposalResponse) };
  }

  async create(owner: OwnerContext, input: OpportunityCreate): Promise<OpportunityResponse> {
    return this.db.transaction(async (tx) => {
      await this.clients.requireUsable(tx, owner, input.clientId);
      if (input.leadId) {
        const [lead] = await tx
          .select({ id: leads.id })
          .from(leads)
          .where(and(eq(leads.id, input.leadId), eq(leads.organizationId, owner.organizationId)));
        if (!lead) throw invalidReference('leadId', 'Il lead indicato non esiste.');
      }
      return toOpportunityResponse(await this.insert(tx, owner, input.clientId, input.leadId ?? null, input));
    });
  }

  /**
   * Inserisce una trattativa per un cliente già verificato; controlla l'agente di vendita.
   * Usata anche dalla conversione del lead, dentro la sua transazione.
   */
  async insert(
    executor: Executor,
    owner: OwnerContext,
    clientId: string,
    leadId: string | null,
    draft: OpportunityDraft,
  ): Promise<OpportunityRow> {
    if (draft.salesAgentId) await this.suppliers.requireActiveSalesAgent(executor, owner, draft.salesAgentId);
    const now = this.now();
    const [row] = await executor
      .insert(opportunities)
      .values({
        organizationId: owner.organizationId,
        clientId,
        leadId,
        salesAgentId: draft.salesAgentId ?? null,
        title: draft.title,
        stage: 'open',
        estimatedValue: draft.estimatedValue ?? null,
        currency: draft.currency,
        expectedCloseDate: draft.expectedCloseDate ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('Inserimento della trattativa senza risultato');
    return row;
  }

  async update(owner: OwnerContext, id: string, patch: OpportunityUpdate): Promise<OpportunityResponse> {
    return this.db.transaction(async (tx) => {
      const opportunity = await this.find(tx, owner, id, true);
      this.assertOpen(opportunity);
      if (patch.salesAgentId) await this.suppliers.requireActiveSalesAgent(tx, owner, patch.salesAgentId);
      const [row] = await tx
        .update(opportunities)
        .set({ ...patch, updatedAt: this.now() })
        .where(eq(opportunities.id, opportunity.id))
        .returning();
      if (!row) throw notFound(OPPORTUNITY_NOT_FOUND);
      return toOpportunityResponse(row);
    });
  }

  /** Chiusura: vinta, oppure persa con il motivo. Solo da `open` o `proposal`. */
  async close(owner: OwnerContext, id: string, input: OpportunityClose): Promise<OpportunityResponse> {
    return this.db.transaction(async (tx) => {
      const opportunity = await this.find(tx, owner, id, true);
      this.assertOpen(opportunity);
      const [row] = await tx
        .update(opportunities)
        .set({
          stage: input.outcome,
          lostReason: input.outcome === 'lost' ? input.reason : null,
          updatedAt: this.now(),
        })
        .where(eq(opportunities.id, opportunity.id))
        .returning();
      if (!row) throw notFound(OPPORTUNITY_NOT_FOUND);
      return toOpportunityResponse(row);
    });
  }

  /**
   * Nuova versione dell'offerta: numero successivo all'ultimo, stato `draft`; le versioni precedenti non si toccano.
   * La trattativa bloccata serializza le versioni; alla prima offerta passa da `open` a `proposal`.
   */
  async addProposal(owner: OwnerContext, opportunityId: string, input: ProposalCreate): Promise<ProposalResponse> {
    return this.db.transaction(async (tx) => {
      const opportunity = await this.find(tx, owner, opportunityId, true);
      this.assertOpen(opportunity);
      const [last] = await tx
        .select({ version: max(proposals.version) })
        .from(proposals)
        .where(eq(proposals.opportunityId, opportunity.id));
      const now = this.now();
      const [row] = await tx
        .insert(proposals)
        .values({
          organizationId: owner.organizationId,
          opportunityId: opportunity.id,
          version: (last?.version ?? 0) + 1,
          status: 'draft',
          amount: input.amount,
          currency: input.currency ?? opportunity.currency,
          validUntil: input.validUntil ?? null,
          documentRef: input.documentRef ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!row) throw new Error('Inserimento dell\'offerta senza risultato');
      if (opportunity.stage === 'open') {
        await tx
          .update(opportunities)
          .set({ stage: 'proposal', updatedAt: now })
          .where(eq(opportunities.id, opportunity.id));
      }
      return toProposalResponse(row);
    });
  }

  /**
   * Stato segnato a mano dal proprietario (vedi `PROPOSAL_TRANSITIONS`). `pending_approval` e `approved` sono del
   * motore delle approvazioni ⇒ 422. Il sistema non invia nulla: `sent` registra un invio già avvenuto.
   */
  async setProposalStatus(
    owner: OwnerContext,
    opportunityId: string,
    proposalId: string,
    input: ProposalStatusChange,
  ): Promise<ProposalResponse> {
    return this.db.transaction(async (tx) => {
      const opportunity = await this.find(tx, owner, opportunityId, true);
      if (!isUuid(proposalId)) throw notFound(PROPOSAL_NOT_FOUND);
      const [proposal] = await tx
        .select()
        .from(proposals)
        .where(
          and(
            eq(proposals.id, proposalId),
            eq(proposals.opportunityId, opportunity.id),
            eq(proposals.organizationId, owner.organizationId),
          ),
        );
      if (!proposal) throw notFound(PROPOSAL_NOT_FOUND);
      if (isReserved(input.status)) {
        throw new DomainError(
          'PROPOSAL_STATUS_RESERVED',
          `Lo stato ${input.status} non si imposta a mano: lo assegnerà il motore delle approvazioni (consenso dalla dashboard).`,
          'status',
        );
      }
      this.assertOpen(opportunity);
      const current = proposal.status as ProposalStatus;
      if (!PROPOSAL_TRANSITIONS[current].includes(input.status)) {
        const allowed = PROPOSAL_TRANSITIONS[current];
        throw new DomainError(
          'STATE_CONFLICT',
          `L'offerta è ${current}: ${allowed.length ? `può passare solo a ${allowed.join(', ')}` : 'stato finale'}.`,
          'status',
        );
      }
      const now = this.now();
      const [row] = await tx
        .update(proposals)
        .set({
          status: input.status,
          ...(input.status === 'sent' ? { sentAt: input.sentAt ?? now } : {}),
          updatedAt: now,
        })
        .where(eq(proposals.id, proposal.id))
        .returning();
      if (!row) throw notFound(PROPOSAL_NOT_FOUND);
      return toProposalResponse(row);
    });
  }
}
