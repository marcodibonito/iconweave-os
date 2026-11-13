import { Inject, Injectable } from '@nestjs/common';
import {
  type CommissionAgreementCreate,
  type CommissionAgreementDetailResponse,
  type CommissionAgreementEnd,
  commissionAgreementIssues,
  type CommissionAgreementListQuery,
  type CommissionAgreementResponse,
  type CommissionAgreementShape,
  type CommissionAgreementStatus,
  type CommissionAgreementUpdate,
  type CommissionBase,
  type CommissionScope,
  type ListResponse,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, lockCommissions, previewCommissionRecalc, schema, sql } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { ClientsService } from '../clients/clients.service.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { type Executor, iso, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { SuppliersService } from '../suppliers/suppliers.service.js';
import { selectCommissions, totalsOf } from './commission-records.js';
import { CommissionsService } from './commissions.service.js';

const { commissionAgreements, commissions, suppliers, contracts, subscriptions, invoices } = schema;

const AGREEMENT_NOT_FOUND = 'Accordo provvigionale non trovato.';

type AgreementRow = typeof commissionAgreements.$inferSelect;

/** Campi che, dopo la prima riga di maturato, non si indicano più in una modifica (resta solo `validTo`). */
const LOCKED_FIELDS = [
  'supplierId',
  'scope',
  'contractId',
  'subscriptionId',
  'clientId',
  'base',
  'ratePercent',
  'fixedAmount',
  'currency',
  'validFrom',
] as const;

const columns = {
  agreement: commissionAgreements,
  supplierName: suppliers.name,
  locked: sql<boolean>`exists (select 1 from commissions c
    where c.organization_id = ${commissionAgreements.organizationId} and c.agreement_id = ${commissionAgreements.id})`,
};

function toAgreementResponse(row: { agreement: AgreementRow; supplierName: string; locked: boolean }): CommissionAgreementResponse {
  const { agreement } = row;
  return {
    id: agreement.id,
    supplierId: agreement.supplierId,
    supplierName: row.supplierName,
    scope: agreement.scope as CommissionScope,
    contractId: agreement.contractId,
    subscriptionId: agreement.subscriptionId,
    clientId: agreement.clientId,
    base: agreement.base as CommissionBase,
    ratePercent: agreement.ratePercent,
    fixedAmount: agreement.fixedAmount,
    currency: agreement.currency,
    validFrom: agreement.validFrom,
    validTo: agreement.validTo,
    status: agreement.status as CommissionAgreementStatus,
    locked: row.locked,
    createdAt: iso(agreement.createdAt),
    updatedAt: iso(agreement.updatedAt),
  };
}

function assertShape(shape: CommissionAgreementShape): void {
  const [issue] = commissionAgreementIssues(shape);
  if (issue) throw new DomainError('DATA_INVALID', issue.message, issue.field);
}

/**
 * Accordi provvigionali con gli agenti di vendita: senza accordo non matura nulla. Inseriti e chiusi dal proprietario;
 * nessuna cancellazione. Dopo la prima riga di maturato agente, ambito, oggetto, base, misura, valuta e decorrenza non
 * cambiano (lo impone anche il database): si chiude l'accordo e se ne crea uno nuovo. Ogni scrittura ricalcola le
 * provvigioni nella stessa transazione.
 */
@Injectable()
export class CommissionAgreementsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(SuppliersService) private readonly suppliersService: SuppliersService,
    @Inject(ClientsService) private readonly clients: ClientsService,
    @Inject(CommissionsService) private readonly commissions: CommissionsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  private select(executor: Executor) {
    return executor
      .select(columns)
      .from(commissionAgreements)
      .innerJoin(
        suppliers,
        and(eq(suppliers.id, commissionAgreements.supplierId), eq(suppliers.organizationId, commissionAgreements.organizationId)),
      );
  }

  async list(owner: OwnerContext, query: CommissionAgreementListQuery): Promise<ListResponse<CommissionAgreementResponse>> {
    const where = and(
      eq(commissionAgreements.organizationId, owner.organizationId),
      query.supplierId ? eq(commissionAgreements.supplierId, query.supplierId) : undefined,
      query.scope ? eq(commissionAgreements.scope, query.scope) : undefined,
      query.base ? eq(commissionAgreements.base, query.base) : undefined,
      query.status ? eq(commissionAgreements.status, query.status) : undefined,
      query.contractId ? eq(commissionAgreements.contractId, query.contractId) : undefined,
      query.subscriptionId ? eq(commissionAgreements.subscriptionId, query.subscriptionId) : undefined,
      query.clientId ? eq(commissionAgreements.clientId, query.clientId) : undefined,
    );
    const [total] = await this.db.select({ n: count() }).from(commissionAgreements).where(where);
    const rows = await this.select(this.db)
      .where(where)
      .orderBy(desc(commissionAgreements.validFrom), desc(commissionAgreements.createdAt), asc(commissionAgreements.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toAgreementResponse), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  private async find(executor: Executor, owner: OwnerContext, id: string, lock = false): Promise<AgreementRow> {
    if (!isUuid(id)) throw notFound(AGREEMENT_NOT_FOUND);
    const query = executor
      .select()
      .from(commissionAgreements)
      .where(and(eq(commissionAgreements.organizationId, owner.organizationId), eq(commissionAgreements.id, id)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound(AGREEMENT_NOT_FOUND);
    return row;
  }

  async get(owner: OwnerContext, id: string): Promise<CommissionAgreementDetailResponse> {
    await this.find(this.db, owner, id);
    return this.detail(this.db, owner, id);
  }

  private async detail(executor: Executor, owner: OwnerContext, id: string): Promise<CommissionAgreementDetailResponse> {
    const [row] = await this.select(executor).where(
      and(eq(commissionAgreements.organizationId, owner.organizationId), eq(commissionAgreements.id, id)),
    );
    if (!row) throw notFound(AGREEMENT_NOT_FOUND);
    const records = await selectCommissions(executor).where(
      and(eq(commissions.organizationId, owner.organizationId), eq(commissions.agreementId, id), eq(commissions.kind, 'accrual')),
    );
    const plan = await previewCommissionRecalc(executor, owner.organizationId);
    return {
      ...toAgreementResponse(row),
      totals: totalsOf(records),
      notices: plan.notices.filter((notice) => notice.agreementId === id),
    };
  }

  async create(owner: OwnerContext, input: CommissionAgreementCreate): Promise<CommissionAgreementDetailResponse> {
    return this.db.transaction(async (tx) => {
      await lockCommissions(tx, owner.organizationId);
      await this.suppliersService.requireActiveSalesAgent(tx, owner, input.supplierId, 'supplierId');
      await this.requireObject(tx, owner, input);
      const now = this.now();
      const [row] = await tx
        .insert(commissionAgreements)
        .values({
          organizationId: owner.organizationId,
          supplierId: input.supplierId,
          scope: input.scope,
          contractId: input.contractId ?? null,
          subscriptionId: input.subscriptionId ?? null,
          clientId: input.clientId ?? null,
          base: input.base,
          ratePercent: input.ratePercent ?? null,
          fixedAmount: input.fixedAmount ?? null,
          currency: input.currency,
          validFrom: input.validFrom,
          validTo: input.validTo ?? null,
          status: 'active',
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!row) throw new Error('Inserimento dell\'accordo senza risultato');
      await this.commissions.recalculateIn(tx, owner);
      return this.detail(tx, owner, row.id);
    });
  }

  async update(owner: OwnerContext, id: string, patch: CommissionAgreementUpdate): Promise<CommissionAgreementDetailResponse> {
    return this.db.transaction(async (tx) => {
      await lockCommissions(tx, owner.organizationId);
      const current = await this.find(tx, owner, id, true);
      if (current.status === 'ended') throw new DomainError('STATE_CONFLICT', 'L\'accordo è chiuso: non si modifica più.');
      const locked = await this.hasCommissions(tx, owner, id);
      if (locked) {
        // si indica solo `validTo`: un altro campo è rifiutato, anche con lo stesso valore
        const changed = LOCKED_FIELDS.find((field) => patch[field] !== undefined);
        if (changed) {
          throw new DomainError(
            'STATE_CONFLICT',
            'L\'accordo ha già righe di maturato: si cambia solo la fine della validità. Per il resto chiudilo e creane uno nuovo.',
            changed,
          );
        }
      }
      const merged = {
        supplierId: patch.supplierId ?? current.supplierId,
        scope: patch.scope ?? (current.scope as CommissionScope),
        contractId: patch.contractId === undefined ? current.contractId : patch.contractId,
        subscriptionId: patch.subscriptionId === undefined ? current.subscriptionId : patch.subscriptionId,
        clientId: patch.clientId === undefined ? current.clientId : patch.clientId,
        base: patch.base ?? (current.base as CommissionBase),
        ratePercent: patch.ratePercent === undefined ? current.ratePercent : patch.ratePercent,
        fixedAmount: patch.fixedAmount === undefined ? current.fixedAmount : patch.fixedAmount,
        currency: patch.currency ?? current.currency,
        validFrom: patch.validFrom ?? current.validFrom,
        validTo: patch.validTo === undefined ? current.validTo : patch.validTo,
      };
      assertShape(merged);
      if (patch.supplierId !== undefined) await this.suppliersService.requireActiveSalesAgent(tx, owner, merged.supplierId, 'supplierId');
      if (patch.scope !== undefined || patch.contractId !== undefined || patch.subscriptionId !== undefined || patch.clientId !== undefined) {
        await this.requireObject(tx, owner, merged);
      }
      if (patch.validTo !== undefined && merged.validTo !== null) await this.assertCoversFacts(tx, owner, id, merged.validTo);
      await tx
        .update(commissionAgreements)
        .set({ ...merged, updatedAt: this.now() })
        .where(and(eq(commissionAgreements.organizationId, owner.organizationId), eq(commissionAgreements.id, id)));
      await this.commissions.recalculateIn(tx, owner);
      return this.detail(tx, owner, id);
    });
  }

  /** Chiusura: l'accordo resta, con la fine della validità; i fatti successivi non maturano più. */
  async end(owner: OwnerContext, id: string, input: CommissionAgreementEnd): Promise<CommissionAgreementDetailResponse> {
    return this.db.transaction(async (tx) => {
      await lockCommissions(tx, owner.organizationId);
      const current = await this.find(tx, owner, id, true);
      if (current.status === 'ended') throw new DomainError('STATE_CONFLICT', 'L\'accordo è già chiuso.');
      if (input.validTo < current.validFrom) {
        throw new DomainError('DATA_INVALID', 'La fine della validità non può precedere l\'inizio.', 'validTo');
      }
      await this.assertCoversFacts(tx, owner, id, input.validTo);
      await tx
        .update(commissionAgreements)
        .set({ status: 'ended', validTo: input.validTo, updatedAt: this.now() })
        .where(and(eq(commissionAgreements.organizationId, owner.organizationId), eq(commissionAgreements.id, id)));
      await this.commissions.recalculateIn(tx, owner);
      return this.detail(tx, owner, id);
    });
  }

  private async hasCommissions(executor: Executor, owner: OwnerContext, id: string): Promise<boolean> {
    const [row] = await executor
      .select({ id: commissions.id })
      .from(commissions)
      .where(and(eq(commissions.organizationId, owner.organizationId), eq(commissions.agreementId, id)))
      .limit(1);
    return row !== undefined;
  }

  /**
   * La fine della validità non lascia fuori fatti già maturati: non prima della data d'origine più recente (emissione
   * della fattura o firma del contratto).
   */
  private async assertCoversFacts(executor: Executor, owner: OwnerContext, id: string, validTo: string): Promise<void> {
    const [row] = await executor
      .select({
        latest: sql<string | null>`max(coalesce(${invoices.issueDate}, ${contracts.signedOn}, ${commissions.accruedOn}))::text`,
      })
      .from(commissions)
      .leftJoin(invoices, and(eq(invoices.organizationId, commissions.organizationId), eq(invoices.id, commissions.invoiceId)))
      .leftJoin(contracts, and(eq(contracts.organizationId, commissions.organizationId), eq(contracts.id, commissions.contractId)))
      .where(and(eq(commissions.organizationId, owner.organizationId), eq(commissions.agreementId, id), eq(commissions.kind, 'accrual')));
    if (row?.latest && validTo < row.latest) {
      throw new DomainError(
        'DATA_INVALID',
        `L'accordo ha maturato su un fatto del ${row.latest}: la fine della validità non può precederlo.`,
        'validTo',
      );
    }
  }

  /** Oggetto dell'accordo: contratto, abbonamento venduto o cliente dell'azienda; altrimenti 422 sul campo. */
  private async requireObject(
    executor: Executor,
    owner: OwnerContext,
    shape: { scope: CommissionScope; contractId?: string | null; subscriptionId?: string | null; clientId?: string | null },
  ): Promise<void> {
    if (shape.scope === 'contract' && shape.contractId) {
      const [row] = await executor
        .select({ id: contracts.id })
        .from(contracts)
        .where(and(eq(contracts.organizationId, owner.organizationId), eq(contracts.id, shape.contractId)));
      if (!row) throw invalidReference('contractId', 'Il contratto indicato non esiste.');
    }
    if (shape.scope === 'subscription' && shape.subscriptionId) {
      const [row] = await executor
        .select({ direction: subscriptions.direction })
        .from(subscriptions)
        .where(and(eq(subscriptions.organizationId, owner.organizationId), eq(subscriptions.id, shape.subscriptionId)));
      if (!row) throw invalidReference('subscriptionId', 'L\'abbonamento indicato non esiste.');
      if (row.direction !== 'sold') throw invalidReference('subscriptionId', 'L\'abbonamento indicato è acquistato, non venduto.');
    }
    if (shape.scope === 'client_invoices' && shape.clientId) {
      await this.clients.requireUsable(executor, owner, shape.clientId, 'clientId');
    }
  }
}
