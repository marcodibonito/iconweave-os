import { Inject, Injectable } from '@nestjs/common';
import type {
  FicEmailChoice,
  ListResponse,
  SupplierCreate,
  SupplierKind,
  SupplierListQuery,
  SupplierResponse,
  SupplierKindBlockers,
  SupplierStatus,
  SupplierUpdate,
} from '@iconweave/contracts';
import { and, asc, count, countDistinct, eq, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { chosenFicEmail, emailMissing, ficEmailReading } from '../common/fic-email.js';
import { type Executor, iso, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { suppliers, commissionAgreements, commissions, commissionPayments, opportunities } = schema;

type SupplierRow = typeof suppliers.$inferSelect;

function toSupplierResponse(row: SupplierRow): SupplierResponse {
  return {
    id: row.id,
    kind: row.kind as SupplierKind,
    name: row.name,
    vatNumber: row.vatNumber,
    taxCode: row.taxCode,
    email: row.email,
    phone: row.phone,
    status: row.status as SupplierStatus,
    ficSupplierId: row.ficSupplierId,
    ...ficEmailReading(row),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

const SUPPLIER_NOT_FOUND = 'Fornitore non trovato.';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Elenco in parole di ciò che resta all'agente («1 accordo di provvigione, 2 righe di provvigione e …»). */
export function supplierKindBlockersText(blockers: SupplierKindBlockers): string {
  const parts = [
    blockers.agreements > 0 && plural(blockers.agreements, 'accordo di provvigione', 'accordi di provvigione'),
    blockers.commissions > 0 && plural(blockers.commissions, 'riga di provvigione', 'righe di provvigione'),
    blockers.payments > 0 && plural(blockers.payments, 'pagamento di provvigioni', 'pagamenti di provvigioni'),
    blockers.reviews > 0 &&
      plural(blockers.reviews, 'esame di nota di credito con storni sulle sue righe', 'esami di note di credito con storni sulle sue righe'),
    blockers.opportunities > 0 &&
      plural(blockers.opportunities, 'trattativa che lo indica come agente', 'trattative che lo indicano come agente'),
  ].filter((part): part is string => typeof part === 'string');
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}`;
}

const hasBlockers = (blockers: SupplierKindBlockers) =>
  blockers.agreements + blockers.commissions + blockers.payments + blockers.reviews + blockers.opportunities > 0;

/** Fornitori e agenti umani di vendita (fornitori con `kind = sales_agent`), limitati all'azienda della sessione. */
@Injectable()
export class SuppliersService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  async list(owner: OwnerContext, query: SupplierListQuery): Promise<ListResponse<SupplierResponse>> {
    const where = and(
      eq(suppliers.organizationId, owner.organizationId),
      query.status ? eq(suppliers.status, query.status) : undefined,
      query.kind ? eq(suppliers.kind, query.kind) : undefined,
      query.email ? emailMissing(suppliers.email) : undefined,
      textSearch(query.q, [suppliers.name, suppliers.vatNumber, suppliers.taxCode, suppliers.email]),
    );
    const [totalRow] = await this.db.select({ n: count() }).from(suppliers).where(where);
    const rows = await this.db
      .select()
      .from(suppliers)
      .where(where)
      .orderBy(asc(suppliers.name), asc(suppliers.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toSupplierResponse), total: totalRow?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  async get(owner: OwnerContext, id: string): Promise<SupplierResponse> {
    if (!isUuid(id)) throw notFound(SUPPLIER_NOT_FOUND);
    const [row] = await this.db
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, id), eq(suppliers.organizationId, owner.organizationId)));
    if (!row) throw notFound(SUPPLIER_NOT_FOUND);
    return toSupplierResponse(row);
  }

  async create(owner: OwnerContext, input: SupplierCreate): Promise<SupplierResponse> {
    const now = this.clock.now().toISOString();
    const [row] = await this.db
      .insert(suppliers)
      .values({
        organizationId: owner.organizationId,
        kind: input.kind,
        name: input.name,
        vatNumber: input.vatNumber ?? null,
        taxCode: input.taxCode ?? null,
        email: input.email ?? null,
        phone: input.phone ?? null,
        status: input.status,
        ficSupplierId: input.ficSupplierId ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('Inserimento del fornitore senza risultato');
    return toSupplierResponse(row);
  }

  /**
   * Modifica, anche del tipo. Da agente di vendita a fornitore solo se non resta nulla che appartiene a un agente:
   * altrimenti 409 `SUPPLIER_KIND_IN_USE` sul campo `kind` con i conteggi, e nulla cambia (nemmeno gli altri campi).
   * La riga del fornitore è bloccata per tutta la transazione: un accordo, una riga, un pagamento o una trattativa
   * creati in corsa aspettano (il database li lega al tipo con `for share`, migrazione 0015) e poi rileggono il tipo.
   */
  async update(owner: OwnerContext, id: string, patch: SupplierUpdate): Promise<SupplierResponse> {
    if (!isUuid(id)) throw notFound(SUPPLIER_NOT_FOUND);
    return this.db.transaction(async (tx) => {
      const scope = and(eq(suppliers.id, id), eq(suppliers.organizationId, owner.organizationId));
      const [current] = await tx.select({ kind: suppliers.kind }).from(suppliers).where(scope).for('update');
      if (!current) throw notFound(SUPPLIER_NOT_FOUND);
      if (current.kind === 'sales_agent' && patch.kind === 'supplier') {
        const blockers = await this.kindBlockers(tx, owner, id);
        if (hasBlockers(blockers)) {
          throw new DomainError(
            'SUPPLIER_KIND_IN_USE',
            `Resta agente di vendita: ha ancora ${supplierKindBlockersText(blockers)}. Per cambiare tipo non si cancella né si scollega nulla.`,
            'kind',
            { ...blockers },
          );
        }
      }
      const [row] = await tx
        .update(suppliers)
        .set({ ...patch, updatedAt: this.clock.now().toISOString() })
        .where(scope)
        .returning();
      if (!row) throw notFound(SUPPLIER_NOT_FOUND);
      return toSupplierResponse(row);
    });
  }

  /** Email scelta dal proprietario tra quelle trovate in Fatture in Cloud: fornitore bloccato, si scrive solo `email`. */
  async chooseFicEmail(owner: OwnerContext, id: string, choice: FicEmailChoice): Promise<SupplierResponse> {
    if (!isUuid(id)) throw notFound(SUPPLIER_NOT_FOUND);
    return this.db.transaction(async (tx) => {
      const scope = and(eq(suppliers.id, id), eq(suppliers.organizationId, owner.organizationId));
      const [current] = await tx.select().from(suppliers).where(scope).for('update');
      if (!current) throw notFound(SUPPLIER_NOT_FOUND);
      const email = chosenFicEmail(current, choice.address);
      const [row] = await tx.update(suppliers).set({ email, updatedAt: this.clock.now().toISOString() }).where(scope).returning();
      if (!row) throw notFound(SUPPLIER_NOT_FOUND);
      return toSupplierResponse(row);
    });
  }

  /** Ciò che appartiene all'agente nell'azienda della sessione: accordi, righe, pagamenti, esami con storni, trattative. */
  private async kindBlockers(executor: Executor, owner: OwnerContext, id: string): Promise<SupplierKindBlockers> {
    const org = owner.organizationId;
    const [agreements] = await executor
      .select({ n: count() })
      .from(commissionAgreements)
      .where(and(eq(commissionAgreements.organizationId, org), eq(commissionAgreements.supplierId, id)));
    const [rows] = await executor
      .select({ n: count(), reviews: countDistinct(commissions.creditNoteReviewId) })
      .from(commissions)
      .where(and(eq(commissions.organizationId, org), eq(commissions.supplierId, id)));
    const [payments] = await executor
      .select({ n: count() })
      .from(commissionPayments)
      .where(and(eq(commissionPayments.organizationId, org), eq(commissionPayments.supplierId, id)));
    const [followed] = await executor
      .select({ n: count() })
      .from(opportunities)
      .where(and(eq(opportunities.organizationId, org), eq(opportunities.salesAgentId, id)));
    return {
      agreements: agreements?.n ?? 0,
      commissions: rows?.n ?? 0,
      payments: payments?.n ?? 0,
      reviews: rows?.reviews ?? 0,
      opportunities: followed?.n ?? 0,
    };
  }

  /**
   * Agente di vendita indicato in una trattativa o in un accordo: dell'azienda, di tipo `sales_agent` e attivo;
   * altrimenti 422. Dentro una transazione la riga resta bloccata in condivisione fino al commit, così un cambio di
   * tipo concorrente aspetta (e poi trova la riga nuova).
   */
  async requireActiveSalesAgent(executor: Executor, owner: OwnerContext, id: string, field = 'salesAgentId') {
    const [row] = await executor
      .select({ kind: suppliers.kind, status: suppliers.status })
      .from(suppliers)
      .where(and(eq(suppliers.id, id), eq(suppliers.organizationId, owner.organizationId)))
      .for('share');
    if (!row) throw invalidReference(field, 'L\'agente di vendita indicato non esiste.');
    if (row.kind !== 'sales_agent') throw invalidReference(field, 'Il fornitore indicato non è un agente di vendita.');
    if (row.status !== 'active') throw invalidReference(field, 'L\'agente di vendita indicato è disattivato.');
  }

  /** Fornitore indicato in un abbonamento acquistato: dell'azienda e attivo; altrimenti 422. */
  async requireActive(executor: Executor, owner: OwnerContext, id: string, field = 'supplierId') {
    const [row] = await executor
      .select({ status: suppliers.status })
      .from(suppliers)
      .where(and(eq(suppliers.id, id), eq(suppliers.organizationId, owner.organizationId)));
    if (!row) throw invalidReference(field, 'Il fornitore indicato non esiste.');
    if (row.status !== 'active') throw invalidReference(field, 'Il fornitore indicato è disattivato.');
  }
}
