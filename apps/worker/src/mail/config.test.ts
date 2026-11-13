import { describe, expect, it } from 'vitest';
import { DEFAULT_MAIL_SCHEDULE, firstWindowStart, MailConfigError, readMailConfig, romeMidnight } from './config.js';

// Configurazione della posta dal file .env del worker (nessun valore reale: solo nomi e valori di prova).

const ALL = {
  GMAIL_CLIENT_ID: 'id',
  GMAIL_CLIENT_SECRET: 'segreto',
  GMAIL_REFRESH_TOKEN: 'aggiornamento',
  GMAIL_MAILBOX: 'casella@ideaware.example',
};

describe('configurazione della posta nel worker', () => {
  it('senza variabili: non configurata, finestra predefinita, pianificazione accesa', () => {
    expect(readMailConfig({})).toEqual({ credentials: null, importFrom: null, schedule: DEFAULT_MAIL_SCHEDULE });
  });

  it('servono tutte e quattro le credenziali', () => {
    for (const missing of Object.keys(ALL)) {
      expect(readMailConfig({ ...ALL, [missing]: ' ' }).credentials, missing).toBeNull();
    }
    expect(readMailConfig(ALL).credentials).toEqual({
      clientId: 'id',
      clientSecret: 'segreto',
      refreshToken: 'aggiornamento',
      mailbox: 'casella@ideaware.example',
    });
  });

  it('valori non validi rifiutati senza ripeterli', () => {
    expect(() => readMailConfig({ MAIL_IMPORT_FROM: '13/11/2026' })).toThrow(MailConfigError);
    expect(() => readMailConfig({ MAIL_IMPORT_SCHEDULE: 'ogni giorno' })).toThrow(MailConfigError);
    try {
      readMailConfig({ GMAIL_MAILBOX: 'non-un-indirizzo-SEGRETO' });
      throw new Error('doveva fallire');
    } catch (error) {
      expect(error).toBeInstanceOf(MailConfigError);
      expect((error as Error).message).not.toContain('SEGRETO');
    }
    expect(readMailConfig({ MAIL_IMPORT_SCHEDULE: 'off' }).schedule).toBeNull();
  });

  it('inizio della finestra: mezzanotte a Roma, oppure 30 giorni prima', () => {
    expect(romeMidnight('2026-11-13').toISOString()).toBe('2026-11-12T23:00:00.000Z');
    expect(romeMidnight('2026-07-01').toISOString()).toBe('2026-06-30T22:00:00.000Z');
    const now = new Date('2026-11-13T08:00:00Z');
    expect(firstWindowStart({ importFrom: '2026-11-01' }, now).toISOString()).toBe('2026-10-31T23:00:00.000Z');
    expect(firstWindowStart({ importFrom: null }, now).toISOString()).toBe('2026-10-14T08:00:00.000Z');
  });
});
