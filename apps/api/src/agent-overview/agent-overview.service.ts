import { Inject, Injectable } from '@nestjs/common';
import type { AgentOverviewResponse } from '@iconweave/contracts';
import { loadAgentOverview } from '@iconweave/database';
import { validatePolicyDocument } from '@iconweave/governor';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DatabaseService } from '../database/database.service.js';

/**
 * Organigramma degli agenti (puntata 89): una sola lettura `repeatable read, read only` (`loadAgentOverview`), azienda
 * dalla sessione. Le deleghe passano dalla stessa validazione del Governor di `GET /delegations`, così i due numeri
 * coincidono. Non scrive nulla, nessun audit, nessun modello.
 */
@Injectable()
export class AgentOverviewService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  overview(owner: OwnerContext): Promise<AgentOverviewResponse> {
    return loadAgentOverview(this.database.db, {
      organizationId: owner.organizationId,
      now: this.clock.now(),
      delegationsOfDocument: (document) => {
        const validation = validatePolicyDocument(document);
        return validation.ok ? (validation.document.delegations ?? []) : [];
      },
    });
  }
}
