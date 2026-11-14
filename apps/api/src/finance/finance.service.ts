import { Inject, Injectable } from '@nestjs/common';
import type { FinanceDashboardQuery, FinanceDashboardResponse } from '@iconweave/contracts';
import { romeDate } from '@iconweave/core';
import { loadFinanceFacts } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DatabaseService } from '../database/database.service.js';
import { composeFinanceDashboard, financeFactsRange } from './finance-dashboard.js';

/**
 * Cruscotto dell'amministrazione: legge i fatti dell'azienda della sessione (una transazione di sola lettura) e
 * compone i nove blocchi con le regole pure di `@iconweave/core`. Nessuna scrittura, nessun modello AI.
 */
@Injectable()
export class FinanceService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async dashboard(owner: OwnerContext, query: FinanceDashboardQuery): Promise<FinanceDashboardResponse> {
    const now = this.clock.now();
    const today = romeDate(now);
    const year = query.year ?? Number(today.slice(0, 4));
    const facts = await loadFinanceFacts(this.database.db, owner.organizationId, financeFactsRange(year, today));
    return composeFinanceDashboard(facts, { year, today, generatedAt: now.toISOString() });
  }
}
