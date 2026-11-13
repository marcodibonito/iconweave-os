import { Inject, Injectable } from '@nestjs/common';
import type {
  ListResponse,
  SupplierCreate,
  SupplierKind,
  SupplierListQuery,
  SupplierResponse,
  SupplierStatus,
  SupplierUpdate,
} from '@iconweave/contracts';
import { and, asc, count, eq, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { invalidReference, notFound } from '../common/domain-error.js';
import { type Executor, iso, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { suppliers } = schema;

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
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

const SUPPLIER_NOT_FOUND = 'Fornitore non trovato.';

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

  async update(owner: OwnerContext, id: string, patch: SupplierUpdate): Promise<SupplierResponse> {
    if (!isUuid(id)) throw notFound(SUPPLIER_NOT_FOUND);
    const [row] = await this.db
      .update(suppliers)
      .set({ ...patch, updatedAt: this.clock.now().toISOString() })
      .where(and(eq(suppliers.id, id), eq(suppliers.organizationId, owner.organizationId)))
      .returning();
    if (!row) throw notFound(SUPPLIER_NOT_FOUND);
    return toSupplierResponse(row);
  }

  /** Agente di vendita indicato in una trattativa: dell'azienda, di tipo `sales_agent` e attivo; altrimenti 422. */
  async requireActiveSalesAgent(executor: Executor, owner: OwnerContext, id: string, field = 'salesAgentId') {
    const [row] = await executor
      .select({ kind: suppliers.kind, status: suppliers.status })
      .from(suppliers)
      .where(and(eq(suppliers.id, id), eq(suppliers.organizationId, owner.organizationId)));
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
