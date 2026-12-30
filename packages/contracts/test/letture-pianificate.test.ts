import * as core from '../../core/src/index.js';
import { describe, expect, it } from 'vitest';
import {
  sleepAwareOutcome,
  CALENDAR_FAILURE_EFFECT,
  CALENDAR_OUTCOME_CODES,
  CONNECTION_KEY_VALUES,
  CONNECTION_REFUSED_CODES,
  DATA_READ_CONNECTION,
  DATA_READ_KEY_VALUES,
  IMPORT_FAILURE_EFFECT,
  IMPORT_OUTCOME_CODES,
  MAIL_FAILURE_EFFECT,
  MAIL_OUTCOME_CODES,
  READ_RETRY_CODES,
} from '../src/index.js';

// Letture pianificate (puntata 101): ogni codice d'esito dice se si riprova, e gli elenchi coincidono con core.

describe('letture pianificate', () => {
  it('ogni codice è classificato', () => {
    expect(Object.keys(IMPORT_FAILURE_EFFECT).sort()).toEqual([...IMPORT_OUTCOME_CODES].sort());
    expect(Object.keys(MAIL_FAILURE_EFFECT).sort()).toEqual([...MAIL_OUTCOME_CODES].sort());
    expect(Object.keys(CALENDAR_FAILURE_EFFECT).sort()).toEqual([...CALENDAR_OUTCOME_CODES].sort());
  });

  it('si riprova solo ciò che passa da solo', () => {
    const passing = ['INTERNAL', 'NETWORK', 'NOT_SENT', 'SERVER_ERROR', 'TIMEOUT', 'WORKER_LOST', 'WORKER_STOPPED'];
    for (const codes of Object.values(READ_RETRY_CODES)) expect([...codes].sort()).toEqual(passing);
  });

  it('una credenziale rifiutata non si riprova mai', () => {
    for (const service of ['fatture_in_cloud', 'mail', 'calendar'] as const) {
      expect(CONNECTION_REFUSED_CODES[service].filter((code) => READ_RETRY_CODES[service].includes(code))).toEqual([]);
    }
  });

  it('le letture di cui si dice l’età sono quelle di core, ognuna col suo collegamento', () => {
    expect([...DATA_READ_KEY_VALUES]).toEqual([...core.DATA_READ_KEYS]);
    for (const read of DATA_READ_KEY_VALUES) expect(CONNECTION_KEY_VALUES).toContain(DATA_READ_CONNECTION[read]);
  });

  it('richiesta mai partita (NOT_SENT, puntata 112): si riprova come la rete, col sonno diventa SYSTEM_SLEPT', () => {
    expect(IMPORT_FAILURE_EFFECT.NOT_SENT).toBe('retry');
    expect(MAIL_FAILURE_EFFECT.NOT_SENT).toBe('retry');
    expect(CALENDAR_FAILURE_EFFECT.NOT_SENT).toBe('retry');
    expect(sleepAwareOutcome('NOT_SENT', IMPORT_FAILURE_EFFECT, true)).toBe('SYSTEM_SLEPT');
    expect(sleepAwareOutcome('NOT_SENT', IMPORT_FAILURE_EFFECT, false)).toBe('NOT_SENT');
  });
});
