import { Inject, Injectable } from '@nestjs/common';
import type { FinanceDashboardQuery, FinanceDashboardResponse } from '@iconweave/contracts';
import { romeDate } from '@iconweave/core';
import { FINANCE_READ_TRANSACTION, readFinanceFacts } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { readCommissionSummary } from '../commissions/commission-records.js';
import { DatabaseService } from '../database/database.service.js';
import { composeFinanceDashboard, financeFactsRange } from './finance-dashboard.js';

/**
 * Cruscotto dell'amministrazione: legge i fatti dell'azienda della sessione (una transazione di sola lettura) e
 * compone i blocchi con le regole pure di `@iconweave/core`. Le provvigioni si leggono con la stessa funzione del
 * riepilogo per agente (`readCommissionSummary`), nella stessa transazione dei fatti: stessi numeri di
 * `GET /commissions/summary`. Nessuna scrittura, nessun modello AI.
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
    const range = financeFactsRange(year, today);
    const { facts, commissions } = await this.database.db.transaction(
      async (tx) => ({
        facts: await readFinanceFacts(tx, owner.organizationId, range),
        commissions: await readCommissionSummary(tx, owner.organizationId),
      }),
      FINANCE_READ_TRANSACTION,
    );
    return composeFinanceDashboard(facts, { year, today, generatedAt: now.toISOString() }, commissions);
  }
}
