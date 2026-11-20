import { Inject, Injectable } from '@nestjs/common';
import type { OpportunityMarginResponse } from '@iconweave/contracts';
import { readOpportunityMarginIn } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { notFound } from '../common/domain-error.js';
import { isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

// La scelta della stima usata vive in `@iconweave/database` (`opportunity-margin.ts`), condivisa con i dati del parere del
// CFO: si riesporta qui per chi la usava da questo modulo.
export { pickEstimate } from '@iconweave/database';

const OPPORTUNITY_NOT_FOUND = 'Trattativa non trovata.';

/**
 * Margine di una trattativa, calcolato alla lettura e mai salvato (regola 1: lo calcola il codice, `computeOfferMargin`
 * di core): costo giornaliero interno in vigore, giornate della stima del CTO usata, totale di ogni versione dell'offerta
 * e righe con il loro tipo (prodotto o lavoro; migrazione 0032). La lettura è `readOpportunityMarginIn` di
 * `@iconweave/database`, la stessa dei dati del parere del CFO (`cfo.offer_review`): gli stessi numeri per costruzione.
 * Letture in una transazione `repeatable read, read only`, così stima, costo e versioni sono dello stesso istante.
 */
@Injectable()
export class OpportunityMarginService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async margin(owner: OwnerContext, id: string): Promise<OpportunityMarginResponse> {
    if (!isUuid(id)) throw notFound(OPPORTUNITY_NOT_FOUND);
    const now = this.clock.now();
    const read = await this.database.db.transaction((tx) => readOpportunityMarginIn(tx, { organizationId: owner.organizationId, opportunityId: id, now }), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
    if (!read) throw notFound(OPPORTUNITY_NOT_FOUND);
    return read.response;
  }
}
