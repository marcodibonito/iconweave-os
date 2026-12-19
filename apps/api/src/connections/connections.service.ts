import { Inject, Injectable } from '@nestjs/common';
import type { ConnectionHealthResponse, ConnectionsResponse, DataReadResponse } from '@iconweave/contracts';
import { type ConnectionHealth, type ConnectionKey, DATA_READ_KEYS, dataAge, type DataReadKey } from '@iconweave/core';
import { readConnectionHealth, readLastSucceededReads } from '@iconweave/database';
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

function toReadResponse(read: DataReadKey, lastSucceededAt: Date | null, now: Date): DataReadResponse {
  const age = dataAge(lastSucceededAt, now);
  return {
    read,
    state: age.state,
    lastSucceededAt: age.state === 'never' ? null : age.lastSucceededAt.toISOString(),
    days: age.state === 'never' ? null : age.days,
  };
}

/**
 * Collegamenti da rinnovare (puntata 97): la stessa lettura degli avvisi Telegram e del riepilogo (`readConnectionHealth`),
 * azienda dalla sessione. Solo ciò che è già registrato: nessuna chiamata ai servizi, nessuna scrittura, nessun segreto
 * (l'API non conosce le credenziali del worker). Qui anche l'età dei dati letti (puntata 101): una sola risposta per tutte le
 * pagine, così la fascia «dati vecchi» e quella «da rinnovare» non si contraddicono.
 */
@Injectable()
export class ConnectionsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(owner: OwnerContext): Promise<ConnectionsResponse> {
    const now = this.clock.now();
    const connections = (await readConnectionHealth(this.database.db, owner.organizationId)).map(({ connection, health }) => toResponse(connection, health));
    const last = await readLastSucceededReads(this.database.db, owner.organizationId);
    return {
      now: now.toISOString(),
      toRenew: connections.filter((row) => row.state === 'to_renew').length,
      connections,
      reads: DATA_READ_KEYS.map((read) => toReadResponse(read, last[read], now)),
    };
  }
}
