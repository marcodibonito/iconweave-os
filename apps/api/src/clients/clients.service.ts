import { Inject, Injectable } from '@nestjs/common';
import type {
  ClientCreate,
  ClientDetailResponse,
  ClientKind,
  ClientListQuery,
  ClientResponse,
  ClientStatus,
  ClientUpdate,
  ContactCreate,
  ContactResponse,
  ContactUpdate,
  FicEmailChoice,
  ListResponse,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, ne, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { invalidReference, notFound } from '../common/domain-error.js';
import { chosenFicEmail, emailMissing, ficEmailReading } from '../common/fic-email.js';
import { type Executor, iso, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { clients, clientContacts } = schema;

type ClientRow = typeof clients.$inferSelect;
type ContactRow = typeof clientContacts.$inferSelect;

export function toClientResponse(row: ClientRow): ClientResponse {
  return {
    id: row.id,
    kind: row.kind as ClientKind,
    name: row.name,
    vatNumber: row.vatNumber,
    taxCode: row.taxCode,
    sdiCode: row.sdiCode,
    pec: row.pec,
    email: row.email,
    phone: row.phone,
    address: row.address,
    city: row.city,
    province: row.province,
    postalCode: row.postalCode,
    country: row.country,
    status: row.status as ClientStatus,
    ficClientId: row.ficClientId,
    ...ficEmailReading(row),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function toContactResponse(row: ContactRow): ContactResponse {
  return {
    id: row.id,
    clientId: row.clientId,
    fullName: row.fullName,
    role: row.role,
    email: row.email,
    phone: row.phone,
    isPrimary: row.isPrimary,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

const CLIENT_NOT_FOUND = 'Cliente non trovato.';
const CONTACT_NOT_FOUND = 'Referente non trovato.';

/** Clienti e referenti. Ogni lettura e scrittura è limitata all'azienda della sessione. */
@Injectable()
export class ClientsService {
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

  async list(owner: OwnerContext, query: ClientListQuery): Promise<ListResponse<ClientResponse>> {
    const where = and(
      eq(clients.organizationId, owner.organizationId),
      query.status ? eq(clients.status, query.status) : undefined,
      query.kind ? eq(clients.kind, query.kind) : undefined,
      query.email ? emailMissing(clients.email) : undefined,
      textSearch(query.q, [clients.name, clients.vatNumber, clients.taxCode, clients.email]),
    );
    const [totalRow] = await this.db.select({ n: count() }).from(clients).where(where);
    const rows = await this.db
      .select()
      .from(clients)
      .where(where)
      .orderBy(asc(clients.name), asc(clients.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toClientResponse), total: totalRow?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  /** Cliente dell'azienda, oppure 404 (anche se esiste in un'altra azienda). */
  private async find(executor: Executor, owner: OwnerContext, id: string, lock = false): Promise<ClientRow> {
    if (!isUuid(id)) throw notFound(CLIENT_NOT_FOUND);
    const query = executor
      .select()
      .from(clients)
      .where(and(eq(clients.id, id), eq(clients.organizationId, owner.organizationId)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound(CLIENT_NOT_FOUND);
    return row;
  }

  async get(owner: OwnerContext, id: string): Promise<ClientDetailResponse> {
    const client = await this.find(this.db, owner, id);
    const contacts = await this.db
      .select()
      .from(clientContacts)
      .where(and(eq(clientContacts.clientId, client.id), eq(clientContacts.organizationId, owner.organizationId)))
      .orderBy(desc(clientContacts.isPrimary), asc(clientContacts.fullName), asc(clientContacts.id));
    return { ...toClientResponse(client), contacts: contacts.map(toContactResponse) };
  }

  async create(owner: OwnerContext, input: ClientCreate): Promise<ClientResponse> {
    return toClientResponse(await this.insert(this.db, owner, input));
  }

  /** Inserisce un cliente; usata anche dalla conversione del lead, dentro la sua transazione. */
  async insert(executor: Executor, owner: OwnerContext, input: ClientCreate): Promise<ClientRow> {
    const now = this.now();
    const [row] = await executor
      .insert(clients)
      .values({
        organizationId: owner.organizationId,
        kind: input.kind,
        name: input.name,
        vatNumber: input.vatNumber ?? null,
        taxCode: input.taxCode ?? null,
        sdiCode: input.sdiCode ?? null,
        pec: input.pec ?? null,
        email: input.email ?? null,
        phone: input.phone ?? null,
        address: input.address ?? null,
        city: input.city ?? null,
        province: input.province ?? null,
        postalCode: input.postalCode ?? null,
        country: input.country,
        status: input.status,
        ficClientId: input.ficClientId ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('Inserimento del cliente senza risultato');
    return row;
  }

  async update(owner: OwnerContext, id: string, patch: ClientUpdate): Promise<ClientResponse> {
    await this.find(this.db, owner, id);
    const [row] = await this.db
      .update(clients)
      .set({ ...patch, updatedAt: this.now() })
      .where(and(eq(clients.id, id), eq(clients.organizationId, owner.organizationId)))
      .returning();
    if (!row) throw notFound(CLIENT_NOT_FOUND);
    return toClientResponse(row);
  }

  /** Email scelta dal proprietario tra quelle trovate in Fatture in Cloud: cliente bloccato, si scrive solo `email`. */
  async chooseFicEmail(owner: OwnerContext, id: string, choice: FicEmailChoice): Promise<ClientDetailResponse> {
    await this.db.transaction(async (tx) => {
      const client = await this.find(tx, owner, id, true);
      await tx
        .update(clients)
        .set({ email: chosenFicEmail(client, choice.address), updatedAt: this.now() })
        .where(and(eq(clients.id, client.id), eq(clients.organizationId, owner.organizationId)));
    });
    return this.get(owner, id);
  }

  /**
   * Cliente indicato nel corpo di una richiesta (per esempio una trattativa): deve essere dell'azienda e non
   * disattivato, altrimenti 422 sul campo indicato.
   */
  async requireUsable(executor: Executor, owner: OwnerContext, clientId: string, field = 'clientId'): Promise<ClientRow> {
    const [row] = await executor
      .select()
      .from(clients)
      .where(and(eq(clients.id, clientId), eq(clients.organizationId, owner.organizationId)));
    if (!row) throw invalidReference(field, 'Il cliente indicato non esiste.');
    if (row.status === 'inactive') throw invalidReference(field, 'Il cliente indicato è disattivato.');
    return row;
  }

  /** Toglie il principale agli altri referenti del cliente (dentro la transazione che ha bloccato il cliente). */
  private async clearPrimary(executor: Executor, owner: OwnerContext, clientId: string, except: string | null) {
    await executor
      .update(clientContacts)
      .set({ isPrimary: false, updatedAt: this.now() })
      .where(
        and(
          eq(clientContacts.organizationId, owner.organizationId),
          eq(clientContacts.clientId, clientId),
          eq(clientContacts.isPrimary, true),
          except ? ne(clientContacts.id, except) : undefined,
        ),
      );
  }

  /** Nuovo referente. Il cliente resta bloccato fino al commit: due principali insieme non possono nascere. */
  async addContact(owner: OwnerContext, clientId: string, input: ContactCreate): Promise<ContactResponse> {
    return this.db.transaction(async (tx) => {
      const client = await this.find(tx, owner, clientId, true);
      if (input.isPrimary) await this.clearPrimary(tx, owner, client.id, null);
      return toContactResponse(await this.insertContact(tx, owner, client.id, input));
    });
  }

  /** Inserisce un referente; usata anche dalla conversione del lead. */
  async insertContact(executor: Executor, owner: OwnerContext, clientId: string, input: ContactCreate): Promise<ContactRow> {
    const now = this.now();
    const [row] = await executor
      .insert(clientContacts)
      .values({
        organizationId: owner.organizationId,
        clientId,
        fullName: input.fullName,
        role: input.role ?? null,
        email: input.email ?? null,
        phone: input.phone ?? null,
        isPrimary: input.isPrimary,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('Inserimento del referente senza risultato');
    return row;
  }

  async updateContact(
    owner: OwnerContext,
    clientId: string,
    contactId: string,
    patch: ContactUpdate,
  ): Promise<ContactResponse> {
    return this.db.transaction(async (tx) => {
      const client = await this.find(tx, owner, clientId, true);
      if (!isUuid(contactId)) throw notFound(CONTACT_NOT_FOUND);
      const where = and(
        eq(clientContacts.id, contactId),
        eq(clientContacts.clientId, client.id),
        eq(clientContacts.organizationId, owner.organizationId),
      );
      const [existing] = await tx.select({ id: clientContacts.id }).from(clientContacts).where(where);
      if (!existing) throw notFound(CONTACT_NOT_FOUND);
      if (patch.isPrimary) await this.clearPrimary(tx, owner, client.id, contactId);
      const [row] = await tx
        .update(clientContacts)
        .set({ ...patch, updatedAt: this.now() })
        .where(where)
        .returning();
      if (!row) throw notFound(CONTACT_NOT_FOUND);
      return toContactResponse(row);
    });
  }
}
