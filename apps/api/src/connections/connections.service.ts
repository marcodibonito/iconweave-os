import { Inject, Injectable } from '@nestjs/common';
import type { ConnectionHealthResponse, ConnectionsResponse } from '@iconweave/contracts';
import type { ConnectionHealth, ConnectionKey } from '@iconweave/core';
import { readConnectionHealth } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DatabaseService } from '../database/database.service.js';

function toResponse(connection: ConnectionKey, health: ConnectionHealth): ConnectionHealthResponse {
  const refusals = health.state === 'to_renew' ? health.refusals : null;
  return {
    connection,
    state: health.state,
    since: refusals?.since.toISOString() ?? null,
    lastRefusedAt: refusals?.lastAt.toISOString() ?? null,
    attempts: refusals?.attempts ?? 0,
    lastCode: refusals?.lastCode ?? null,
    lastWorkedAt: health.state === 'unknown' ? null : (health.lastWorkedAt?.toISOString() ?? null),
  };
}

/**
 * Collegamenti da rinnovare (puntata 97): la stessa lettura degli avvisi Telegram e del riepilogo (`readConnectionHealth`),
 * azienda dalla sessione. Solo ciò che è già registrato: nessuna chiamata ai servizi, nessuna scrittura, nessun segreto
 * (l'API non conosce le credenziali del worker).
 */
@Injectable()
export class ConnectionsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(owner: OwnerContext): Promise<ConnectionsResponse> {
    const connections = (await readConnectionHealth(this.database.db, owner.organizationId)).map(({ connection, health }) => toResponse(connection, health));
    return { now: this.clock.now().toISOString(), toRenew: connections.filter((row) => row.state === 'to_renew').length, connections };
  }
}
