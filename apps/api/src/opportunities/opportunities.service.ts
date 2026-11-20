import { Inject, Injectable } from '@nestjs/common';
import {
  effectiveProposalItemKind,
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
  type ProposalItemResponse,
  type ProposalResponse,
  type ProposalStatus,
  type ProposalStatusChange,
  RESERVED_PROPOSAL_STATUSES,
  type ProposalVatSummary,
  type ServiceUnit,
  isVatNature,
  vatRateOf,
} from '@iconweave/contracts';
import { computeProposalAmounts, computeProposalVat, type ProposalLineAmounts, ProposalRuleError, sameAmount } from '@iconweave/core';
import { and, asc, count, desc, eq, inArray, max, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { ClientsService } from '../clients/clients.service.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { type Executor, iso, isoOrNull, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { SuppliersService } from '../suppliers/suppliers.service.js';

const { leads, opportunities, proposals, proposalItems, serviceCatalogItems } = schema;

type OpportunityRow = typeof opportunities.$inferSelect;
type ProposalRow = typeof proposals.$inferSelect;
/** Riga d'offerta con il tipo attuale della voce del listino collegata (per il ripiego delle righe senza tipo). */
type ProposalItemRow = typeof proposalItems.$inferSelect & { catalogKind: string | null };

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

function toProposalItemResponse(row: ProposalItemRow): ProposalItemResponse {
  return {
    id: row.id,
    position: row.position,
    catalogItemId: row.catalogItemId,
    code: row.code,
    description: row.description,
    quantity: row.quantity,
    unit: row.unit as ServiceUnit,
    unitAmount: row.unitAmount,
    lineAmount: row.lineAmount,
    discountPercent: row.discountPercent,
    lineNetAmount: row.lineNetAmount,
    vatRate: vatRateOf(row.vatRate),
    vatNature: isVatNature(row.vatNature) ? row.vatNature : null,
    ...effectiveProposalItemKind(row.kind, row.catalogKind),
  };
}

/**
 * Riepilogo per aliquota delle righe salvate, con la stessa regola pura che ha calcolato `vat_amount`
 * (`computeProposalVat`); vuoto quando la versione non ha l'IVA (righe senza aliquota, nessuna riga).
 */
function vatSummaryOf(row: ProposalRow, items: readonly ProposalItemRow[]): ProposalVatSummary[] {
  if (row.vatAmount === null || items.length === 0) return [];
  const vat = computeProposalVat(
    items.map((item) => ({ netAmount: item.lineNetAmount, vatRate: vatRateOf(item.vatRate), vatNature: item.vatNature })),
  );
  return (vat?.summary ?? []).map((entry) => ({
    vatRate: vatRateOf(entry.vatRate) as NonNullable<ReturnType<typeof vatRateOf>>,
    vatNature: isVatNature(entry.vatNature) ? entry.vatNature : null,
    taxableAmount: entry.taxableAmount,
    vatAmount: entry.vatAmount,
  }));
}

function toProposalResponse(row: ProposalRow, items: readonly ProposalItemRow[]): ProposalResponse {
  return {
    id: row.id,
    opportunityId: row.opportunityId,
    version: row.version,
    status: row.status as ProposalStatus,
    amount: row.amount,
    vatAmount: row.vatAmount,
    grossAmount: row.grossAmount,
    vatSummary: vatSummaryOf(row, items),
    currency: row.currency,
    validUntil: row.validUntil,
    documentRef: row.documentRef,
    subject: row.subject,
    body: row.body,
    items: items.map(toProposalItemResponse),
    approvalRequestId: row.approvalRequestId,
    sentAt: isoOrNull(row.sentAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/**
 * Righe di più versioni in una lettura, per versione e in ordine di posizione, con il tipo attuale della voce del listino
 * collegata (le righe senza tipo, nate prima della migrazione 0032, ripiegano su quello).
 */
export async function itemsByProposal(
  executor: Executor,
  organizationId: string,
  proposalIds: readonly string[],
): Promise<Map<string, ProposalItemRow[]>> {
  const grouped = new Map<string, ProposalItemRow[]>();
  if (proposalIds.length === 0) return grouped;
  const rows = await executor
    .select({ item: proposalItems, catalogKind: serviceCatalogItems.kind })
    .from(proposalItems)
    .leftJoin(
      serviceCatalogItems,
      and(eq(serviceCatalogItems.organizationId, proposalItems.organizationId), eq(serviceCatalogItems.id, proposalItems.catalogItemId)),
    )
    .where(and(eq(proposalItems.organizationId, organizationId), inArray(proposalItems.proposalId, [...proposalIds])))
    .orderBy(asc(proposalItems.proposalId), asc(proposalItems.position));
  for (const { item, catalogKind } of rows) {
    const list = grouped.get(item.proposalId) ?? [];
    list.push({ ...item, catalogKind });
    grouped.set(item.proposalId, list);
  }
  return grouped;
}

/** Riga da salvare, già risolta: dal listino (istantanea della voce) o scritta a mano. */
interface ResolvedItem {
  catalogItemId: string | null;
  code: string | null;
  description: string;
  quantity: string;
  unit: string;
  unitAmount: string;
  /** Riga dal listino: il tipo della voce (anche null, se ancora da indicare); riga a mano: dichiarato. */
  kind: string | null;
  /** Sconto in percentuale («0» se non indicato). */
  discountPercent: string;
  /** Riga dal listino: aliquota e natura della voce (istantanea); riga a mano: dichiarate. */
  vatRate: string;
  vatNature: string | null;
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
    const items = await itemsByProposal(
      this.db,
      owner.organizationId,
      rows.map((row) => row.id),
    );
    return { ...toOpportunityResponse(opportunity), proposals: rows.map((row) => toProposalResponse(row, items.get(row.id) ?? [])) };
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
   *
   * Con le righe l'importo della versione è la loro somma, calcolata qui (`computeProposalAmounts`, half-up al
   * centesimo) e ricontrollata dal database a fine transazione: un `amount` indicato deve coincidere (altrimenti 422 sul
   * campo `amount`). Una riga dal listino copia codice, descrizione, unità, importo, tipo, aliquota e natura della voce
   * (istantanea): voce inesistente, non attiva, in un'altra valuta o senza aliquota ⇒ 422 su `items.N.catalogItemId`.
   * Sconto e IVA (migrazione 0035): l'importo è l'imponibile (righe dopo lo sconto); IVA per aliquota e totale li calcola
   * `computeProposalAmounts`; un errore di riga ⇒ 422 su `items.N.<campo>`. Le voci restano bloccate in
   * condivisione fino al commit, così una modifica concorrente del listino aspetta.
   */
  async addProposal(owner: OwnerContext, opportunityId: string, input: ProposalCreate): Promise<ProposalResponse> {
    return this.db.transaction(async (tx) => {
      const opportunity = await this.find(tx, owner, opportunityId, true);
      this.assertOpen(opportunity);
      const currency = input.currency ?? opportunity.currency;
      const resolved = await this.resolveItems(tx, owner, input.items ?? [], currency);
      let amount = input.amount;
      let computed: ProposalLineAmounts | null = null;
      if (resolved.length > 0) {
        try {
          computed = computeProposalAmounts(resolved);
        } catch (error) {
          if (error instanceof ProposalRuleError) {
            const field = error.index !== null && error.field !== null ? `items.${error.index}.${error.field}` : 'items';
            throw new DomainError('DATA_INVALID', error.message, field);
          }
          throw error;
        }
        if (amount !== undefined && !sameAmount(amount, computed.total)) {
          throw new DomainError(
            'DATA_INVALID',
            `L'importo indicato (${amount}) non è la somma delle righe (${computed.total}): con le righe l'importo lo calcola il sistema.`,
            'amount',
          );
        }
        amount = computed.total;
      }
      if (amount === undefined) throw new DomainError('DATA_INVALID', "Senza righe l'importo è obbligatorio.", 'amount');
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
          amount,
          // IVA e totale (migrazione 0035): dalla regola pura, ricontrollati dal database a fine transazione.
          vatAmount: computed?.vat?.vatAmount ?? null,
          grossAmount: computed?.vat?.grossAmount ?? null,
          currency,
          validUntil: input.validUntil ?? null,
          documentRef: input.documentRef ?? null,
          subject: input.subject ?? null,
          body: input.body ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!row) throw new Error('Inserimento dell\'offerta senza risultato');
      const items =
        resolved.length === 0
          ? []
          : await tx
              .insert(proposalItems)
              .values(
                resolved.map((item, index) => ({
                  organizationId: owner.organizationId,
                  proposalId: row.id,
                  position: index + 1,
                  catalogItemId: item.catalogItemId,
                  code: item.code,
                  description: item.description,
                  quantity: item.quantity,
                  unit: item.unit,
                  unitAmount: item.unitAmount,
                  lineAmount: computed?.lines[index] as string,
                  discountPercent: item.discountPercent,
                  lineNetAmount: computed?.netLines[index] as string,
                  vatRate: item.vatRate,
                  vatNature: item.vatNature,
                  kind: item.kind,
                  createdAt: now,
                })),
              )
              .returning();
      if (opportunity.stage === 'open') {
        await tx
          .update(opportunities)
          .set({ stage: 'proposal', updatedAt: now })
          .where(eq(opportunities.id, opportunity.id));
      }
      const catalogKindOf = new Map(resolved.flatMap((item) => (item.catalogItemId === null ? [] : [[item.catalogItemId, item.kind] as const])));
      return toProposalResponse(
        row,
        [...items]
          .sort((a, b) => a.position - b.position)
          .map((item) => ({ ...item, catalogKind: item.catalogItemId === null ? null : (catalogKindOf.get(item.catalogItemId) ?? null) })),
      );
    });
  }

  /** Righe della richiesta ⇒ righe da salvare: le voci del listino lette (bloccate in condivisione) e copiate. */
  private async resolveItems(
    tx: Executor,
    owner: OwnerContext,
    items: NonNullable<ProposalCreate['items']>,
    currency: string,
  ): Promise<ResolvedItem[]> {
    const ids = [...new Set(items.flatMap((item) => (item.catalogItemId === undefined ? [] : [item.catalogItemId])))];
    const catalog = new Map<string, typeof serviceCatalogItems.$inferSelect>();
    if (ids.length > 0) {
      const rows = await tx
        .select()
        .from(serviceCatalogItems)
        .where(and(eq(serviceCatalogItems.organizationId, owner.organizationId), inArray(serviceCatalogItems.id, ids)))
        .orderBy(asc(serviceCatalogItems.id))
        .for('share');
      for (const row of rows) catalog.set(row.id, row);
    }
    return items.map((item, index) => {
      const field = `items.${index}.catalogItemId`;
      if (item.catalogItemId === undefined) {
        return {
          catalogItemId: null,
          code: item.code ?? null,
          description: item.description as string,
          quantity: item.quantity,
          unit: item.unit as string,
          unitAmount: item.unitAmount as string,
          kind: item.kind ?? null,
          discountPercent: item.discountPercent ?? '0',
          vatRate: item.vatRate as string,
          vatNature: item.vatNature ?? null,
        };
      }
      const entry = catalog.get(item.catalogItemId);
      if (!entry) throw invalidReference(field, `Riga ${index + 1}: la voce del listino indicata non esiste.`);
      if (!entry.active) {
        throw new DomainError('DATA_INVALID', `Riga ${index + 1}: la voce ${entry.code} del listino non è attiva.`, field);
      }
      if (entry.currency !== currency) {
        throw new DomainError(
          'DATA_INVALID',
          `Riga ${index + 1}: la voce ${entry.code} è in ${entry.currency} e l'offerta in ${currency}.`,
          field,
        );
      }
      const vatRate = vatRateOf(entry.vatRate);
      if (vatRate === null) {
        throw new DomainError(
          'DATA_INVALID',
          `Riga ${index + 1}: la voce ${entry.code} del listino non ha l'aliquota IVA: indicala nel listino prima di usarla.`,
          field,
        );
      }
      return {
        catalogItemId: entry.id,
        code: entry.code,
        description: entry.description,
        quantity: item.quantity,
        unit: entry.unit,
        unitAmount: entry.unitAmount,
        kind: entry.kind,
        discountPercent: item.discountPercent ?? '0',
        vatRate,
        vatNature: vatRate === '0' ? entry.vatNature : null,
      };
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
      const items = await itemsByProposal(tx, owner.organizationId, [row.id]);
      return toProposalResponse(row, items.get(row.id) ?? []);
    });
  }
}
