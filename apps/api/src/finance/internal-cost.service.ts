import { Inject, Injectable } from '@nestjs/common';
import {
  INTERNAL_COST_INVALID,
  INTERNAL_COST_VERSION_CONFLICT,
  type InternalCostCurrency,
  type InternalCostResponse,
  type InternalCostUpdateRequest,
  type InternalCostVersionResponse,
  type InternalCostVersionsQuery,
  type ListResponse,
} from '@iconweave/contracts';
import { checkInternalCost } from '@iconweave/core';
import {
  insertInternalCostVersion,
  type InternalCostVersionRow,
  latestInternalCost,
  listInternalCostVersions,
  lockInternalCost,
  schema,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError } from '../common/domain-error.js';
import { iso } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { auditEvents } = schema;

/** Riga della versione ⇒ risposta (importi come li salva il database: due decimali). */
export function internalCostVersionResponse(row: InternalCostVersionRow): InternalCostVersionResponse {
  return {
    id: row.id,
    version: row.version,
    dailyCost: row.dailyCost,
    currency: row.currency as InternalCostCurrency,
    marginThresholdPercent: row.marginThresholdPercent,
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt),
  };
}

/**
 * Costo giornaliero interno e soglia di margine (migrazione 0031): lettura della versione in vigore, nuova versione in
 * sola aggiunta con il compare-and-set sulla versione e l'audit `internal_cost_changed` nella stessa transazione, storia
 * delle versioni. Lo decide solo il proprietario: nessun agente scrive qui, e nessun valore predefinito.
 */
@Injectable()
export class InternalCostService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  async current(owner: OwnerContext): Promise<InternalCostResponse> {
    const row = await latestInternalCost(this.db, owner.organizationId);
    return { current: row ? internalCostVersionResponse(row) : null, version: row?.version ?? 0 };
  }

  /**
   * Nuova versione: valori controllati con `checkInternalCost` (422 `INTERNAL_COST_INVALID` col campo), versione letta
   * sotto il lock consultivo dell'azienda, versione sbagliata ⇒ 409 `INTERNAL_COST_VERSION_CONFLICT` su
   * `expectedVersion`; audit con il motivo, il prima e il dopo nella stessa transazione.
   */
  async update(owner: OwnerContext, body: InternalCostUpdateRequest): Promise<InternalCostResponse> {
    const checked = checkInternalCost(body);
    if (!checked.ok) throw new DomainError(INTERNAL_COST_INVALID, checked.message, checked.field);
    const organizationId = owner.organizationId;
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      await lockInternalCost(tx, organizationId);
      const current = await latestInternalCost(tx, organizationId);
      const version = current?.version ?? 0;
      if (version !== body.expectedVersion) {
        throw new DomainError(
          INTERNAL_COST_VERSION_CONFLICT,
          `Il costo interno è alla versione ${version}, non ${body.expectedVersion}: rileggilo prima di salvare.`,
          'expectedVersion',
          undefined,
          undefined,
          { currentVersion: version },
        );
      }
      const row = await insertInternalCostVersion(tx, {
        organizationId,
        userId: owner.userId,
        version: version + 1,
        dailyCost: body.dailyCost,
        currency: body.currency,
        marginThresholdPercent: body.marginThresholdPercent,
        reason: body.reason,
        now,
      });
      await tx.insert(auditEvents).values({
        organizationId,
        kind: 'internal_cost_changed',
        actorKind: 'owner',
        actorUserId: owner.userId,
        reason: body.reason,
        details: {
          internalCostVersionId: row.id,
          version: row.version,
          before: current ? { dailyCost: current.dailyCost, currency: current.currency, marginThresholdPercent: current.marginThresholdPercent } : null,
          after: { dailyCost: row.dailyCost, currency: row.currency, marginThresholdPercent: row.marginThresholdPercent },
        },
      });
    });
    return this.current(owner);
  }

  async versions(owner: OwnerContext, query: InternalCostVersionsQuery): Promise<ListResponse<InternalCostVersionResponse>> {
    const { rows, total } = await listInternalCostVersions(this.db, { organizationId: owner.organizationId, limit: query.limit, offset: query.offset });
    return { items: rows.map(internalCostVersionResponse), total, limit: query.limit, offset: query.offset };
  }
}
