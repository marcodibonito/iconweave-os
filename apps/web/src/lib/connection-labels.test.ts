import { CONNECTION_KEY_VALUES, CONNECTION_REFUSED_CODES, type ConnectionsResponse } from '@iconweave/contracts';
import { NOTIFICATION_LINK_PATH } from '../../../../packages/core/src/notification-rules.js';
import { describe, expect, it } from 'vitest';
import { DEMO_CONNECTIONS } from '../app/anteprima-stile/connections-preview-data';
import { CONNECTIONS_HREF, connectionCause, connectionSinceText, connectionSteps, connectionWatch } from './connection-labels';

// Collegamenti da rinnovare in parole (puntata 97): passi per ogni collegamento e codice, cause dette come possibili, riga
// della Home solo se serve.

const COMMAND = { calendar: 'pnpm calendar:setup', mail: 'pnpm mail:setup', mail_send: 'pnpm mail:send-setup', fatture_in_cloud: 'FIC_ACCESS_TOKEN', fic_write: 'FIC_WRITE_ACCESS_TOKEN' } as const;
const [calendar] = DEMO_CONNECTIONS.connections;

describe('parole dei collegamenti', () => {
  it('ogni collegamento e ogni codice di rifiuto ha causa e passi: comando, riavvio, prova', () => {
    for (const connection of CONNECTION_KEY_VALUES) {
      for (const code of CONNECTION_REFUSED_CODES[connection]) {
        expect(connectionCause(connection, code), `${connection} ${code}`).not.toBe(connectionCause(connection, null));
        const steps = connectionSteps(connection, code);
        expect(steps.some((step) => step.command === COMMAND[connection]), `${connection} ${code}`).toBe(true);
        expect(steps.at(-2)?.before).toBe('Riavvia il worker.');
        const last = steps.at(-1)?.before ?? '';
        if (connection === 'mail_send' || connection === 'fic_write') expect(last).toContain('Il ritorno si vede solo');
        else expect(last).toMatch(/^Premi «/);
      }
    }
  });

  it('cause di Google: possibili, la password solo per Gmail, nessuna promessa sulla pubblicazione', () => {
    expect(connectionCause('calendar', 'UNAUTHORIZED')).toContain('Cause possibili');
    expect(connectionCause('calendar', 'UNAUTHORIZED')).toContain('7 giorni');
    expect(connectionCause('calendar', 'UNAUTHORIZED')).not.toContain('password');
    for (const connection of ['mail', 'mail_send'] as const) expect(connectionCause(connection, 'UNAUTHORIZED')).toContain('password cambiata');
    const steps = connectionSteps('calendar', 'UNAUTHORIZED').map((step) => step.before).join(' ');
    expect(steps).toContain('controlla il tipo di utenti e lo stato di pubblicazione');
    expect(steps).not.toMatch(/risolv|passa a|pubblica l/i);
  });

  it('calendario cancellato: prima si svuota GCAL_CALENDAR_ID', () => {
    expect(connectionSteps('calendar', 'CALENDAR_NOT_FOUND').map((step) => step.command)).toEqual(['GCAL_CALENDAR_ID', 'pnpm calendar:setup', undefined, undefined]);
  });

  it('da quando, quanti tentativi, ultima volta che ha funzionato', () => {
    if (!calendar) throw new Error('demo');
    const text = connectionSinceText(calendar);
    expect(text).toContain('per 10 tentativi di fila');
    expect(text).toContain('Ha funzionato l’ultima volta il');
    expect(connectionSinceText({ ...calendar, attempts: 1, lastWorkedAt: null })).toMatch(/al primo tentativo\. Nessun uso riuscito registrato prima\.$/);
  });

  it('riga della Home: assente senza nulla da rinnovare, il nome se è uno, il numero se sono di più', () => {
    const only = (...keys: string[]): ConnectionsResponse => ({ ...DEMO_CONNECTIONS, connections: DEMO_CONNECTIONS.connections.filter((row) => keys.includes(row.connection)) });
    expect(connectionWatch(only('mail', 'mail_send'))).toBeNull();
    expect(connectionWatch(only('calendar'))?.detail).toBe('Calendario delle scadenze: credenziali rifiutate, resta fermo');
    const both = connectionWatch(DEMO_CONNECTIONS);
    expect(both?.detail).toBe('2 collegamenti fermi: Calendario delle scadenze, Scrittura su Fatture in Cloud');
    expect(both?.meta).toBe(connectionWatch(only('calendar'))?.meta);
  });

  it('gli avvisi portano alla scheda che esiste', () => {
    expect(NOTIFICATION_LINK_PATH.connection_refused).toBe(CONNECTIONS_HREF);
    expect(NOTIFICATION_LINK_PATH.connection_restored).toBe(CONNECTIONS_HREF);
  });
});
