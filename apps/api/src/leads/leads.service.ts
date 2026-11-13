import { Inject, Injectable } from '@nestjs/common';
import {
  LEAD_CONTACT_REQUIRED_MESSAGE,
  type LeadConvert,
  type LeadConvertResponse,
  type LeadCreate,
  type LeadDiscard,
  type LeadListQuery,
  type LeadResponse,
  type LeadSource,
  type LeadStatus,
  type LeadUpdate,
  type ListResponse,
  OPEN_LEAD_STATUSES,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { ClientsService, toClientResponse } from '../clients/clients.service.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { type Executor, iso, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { OpportunitiesService, toOpportunityResponse } from '../opportunities/opportunities.service.js';

const { leads } = schema;

type LeadRow = typeof leads.$inferSelect;

export function toLeadResponse(row: LeadRow): LeadResponse {
  return {
    id: row.id,
    source: row.source as LeadSource,
    sourceRef: row.sourceRef,
    receivedAt: iso(row.receivedAt),
    contactName: row.contactName,
    companyName: row.companyName,
    email: row.email,
    phone: row.phone,
    message: row.message,
    legalBasis: row.legalBasis,
    status: row.status as LeadStatus,
    discardedReason: row.discardedReason,
    clientId: row.clientId,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

const LEAD_NOT_FOUND = 'Lead non trovato.';

const isOpen = (row: LeadRow) => (OPEN_LEAD_STATUSES as readonly string[]).includes(row.status);

/**
 * Lead inseriti a mano. Stati: `new` ↔ `qualifying` ↔ `qualified` con la modifica; `discarded` (con motivo) e
 * `converted` (con il cliente) sono finali e si raggiungono solo con le azioni dedicate.
 */
@Injectable()
export class LeadsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ClientsService) private readonly clients: ClientsService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  async list(owner: OwnerContext, query: LeadListQuery): Promise<ListResponse<LeadResponse>> {
    const where = and(
      eq(leads.organizationId, owner.organizationId),
      query.status ? eq(leads.status, query.status) : undefined,
      query.source ? eq(leads.source, query.source) : undefined,
      textSearch(query.q, [leads.contactName, leads.companyName, leads.email]),
    );
    const [totalRow] = await this.db.select({ n: count() }).from(leads).where(where);
    const rows = await this.db
      .select()
      .from(leads)
      .where(where)
      .orderBy(desc(leads.receivedAt), asc(leads.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toLeadResponse), total: totalRow?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  private async find(executor: Executor, owner: OwnerContext, id: string, lock = false): Promise<LeadRow> {
    if (!isUuid(id)) throw notFound(LEAD_NOT_FOUND);
    const query = executor
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), eq(leads.organizationId, owner.organizationId)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound(LEAD_NOT_FOUND);
    return row;
  }

  private assertOpen(row: LeadRow): void {
    if (!isOpen(row)) {
      const state = row.status === 'converted' ? 'già convertito' : 'scartato';
      throw new DomainError('STATE_CONFLICT', `Il lead è ${state}: non si modifica più.`);
    }
  }

  async get(owner: OwnerContext, id: string): Promise<LeadResponse> {
    return toLeadResponse(await this.find(this.db, owner, id));
  }

  async create(owner: OwnerContext, input: LeadCreate): Promise<LeadResponse> {
    const now = this.now();
    const [row] = await this.db
      .insert(leads)
      .values({
        organizationId: owner.organizationId,
        source: input.source,
        sourceRef: input.sourceRef ?? null,
        receivedAt: input.receivedAt ?? now,
        contactName: input.contactName ?? null,
        companyName: input.companyName ?? null,
        email: input.email ?? null,
        phone: input.phone ?? null,
        message: input.message ?? null,
        legalBasis: input.legalBasis,
        status: input.status,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('Inserimento del lead senza risultato');
    return toLeadResponse(row);
  }

  async update(owner: OwnerContext, id: string, patch: LeadUpdate): Promise<LeadResponse> {
    return this.db.transaction(async (tx) => {
      const lead = await this.find(tx, owner, id, true);
      this.assertOpen(lead);
      const merged = { ...lead, ...patch };
      if (!(merged.contactName ?? merged.companyName ?? merged.email ?? merged.phone)) {
        throw new DomainError('DATA_INVALID', LEAD_CONTACT_REQUIRED_MESSAGE);
      }
      const [row] = await tx
        .update(leads)
        .set({ ...patch, updatedAt: this.now() })
        .where(eq(leads.id, lead.id))
        .returning();
      if (!row) throw notFound(LEAD_NOT_FOUND);
      return toLeadResponse(row);
    });
  }

  async discard(owner: OwnerContext, id: string, input: LeadDiscard): Promise<LeadResponse> {
    return this.db.transaction(async (tx) => {
      const lead = await this.find(tx, owner, id, true);
      this.assertOpen(lead);
      const [row] = await tx
        .update(leads)
        .set({ status: 'discarded', discardedReason: input.reason, updatedAt: this.now() })
        .where(eq(leads.id, lead.id))
        .returning();
      if (!row) throw notFound(LEAD_NOT_FOUND);
      return toLeadResponse(row);
    });
  }

  /**
   * Conversione in una sola transazione: cliente nuovo (con il referente ricavato dal lead) o esistente,
   * lead a `converted` con il cliente, trattativa facoltativa collegata al lead. Un errore annulla tutto.
   */
  async convert(owner: OwnerContext, id: string, input: LeadConvert): Promise<LeadConvertResponse> {
    return this.db.transaction(async (tx) => {
      const lead = await this.find(tx, owner, id, true);
      this.assertOpen(lead);

      const client = input.clientId
        ? await this.clients.requireUsable(tx, owner, input.clientId)
        : await this.newClientFromLead(tx, owner, lead, input);

      const opportunity = input.opportunity
        ? await this.opportunities.insert(tx, owner, client.id, lead.id, input.opportunity)
        : null;

      const [row] = await tx
        .update(leads)
        .set({ status: 'converted', clientId: client.id, updatedAt: this.now() })
        .where(eq(leads.id, lead.id))
        .returning();
      if (!row) throw notFound(LEAD_NOT_FOUND);

      return {
        lead: toLeadResponse(row),
        client: toClientResponse(client),
        opportunity: opportunity ? toOpportunityResponse(opportunity) : null,
      };
    });
  }

  /** Cliente nuovo dalla conversione; il nome del contatto del lead diventa il referente principale. */
  private async newClientFromLead(tx: Executor, owner: OwnerContext, lead: LeadRow, input: LeadConvert) {
    if (!input.client) {
      throw new DomainError('DATA_INVALID', 'Indica un cliente esistente oppure i dati del cliente nuovo.');
    }
    const client = await this.clients.insert(tx, owner, input.client);
    if (lead.contactName) {
      await this.clients.insertContact(tx, owner, client.id, {
        fullName: lead.contactName,
        role: null,
        email: lead.email,
        phone: lead.phone,
        isPrimary: true,
      });
    }
    return client;
  }
}
