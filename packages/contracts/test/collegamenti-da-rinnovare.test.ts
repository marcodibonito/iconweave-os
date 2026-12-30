import * as core from '../../core/src/index.js';
import { describe, expect, it } from 'vitest';
import {
  CALENDAR_OUTCOME_EFFECT,
  CONNECTION_KEY_VALUES,
  CONNECTION_REFUSED_CODES,
  CONNECTION_STATES,
  connectionsResponseSchema,
  FIC_WRITE_ERROR_EFFECT,
  IMPORT_OUTCOME_EFFECT,
  MAIL_OUTCOME_EFFECT,
  MAIL_SEND_ERROR_EFFECT,
} from '../src/index.js';

// Collegamenti da rinnovare (puntata 97): quali codici vogliono dire «credenziali rifiutate». L'esaustività la garantisce il
// compilatore (`Record<Codice, …>`); qui le scelte che non si devono cambiare per caso.

describe('collegamenti da rinnovare: contratti', () => {
  it('stessi collegamenti di core', () => {
    expect([...CONNECTION_KEY_VALUES]).toEqual([...core.CONNECTION_KEYS]);
    const states: readonly core.ConnectionHealth['state'][] = CONNECTION_STATES;
    expect(states).toHaveLength(3);
  });

  it('codici di rifiuto per collegamento', () => {
    expect(CONNECTION_REFUSED_CODES).toEqual({
      calendar: ['UNAUTHORIZED', 'FORBIDDEN', 'CALENDAR_NOT_FOUND'],
      mail: ['UNAUTHORIZED', 'FORBIDDEN', 'MAILBOX_MISMATCH'],
      fatture_in_cloud: ['UNAUTHORIZED', 'FORBIDDEN'],
      mail_send: ['UNAUTHORIZED', 'FORBIDDEN', 'MAILBOX_MISMATCH'],
      // il 403 in scrittura dipende dal tipo di documento: non basta per dire che il token va rifatto
      fic_write: ['UNAUTHORIZED'],
    });
  });

  it('richiesta mai partita (NOT_SENT, puntata 112): neutra per ogni collegamento', () => {
    for (const effect of [CALENDAR_OUTCOME_EFFECT, MAIL_OUTCOME_EFFECT, IMPORT_OUTCOME_EFFECT, MAIL_SEND_ERROR_EFFECT, FIC_WRITE_ERROR_EFFECT]) {
      expect(effect.NOT_SENT).toBe('neutral');
    }
  });

  it('risposta chiusa: nessun campo in più (identificativi, messaggi)', () => {
    const row = { connection: 'calendar', state: 'unknown', since: null, lastRefusedAt: null, attempts: 0, lastCode: null, lastWorkedAt: null };
    const read = { read: 'calendar', state: 'never', lastSucceededAt: null, days: null };
    const body = { now: '2026-12-18T10:00:00.000Z', toRenew: 0, connections: [row], reads: [read] };
    expect(connectionsResponseSchema.safeParse(body).success).toBe(true);
    expect(connectionsResponseSchema.safeParse({ ...body, connections: [{ ...row, message: 'x' }] }).success).toBe(false);
    expect(connectionsResponseSchema.safeParse({ ...body, reads: [{ ...read, runId: 'x' }] }).success).toBe(false);
  });
});
