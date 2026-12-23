import * as core from '../../core/src/index.js';
import { describe, expect, it } from 'vitest';
import {
  BACKUP_RUN_ERROR_VALUES,
  CALENDAR_FAILURE_EFFECT,
  CALENDAR_OUTCOME_CODES,
  CALENDAR_OUTCOME_EFFECT,
  CONNECTION_REFUSED_CODES,
  IMPORT_FAILURE_EFFECT,
  IMPORT_OUTCOME_CODES,
  IMPORT_OUTCOME_EFFECT,
  MAIL_FAILURE_EFFECT,
  MAIL_OUTCOME_CODES,
  MAIL_OUTCOME_EFFECT,
  READ_IGNORED_CODES,
  READ_RETRY_CODES,
  sleepAwareOutcome,
} from '../src/index.js';

// Esecuzioni interrotte dal sonno del computer (puntata 107): un codice nuovo, classificato in ogni elenco.

describe('sonno del computer', () => {
  it('il codice c’è nelle tre letture e nei backup, uguale in core', () => {
    for (const codes of [IMPORT_OUTCOME_CODES, MAIL_OUTCOME_CODES, CALENDAR_OUTCOME_CODES, BACKUP_RUN_ERROR_VALUES]) {
      expect(codes as readonly string[]).toContain('SYSTEM_SLEPT');
    }
    expect([...BACKUP_RUN_ERROR_VALUES]).toEqual([...core.BACKUP_ERROR_CODES]);
  });

  it('non conta tra i tentativi: è l’unico codice ignorato e non è un errore da riprovare', () => {
    for (const service of ['fatture_in_cloud', 'mail', 'calendar'] as const) {
      expect([...READ_IGNORED_CODES[service]]).toEqual(['SYSTEM_SLEPT']);
      expect(READ_RETRY_CODES[service]).not.toContain('SYSTEM_SLEPT');
    }
  });

  it('non vale come rifiuto del collegamento', () => {
    expect(IMPORT_OUTCOME_EFFECT.SYSTEM_SLEPT).toBe('neutral');
    expect(MAIL_OUTCOME_EFFECT.SYSTEM_SLEPT).toBe('neutral');
    expect(CALENDAR_OUTCOME_EFFECT.SYSTEM_SLEPT).toBe('neutral');
    for (const codes of Object.values(CONNECTION_REFUSED_CODES)) expect(codes).not.toContain('SYSTEM_SLEPT');
  });

  it('un errore passeggero durante un sonno diventa SYSTEM_SLEPT; un errore certo resta quello che è', () => {
    expect(sleepAwareOutcome('TIMEOUT', IMPORT_FAILURE_EFFECT, true)).toBe('SYSTEM_SLEPT');
    expect(sleepAwareOutcome('NETWORK', MAIL_FAILURE_EFFECT, true)).toBe('SYSTEM_SLEPT');
    expect(sleepAwareOutcome('SERVER_ERROR', CALENDAR_FAILURE_EFFECT, true)).toBe('SYSTEM_SLEPT');
    expect(sleepAwareOutcome('INTERNAL', IMPORT_FAILURE_EFFECT, true)).toBe('SYSTEM_SLEPT');
    // senza sonno nulla cambia
    expect(sleepAwareOutcome('TIMEOUT', IMPORT_FAILURE_EFFECT, false)).toBe('TIMEOUT');
    // errori certi, anche durante un sonno
    for (const code of ['UNAUTHORIZED', 'FORBIDDEN', 'DENIED', 'NOT_CONFIGURED', 'RATE_LIMITED', 'RESPONSE_INVALID'] as const) {
      expect(sleepAwareOutcome(code, IMPORT_FAILURE_EFFECT, true)).toBe(code);
    }
    expect(sleepAwareOutcome('MAILBOX_MISMATCH', MAIL_FAILURE_EFFECT, true)).toBe('MAILBOX_MISMATCH');
    // un esito incerto di una scrittura del calendario si chiarisce con la prova, mai cambiandogli nome
    expect(sleepAwareOutcome('UNCERTAIN', CALENDAR_FAILURE_EFFECT, true)).toBe('UNCERTAIN');
  });

  it('backup: solo un comando o un collegamento interrotto diventa SYSTEM_SLEPT', () => {
    expect(core.backupFailureCode('DUMP_FAILED', true)).toBe('SYSTEM_SLEPT');
    expect(core.backupFailureCode('RESTORE_FAILED', true)).toBe('SYSTEM_SLEPT');
    expect(core.backupFailureCode('DUMP_FAILED', false)).toBe('DUMP_FAILED');
    for (const code of ['KEY_MISSING', 'DIR_MISSING', 'COMMAND_MISSING', 'ENCRYPTION_FAILED', 'FILE_TAMPERED', 'KEY_MISMATCH', 'CHECK_FAILED'] as const) {
      expect(core.backupFailureCode(code, true)).toBe(code);
    }
  });
});
