import { Inject, Injectable } from '@nestjs/common';
import type { InterruptedWorkListQuery, InterruptedWorkListResponse, InterruptedWorkSummaryResponse } from '@iconweave/contracts';
import { listInterruptedWork, readInterruptedWorkSummary } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DatabaseService } from '../database/database.service.js';

/**
 * Lavoro interrotto (puntata 65): vista calcolata alla lettura dalle esecuzioni chiuse da un'interruzione negli ultimi
 * 30 giorni e dalle azioni esterne incerte. Sola lettura; l'azienda viene dalla sessione.
 */
@Injectable()
export class InterruptedWorkService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  list(owner: OwnerContext, query: InterruptedWorkListQuery): Promise<InterruptedWorkListResponse> {
    return listInterruptedWork(this.database.db, {
      organizationId: owner.organizationId,
      now: this.clock.now(),
      limit: query.limit,
      offset: query.offset,
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.state ? { state: query.state } : {}),
    });
  }

  summary(owner: OwnerContext): Promise<InterruptedWorkSummaryResponse> {
    return readInterruptedWorkSummary(this.database.db, { organizationId: owner.organizationId, now: this.clock.now() });
  }
}
