import { Injectable } from '@nestjs/common';

export interface HealthStatus {
  status: 'ok';
  service: 'api';
  time: string;
}

@Injectable()
export class HealthService {
  /** Stato del servizio. Per ora non dipende da nulla: il database arriverà dopo. */
  check(now: Date = new Date()): HealthStatus {
    return { status: 'ok', service: 'api', time: now.toISOString() };
  }
}
