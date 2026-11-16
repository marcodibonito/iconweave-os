import { Inject, Injectable } from '@nestjs/common';
import type { FinanceDashboardQuery, FinanceDashboardResponse } from '@iconweave/contracts';
import { loadFinanceDashboard } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DatabaseService } from '../database/database.service.js';

/**
 * Cruscotto dell'amministrazione: legge i fatti dell'azienda della sessione (una transazione di sola lettura) e
 * compone i blocchi con le regole pure di `@iconweave/core` (`loadFinanceDashboard` di `@iconweave/database`, la stessa
 * funzione con cui il worker conta i segnali del riepilogo del mattino). Le provvigioni si leggono con la stessa
 * funzione del riepilogo per agente (`readCommissionSummary`), nella stessa transazione dei fatti: stessi numeri di
 * `GET /commissions/summary`. Nessuna scrittura, nessun modello AI.
 */
@Injectable()
export class FinanceService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  dashboard(owner: OwnerContext, query: FinanceDashboardQuery): Promise<FinanceDashboardResponse> {
    return loadFinanceDashboard(this.database.db, {
      organizationId: owner.organizationId,
      now: this.clock.now(),
      ...(query.year === undefined ? {} : { year: query.year }),
    });
  }
}
