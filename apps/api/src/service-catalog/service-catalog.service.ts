import { Inject, Injectable } from '@nestjs/common';
import {
  isServiceItemKind,
  type ServiceCatalogCreate,
  type ServiceCatalogItemResponse,
  type ServiceCatalogListQuery,
  type ServiceCatalogListResponse,
  type ServiceCatalogUpdate,
  type ServiceItemLockedField,
  type ServiceUnit,
  isVatNature,
  type VatNature,
  type VatRate,
  vatNatureIssue,
  vatRateOf,
} from '@iconweave/contracts';
import { sameAmount } from '@iconweave/core';
import { and, asc, count, eq, inArray, isNull, schema, sql } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { type Executor, iso, isUuid, textSearch } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { serviceCatalogItems, proposalItems } = schema;

type CatalogRow = typeof serviceCatalogItems.$inferSelect;

const ITEM_NOT_FOUND = 'Voce del listino non trovata.';

/** Nome in parole dei campi bloccati, per il messaggio del 409. */
const LOCKED_FIELD_TEXT: Readonly<Record<ServiceItemLockedField, string>> = {
  code: 'il codice',
  unitAmount: 'l’importo',
  currency: 'la valuta',
  unit: 'l’unità',
};

const VAT_RATE_REQUIRED =
  "Indica l'aliquota IVA della voce (22, 10, 5, 4 o 0; con 0 anche la natura dell'operazione).";

/** Aliquota come la salva il database (`numeric(4,2)`): «22» ⇒ «22.00». */
function vatRateNumeric(rate: VatRate): string {
  return `${rate}.00`;
}

/**
 * IVA dopo la modifica, o null se la modifica non la tocca. Aliquota diversa da 0 senza natura nel corpo ⇒ natura
 * tolta; natura mandata senza aliquota ⇒ si controlla con l'aliquota salvata (una voce senza aliquota la chiede).
 */
function nextVat(current: CatalogRow, patch: ServiceCatalogUpdate): { rate: VatRate; nature: VatNature | null } | null {
  if (patch.vatRate === undefined && patch.vatNature === undefined) return null;
  const rate = patch.vatRate ?? vatRateOf(current.vatRate);
  if (rate === null) throw new DomainError('DATA_INVALID', VAT_RATE_REQUIRED, 'vatRate');
  const saved = isVatNature(current.vatNature) ? current.vatNature : null;
  const nature = patch.vatNature !== undefined ? patch.vatNature : rate === '0' ? saved : null;
  return { rate, nature };
}

export function toServiceCatalogItemResponse(row: CatalogRow, usedInProposalItems: number): ServiceCatalogItemResponse {
  return {
    id: row.id,
    code: row.code,
    description: row.description,
    unitAmount: row.unitAmount,
    currency: row.currency,
    unit: row.unit as ServiceUnit,
    kind: isServiceItemKind(row.kind) ? row.kind : null,
    vatRate: vatRateOf(row.vatRate),
    vatNature: isVatNature(row.vatNature) ? row.vatNature : null,
    active: row.active,
    notes: row.notes,
    usedInProposalItems,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/**
 * Listino dei servizi dell'azienda della sessione. I prezzi li scrive il proprietario; una voce usata in una riga
 * d'offerta non cambia codice, importo, valuta né unità (lo impone anche il database, `service_catalog_items_guard`).
 */
@Injectable()
export class ServiceCatalogService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Righe d'offerta che usano ciascuna voce (una lettura aggregata). */
  private async usage(executor: Executor, organizationId: string, ids: readonly string[]): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const rows = await executor
      .select({ id: proposalItems.catalogItemId, n: count() })
      .from(proposalItems)
      .where(and(eq(proposalItems.organizationId, organizationId), inArray(proposalItems.catalogItemId, [...ids])))
      .groupBy(proposalItems.catalogItemId);
    return new Map(rows.filter((row) => row.id !== null).map((row) => [row.id as string, row.n]));
  }

  /**
   * Elenco con filtri (attive, valuta, tipo, ricerca) e pagine; `kindMissing` conta le voci dell'azienda ancora da
   * indicare su tutto il listino, non sul filtro (per l'avviso in cima).
   */
  async list(owner: OwnerContext, query: ServiceCatalogListQuery): Promise<ServiceCatalogListResponse> {
    const where = and(
      eq(serviceCatalogItems.organizationId, owner.organizationId),
      query.active === undefined ? undefined : eq(serviceCatalogItems.active, query.active),
      query.currency ? eq(serviceCatalogItems.currency, query.currency) : undefined,
      query.kind === undefined
        ? undefined
        : query.kind === 'missing'
          ? isNull(serviceCatalogItems.kind)
          : eq(serviceCatalogItems.kind, query.kind),
      query.vat === undefined
        ? undefined
        : query.vat === 'missing'
          ? isNull(serviceCatalogItems.vatRate)
          : eq(serviceCatalogItems.vatRate, vatRateNumeric(query.vat)),
      textSearch(query.q, [serviceCatalogItems.code, serviceCatalogItems.description]),
    );
    const [totalRow] = await this.db.select({ n: count() }).from(serviceCatalogItems).where(where);
    const [missingRow] = await this.db
      .select({
        n: count(sql`case when ${serviceCatalogItems.kind} is null then 1 end`),
        vat: count(sql`case when ${serviceCatalogItems.vatRate} is null then 1 end`),
      })
      .from(serviceCatalogItems)
      .where(eq(serviceCatalogItems.organizationId, owner.organizationId));
    const rows = await this.db
      .select()
      .from(serviceCatalogItems)
      .where(where)
      .orderBy(asc(serviceCatalogItems.code), asc(serviceCatalogItems.id))
      .limit(query.limit)
      .offset(query.offset);
    const used = await this.usage(
      this.db,
      owner.organizationId,
      rows.map((row) => row.id),
    );
    return {
      items: rows.map((row) => toServiceCatalogItemResponse(row, used.get(row.id) ?? 0)),
      total: totalRow?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
      kindMissing: missingRow?.n ?? 0,
      vatMissing: missingRow?.vat ?? 0,
    };
  }

  async get(owner: OwnerContext, id: string): Promise<ServiceCatalogItemResponse> {
    if (!isUuid(id)) throw notFound(ITEM_NOT_FOUND);
    const [row] = await this.db
      .select()
      .from(serviceCatalogItems)
      .where(and(eq(serviceCatalogItems.id, id), eq(serviceCatalogItems.organizationId, owner.organizationId)));
    if (!row) throw notFound(ITEM_NOT_FOUND);
    const used = await this.usage(this.db, owner.organizationId, [id]);
    return toServiceCatalogItemResponse(row, used.get(id) ?? 0);
  }

  /** Nuova voce: il tipo (prodotto o lavoro) è obbligatorio, altrimenti 422 con `field: 'kind'`. */
  async create(owner: OwnerContext, input: ServiceCatalogCreate): Promise<ServiceCatalogItemResponse> {
    if (input.kind === undefined) {
      throw new DomainError(
        'DATA_INVALID',
        'Indica il tipo della voce: prodotto (abbonamento, licenza, servizio già pronto) o lavoro da fare (sviluppo, configurazione, formazione…).',
        'kind',
      );
    }
    if (input.vatRate === undefined) {
      throw new DomainError('DATA_INVALID', VAT_RATE_REQUIRED, 'vatRate');
    }
    const vatNature = input.vatNature ?? null;
    const natureIssue = vatNatureIssue(input.vatRate, vatNature);
    if (natureIssue) throw new DomainError('DATA_INVALID', natureIssue.message, natureIssue.field);
    const now = this.clock.now().toISOString();
    const [row] = await this.db
      .insert(serviceCatalogItems)
      .values({
        organizationId: owner.organizationId,
        code: input.code,
        description: input.description,
        unitAmount: input.unitAmount,
        currency: input.currency,
        unit: input.unit,
        kind: input.kind,
        vatRate: vatRateNumeric(input.vatRate),
        vatNature,
        active: true,
        notes: input.notes ?? null,
        createdBy: owner.userId,
        updatedBy: owner.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('Inserimento della voce del listino senza risultato');
    return toServiceCatalogItemResponse(row, 0);
  }

  /**
   * Modifica. La riga resta bloccata per la transazione: una riga d'offerta che la usa in corsa aspetta (il database la
   * legge `for share`). Se la voce è già usata, cambiare codice, importo, valuta o unità ⇒ 409 `SERVICE_ITEM_IN_USE` con
   * il campo, e nulla cambia; rimandare lo stesso valore non è un cambio. Il tipo (prodotto o lavoro) non è bloccato: si
   * cambia anche su una voce usata (le righe d'offerta hanno la loro istantanea).
   */
  async update(owner: OwnerContext, id: string, patch: ServiceCatalogUpdate): Promise<ServiceCatalogItemResponse> {
    if (!isUuid(id)) throw notFound(ITEM_NOT_FOUND);
    return this.db.transaction(async (tx) => {
      const scope = and(eq(serviceCatalogItems.id, id), eq(serviceCatalogItems.organizationId, owner.organizationId));
      const [current] = await tx.select().from(serviceCatalogItems).where(scope).for('update');
      if (!current) throw notFound(ITEM_NOT_FOUND);
      const used = (await this.usage(tx, owner.organizationId, [id])).get(id) ?? 0;
      if (used > 0) {
        const changed: ServiceItemLockedField[] = [];
        if (patch.code !== undefined && patch.code !== current.code) changed.push('code');
        if (patch.unitAmount !== undefined && !sameAmount(patch.unitAmount, current.unitAmount)) changed.push('unitAmount');
        if (patch.currency !== undefined && patch.currency !== current.currency) changed.push('currency');
        if (patch.unit !== undefined && patch.unit !== current.unit) changed.push('unit');
        const first = changed[0];
        if (first !== undefined) {
          throw new DomainError(
            'SERVICE_ITEM_IN_USE',
            `La voce è già usata in ${used === 1 ? 'una riga d’offerta' : `${used} righe d’offerta`}: ${LOCKED_FIELD_TEXT[first]} non cambia. ` +
              'Disattivala e crea una voce nuova.',
            first,
            { proposalItems: used },
          );
        }
      }
      // IVA: aliquota e natura si cambiano anche su una voce usata (le righe d'offerta hanno l'istantanea). Un'aliquota
      // diversa da 0 toglie da sé la natura; con 0 la natura serve (mandata ora o già salvata).
      const vat = nextVat(current, patch);
      if (vat) {
        const natureIssue = vatNatureIssue(vat.rate, vat.nature);
        if (natureIssue) throw new DomainError('DATA_INVALID', natureIssue.message, natureIssue.field);
      }
      const values: Partial<typeof serviceCatalogItems.$inferInsert> = {
        updatedBy: owner.userId,
        updatedAt: this.clock.now().toISOString(),
      };
      if (patch.code !== undefined) values.code = patch.code;
      if (patch.description !== undefined) values.description = patch.description;
      if (patch.unitAmount !== undefined) values.unitAmount = patch.unitAmount;
      if (patch.currency !== undefined) values.currency = patch.currency;
      if (patch.unit !== undefined) values.unit = patch.unit;
      if (patch.kind !== undefined) values.kind = patch.kind;
      if (vat) {
        values.vatRate = vatRateNumeric(vat.rate);
        values.vatNature = vat.nature;
      }
      if (patch.notes !== undefined) values.notes = patch.notes;
      if (patch.active !== undefined) values.active = patch.active;
      const [row] = await tx.update(serviceCatalogItems).set(values).where(scope).returning();
      if (!row) throw notFound(ITEM_NOT_FOUND);
      return toServiceCatalogItemResponse(row, used);
    });
  }
}
