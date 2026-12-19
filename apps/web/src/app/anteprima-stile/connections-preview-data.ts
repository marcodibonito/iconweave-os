// Collegamenti con dati dimostrativi (anteprima dello stile, solo in sviluppo): due da rinnovare, uno tornato a funzionare,
// uno di cui non si sa ancora nulla; fatture e calendario letti da tempo. Nessun dato vero.
import type { ConnectionHealthResponse, ConnectionKeyValue, ConnectionsResponse, DataReadKeyValue } from '@iconweave/contracts';

const row = (connection: ConnectionKeyValue, fields: Partial<ConnectionHealthResponse>): ConnectionHealthResponse => ({
  connection, state: 'working', since: null, lastRefusedAt: null, attempts: 0, lastCode: null, lastWorkedAt: '2026-12-15T05:30:00.000Z', ...fields,
});

const read = (key: DataReadKeyValue, lastSucceededAt: string, days: number) => ({ read: key, state: days > 2 ? ('stale' as const) : ('fresh' as const), lastSucceededAt, days });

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
  reads: [
    read('fatture_in_cloud', '2026-12-09T05:00:00.000Z', 6),
    read('mail_leads', '2026-12-15T09:12:00.000Z', 0),
    read('mail_f24', '2026-12-11T05:30:00.000Z', 4),
    read('calendar', '2026-11-19T06:15:00.000Z', 26),
  ],
};
