import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import {
  type OpportunityOutcomeResponse,
  type OpportunityOutcomeSummaryQuery,
  opportunityOutcomeSummaryQuerySchema,
  type OpportunityOutcomeSummaryResponse,
} from '@iconweave/contracts';
import { OUTCOME_READ_TRANSACTION, readOpportunityOutcomeIn, readOpportunityOutcomeSummaryIn } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { notFound } from '../common/domain-error.js';
import { isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const OPPORTUNITY_NOT_FOUND = 'Trattativa non trovata.';

/**
 * Consuntivo di una trattativa e indicatori dell'anno (UC 01), calcolati alla lettura e mai salvati (regola 1: li calcola
 * il codice, `outcome-rules.ts` di core; la lettura è `readOpportunityOutcomeIn` di `@iconweave/database`, che riusa il
 * margine di `readOpportunityMarginIn`). Sola lettura, in una transazione `repeatable read, read only`.
 */
@Injectable()
export class OpportunityOutcomeService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async outcome(owner: OwnerContext, id: string): Promise<OpportunityOutcomeResponse> {
    if (!isUuid(id)) throw notFound(OPPORTUNITY_NOT_FOUND);
    const now = this.clock.now();
    const read = await this.database.db.transaction(
      (tx) => readOpportunityOutcomeIn(tx, { organizationId: owner.organizationId, opportunityId: id, now }),
      OUTCOME_READ_TRANSACTION,
    );
    if (!read) throw notFound(OPPORTUNITY_NOT_FOUND);
    return read;
  }

  summary(owner: OwnerContext, query: OpportunityOutcomeSummaryQuery): Promise<OpportunityOutcomeSummaryResponse> {
    const now = this.clock.now();
    return this.database.db.transaction(
      (tx) =>
        readOpportunityOutcomeSummaryIn(tx, {
          organizationId: owner.organizationId,
          year: query.year,
          limit: query.limit,
          offset: query.offset,
          now,
        }),
      OUTCOME_READ_TRANSACTION,
    );
  }
}

/** Richiesta controllata qui per rispondere 400 con il campo che non va (`field`), come il cruscotto. */
export function parseOutcomeSummaryQuery(query: unknown): OpportunityOutcomeSummaryQuery {
  const parsed = opportunityOutcomeSummaryQuerySchema.safeParse(query);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = typeof issue?.path[0] === 'string' ? issue.path[0] : undefined;
  throw new BadRequestException({
    statusCode: 400,
    code: 'REQUEST_INVALID',
    message: issue?.message ?? 'Richiesta non valida.',
    ...(field ? { field } : {}),
    issues: parsed.error.issues.map((item) => item.message),
  });
}
