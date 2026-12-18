// Collegamenti con dati dimostrativi (anteprima dello stile, solo in sviluppo): due da rinnovare, uno tornato a funzionare,
// uno di cui non si sa ancora nulla. Nessun dato vero.
import type { ConnectionHealthResponse, ConnectionKeyValue, ConnectionsResponse } from '@iconweave/contracts';

const row = (connection: ConnectionKeyValue, fields: Partial<ConnectionHealthResponse>): ConnectionHealthResponse => ({
  connection, state: 'working', since: null, lastRefusedAt: null, attempts: 0, lastCode: null, lastWorkedAt: '2026-12-15T05:30:00.000Z', ...fields,
});

export const DEMO_CONNECTIONS: ConnectionsResponse = {
  now: '2026-12-15T09:30:00.000Z',
  toRenew: 2,
  connections: [
    row('calendar', {
      state: 'to_renew', since: '2026-11-25T06:15:00.000Z', lastRefusedAt: '2026-12-14T06:15:00.000Z', attempts: 10, lastCode: 'UNAUTHORIZED',
      lastWorkedAt: '2026-11-19T06:15:00.000Z',
    }),
    // tornata a funzionare stamattina
    row('mail', { lastWorkedAt: '2026-12-15T09:12:00.000Z' }),
    row('fatture_in_cloud', {}),
    row('mail_send', { state: 'unknown', lastWorkedAt: null }),
    row('fic_write', { state: 'to_renew', since: '2026-12-15T08:40:00.000Z', lastRefusedAt: '2026-12-15T08:40:00.000Z', attempts: 1, lastCode: 'UNAUTHORIZED', lastWorkedAt: null }),
  ],
};
