import { Inject, Injectable } from '@nestjs/common';
import { DatabaseAvailability } from '../common/database-availability.js';
import { DatabaseService } from '../database/database.service.js';

export interface HealthStatus {
  /** L'API risponde: resta `ok` anche con il database spento (il codice HTTP resta 200). */
  status: 'ok';
  service: 'api';
  time: string;
  /** Il database risponde a una lettura leggera entro il tempo massimo (`PING_TIMEOUT_MS`). */
  database: 'up' | 'down';
}

/** Ciò che serve allo stato del servizio: una lettura leggera del database e chi tiene il conto della ripresa. */
export interface HealthProbe {
  ping(): Promise<void>;
}

@Injectable()
export class HealthService {
  constructor(
    @Inject(DatabaseService) private readonly database: HealthProbe,
    @Inject(DatabaseAvailability) private readonly availability: Pick<DatabaseAvailability, 'reachable'>,
  ) {}

  /** Stato del servizio e del database. Un database che torna a rispondere fa scrivere la riga di ripresa. */
  async check(now: Date = new Date()): Promise<HealthStatus> {
    let database: HealthStatus['database'] = 'up';
    try {
      await this.database.ping();
      this.availability.reachable();
    } catch {
      database = 'down';
    }
    return { status: 'ok', service: 'api', time: now.toISOString(), database };
  }
}
