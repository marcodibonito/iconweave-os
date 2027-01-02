import { Inject, Injectable } from '@nestjs/common';
import type { WorkerStatusResponse } from '@iconweave/contracts';
import { readWorkerStatus } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DatabaseService } from '../database/database.service.js';

/**
 * Stato del worker (puntata 113): una sola lettura (`readWorkerStatus`) sulle istanze del worker, tabella di sistema senza
 * azienda, con la regola pura `workerStatus` di core e l'orologio dell'API; i lavori in attesa sono dell'azienda della
 * sessione. Nessuna scrittura, nessun identificativo dell'istanza né impronta dell'host nella risposta. Il worker fermo non
 * può mandare avvisi Telegram: lo dice l'interfaccia.
 */
@Injectable()
export class WorkerStatusService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  read(owner: OwnerContext): Promise<WorkerStatusResponse> {
    return readWorkerStatus(this.database.db, { organizationId: owner.organizationId, now: this.clock.now() });
  }
}
