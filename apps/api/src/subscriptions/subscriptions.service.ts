import { Inject, Injectable } from '@nestjs/common';
import type {
  ListResponse,
  SubscriptionCancel,
  SubscriptionCreate,
  SubscriptionDetailResponse,
  SubscriptionDirection,
  SubscriptionListQuery,
  SubscriptionPeriod,
  SubscriptionRenew,
  SubscriptionResponse,
  SubscriptionStatus,
  SubscriptionUpdate,
} from '@iconweave/contracts';
import { and, asc, count, desc, eq, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { ClientsService } from '../clients/clients.service.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { type Executor, isUuid, textSearch } from '../common/persistence.js';
import { ContractsService } from '../contracts/contracts.service.js';
import { DatabaseService } from '../database/database.service.js';
import { DeadlinesService } from '../deadlines/deadlines.service.js';
import { closeDerivedDeadlines, type DerivedOrigin, syncDerivedDeadline } from '../deadlines/derived-deadlines.js';
import { firstRenewal, nextRenewal, romeDate, subscriptionDeadline } from '../deadlines/rules.js';
import { SuppliersService } from '../suppliers/suppliers.service.js';
import { type SubscriptionRow, toSubscriptionResponse } from './subscription-response.js';

const { subscriptions } = schema;

const SUBSCRIPTION_NOT_FOUND = 'Abbonamento non trovato.';

const origin = (id: string): DerivedOrigin => ({ kind: 'subscription_renewal', table: 'subscriptions', id });

function assertRenewalAfterStart(startsOn: string, nextRenewalOn: string): void {
  if (nextRenewalOn <= startsOn) {
    throw new DomainError('DATA_INVALID', 'Il prossimo rinnovo deve seguire la decorrenza.', 'nextRenewalOn');
  }
}

/**
 * Servizi in abbonamento, venduti ai clienti (con cliente e contratto) e acquistati dai fornitori. Rinnovare e
 * disdire sono decisioni del proprietario, prese fuori dal sistema: qui si registrano. Il prossimo rinnovo di un
 * abbonamento attivo o sospeso ha una scadenza `subscription_renewal`, generata nella stessa transazione.
 */
@Injectable()
export class SubscriptionsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ClientsService) private readonly clients: ClientsService,
    @Inject(SuppliersService) private readonly suppliers: SuppliersService,
    @Inject(ContractsService) private readonly contracts: ContractsService,
    @Inject(DeadlinesService) private readonly deadlines: DeadlinesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  async list(owner: OwnerContext, query: SubscriptionListQuery): Promise<ListResponse<SubscriptionResponse>> {
    const where = and(
      eq(subscriptions.organizationId, owner.organizationId),
      query.direction ? eq(subscriptions.direction, query.direction) : undefined,
      query.status ? eq(subscriptions.status, query.status) : undefined,
      query.clientId ? eq(subscriptions.clientId, query.clientId) : undefined,
      query.supplierId ? eq(subscriptions.supplierId, query.supplierId) : undefined,
      query.contractId ? eq(subscriptions.contractId, query.contractId) : undefined,
      textSearch(query.q, [subscriptions.serviceName]),
    );
    const [totalRow] = await this.db.select({ n: count() }).from(subscriptions).where(where);
    const rows = await this.db
      .select()
      .from(subscriptions)
      .where(where)
      .orderBy(desc(subscriptions.createdAt), asc(subscriptions.id))
      .limit(query.limit)
      .offset(query.offset);
    return {
      items: rows.map(toSubscriptionResponse),
      total: totalRow?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  private async find(executor: Executor, owner: OwnerContext, id: string, lock = false): Promise<SubscriptionRow> {
    if (!isUuid(id)) throw notFound(SUBSCRIPTION_NOT_FOUND);
    const query = executor
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.id, id), eq(subscriptions.organizationId, owner.organizationId)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound(SUBSCRIPTION_NOT_FOUND);
    return row;
  }

  async get(owner: OwnerContext, id: string): Promise<SubscriptionDetailResponse> {
    const subscription = await this.find(this.db, owner, id);
    return {
      ...toSubscriptionResponse(subscription),
      deadlines: await this.deadlines.forOrigin(this.db, owner, 'subscriptions', subscription.id),
    };
  }

  async create(owner: OwnerContext, input: SubscriptionCreate): Promise<SubscriptionResponse> {
    return this.db.transaction(async (tx) => {
      let clientId: string | null = null;
      let supplierId: string | null = null;
      let contractId: string | null = null;
      if (input.direction === 'sold') {
        await this.clients.requireUsable(tx, owner, input.clientId);
        await this.contracts.requireLinkable(tx, owner, input.contractId, input.clientId);
        clientId = input.clientId;
        contractId = input.contractId;
      } else {
        await this.suppliers.requireActive(tx, owner, input.supplierId);
        if (input.contractId) await this.contracts.requireLinkable(tx, owner, input.contractId, null);
        supplierId = input.supplierId;
        contractId = input.contractId ?? null;
      }
      const nextRenewalOn = input.nextRenewalOn ?? firstRenewal(input.startsOn, input.period);
      assertRenewalAfterStart(input.startsOn, nextRenewalOn);
      const now = this.now();
      const [row] = await tx
        .insert(subscriptions)
        .values({
          organizationId: owner.organizationId,
          direction: input.direction,
          clientId,
          supplierId,
          contractId,
          serviceName: input.serviceName,
          period: input.period,
          amount: input.amount,
          currency: input.currency,
          startsOn: input.startsOn,
          nextRenewalOn,
          autoRenew: input.autoRenew,
          renewalNoticeDays: input.renewalNoticeDays ?? null,
          status: 'active',
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!row) throw new Error('Inserimento dell\'abbonamento senza risultato');
      await this.syncDeadline(tx, owner, row, now);
      return toSubscriptionResponse(row);
    });
  }

  async update(owner: OwnerContext, id: string, patch: SubscriptionUpdate): Promise<SubscriptionResponse> {
    return this.db.transaction(async (tx) => {
      const subscription = await this.find(tx, owner, id, true);
      this.assertNotCancelled(subscription);
      const sold = subscription.direction === 'sold';
      if (patch.contractId === null && sold) {
        throw new DomainError('DATA_INVALID', 'Un abbonamento venduto ha sempre il suo contratto.', 'contractId');
      }
      if (patch.contractId) {
        await this.contracts.requireLinkable(tx, owner, patch.contractId, sold ? subscription.clientId : null);
      }
      assertRenewalAfterStart(
        patch.startsOn ?? subscription.startsOn,
        patch.nextRenewalOn ?? subscription.nextRenewalOn,
      );
      return this.write(tx, owner, subscription, patch);
    });
  }

  /**
   * Rinnovo registrato: chiude con l'evidenza la scadenza del rinnovo corrente, porta il prossimo rinnovo avanti di un
   * periodo (fine mese compreso: vedi `nextRenewal`) e apre la scadenza successiva. Solo per abbonamenti attivi.
   */
  async renew(owner: OwnerContext, id: string, input: SubscriptionRenew): Promise<SubscriptionResponse> {
    return this.db.transaction(async (tx) => {
      const subscription = await this.find(tx, owner, id, true);
      if (subscription.status !== 'active') {
        throw new DomainError('STATE_CONFLICT', `L'abbonamento è ${subscription.status}: si rinnova solo se attivo.`);
      }
      const current = subscription.nextRenewalOn;
      if (input.renewalOn && input.renewalOn !== current) {
        throw new DomainError(
          'STATE_CONFLICT',
          `Il rinnovo del ${input.renewalOn} non è quello in corso (prossimo rinnovo: ${current}): forse è già registrato.`,
          'renewalOn',
        );
      }
      const now = this.now();
      await closeDerivedDeadlines(tx, owner, origin(subscription.id), input.evidence, now, current);
      const next = nextRenewal(subscription.startsOn, current, subscription.period as SubscriptionPeriod);
      return this.write(tx, owner, subscription, { nextRenewalOn: next });
    });
  }

  async suspend(owner: OwnerContext, id: string): Promise<SubscriptionResponse> {
    return this.transition(owner, id, 'active', { status: 'suspended' });
  }

  async resume(owner: OwnerContext, id: string): Promise<SubscriptionResponse> {
    return this.transition(owner, id, 'suspended', { status: 'active' });
  }

  /** Disdetta registrata: data della disdetta (predefinita oggi a Roma); le scadenze aperte si annullano. */
  async cancel(owner: OwnerContext, id: string, input: SubscriptionCancel): Promise<SubscriptionResponse> {
    return this.db.transaction(async (tx) => {
      const subscription = await this.find(tx, owner, id, true);
      this.assertNotCancelled(subscription);
      return this.write(tx, owner, subscription, {
        status: 'cancelled',
        cancelledOn: input.cancelledOn ?? romeDate(this.clock.now()),
      });
    });
  }

  private async transition(
    owner: OwnerContext,
    id: string,
    from: SubscriptionStatus,
    changes: { status: SubscriptionStatus },
  ): Promise<SubscriptionResponse> {
    return this.db.transaction(async (tx) => {
      const subscription = await this.find(tx, owner, id, true);
      if (subscription.status !== from) {
        throw new DomainError(
          'STATE_CONFLICT',
          `L'abbonamento è ${subscription.status}: l'operazione vale solo per uno ${from === 'active' ? 'attivo' : 'sospeso'}.`,
        );
      }
      return this.write(tx, owner, subscription, changes);
    });
  }

  /** Scrive le modifiche e riallinea la scadenza del rinnovo, nella stessa transazione. */
  private async write(
    tx: Executor,
    owner: OwnerContext,
    subscription: SubscriptionRow,
    changes: Partial<Omit<SubscriptionRow, 'id' | 'organizationId' | 'createdAt' | 'updatedAt'>>,
  ): Promise<SubscriptionResponse> {
    const now = this.now();
    const [row] = await tx
      .update(subscriptions)
      .set({ ...changes, updatedAt: now })
      .where(eq(subscriptions.id, subscription.id))
      .returning();
    if (!row) throw notFound(SUBSCRIPTION_NOT_FOUND);
    await this.syncDeadline(tx, owner, row, now);
    return toSubscriptionResponse(row);
  }

  private assertNotCancelled(row: SubscriptionRow): void {
    if (row.status === 'cancelled') {
      throw new DomainError('STATE_CONFLICT', 'L\'abbonamento è disdetto: non cambia più.');
    }
  }

  private syncDeadline(executor: Executor, owner: OwnerContext, row: SubscriptionRow, now: string) {
    return syncDerivedDeadline(
      executor,
      owner,
      origin(row.id),
      subscriptionDeadline({
        ...row,
        status: row.status as SubscriptionStatus,
        direction: row.direction as SubscriptionDirection,
      }),
      now,
    );
  }
}
