import { describe, expect, it } from 'vitest';
import { DEFAULT_MAIL_SCHEDULE, firstWindowStart, MailConfigError, readMailConfig, readMailSendCredentials, romeMidnight } from './config.js';
import { MAIL_SEND_PRECONDITIONS, mailSendSetup } from './send.js';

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
    // cinque campi, ma un'ora che non esiste
    expect(() => readMailConfig({ MAIL_IMPORT_SCHEDULE: '0 25 * * *' })).toThrow(MailConfigError);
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

describe('configurazione dell’invio di email nel worker', () => {
  const SEND = { GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'segreto', GMAIL_SEND_REFRESH_TOKEN: 'invio', GMAIL_MAILBOX: 'casella@ideaware.example' };

  it('serve il token d’invio più le tre variabili condivise; il token della lettura non basta', () => {
    expect(readMailSendCredentials({})).toBeNull();
    expect(readMailSendCredentials(ALL)).toBeNull();
    for (const missing of Object.keys(SEND)) expect(readMailSendCredentials({ ...SEND, [missing]: '' }), missing).toBeNull();
    expect(readMailSendCredentials({ ...ALL, ...SEND })).toEqual({
      clientId: 'id',
      clientSecret: 'segreto',
      refreshToken: 'invio',
      mailbox: 'casella@ideaware.example',
    });
    expect(() => readMailSendCredentials({ ...SEND, GMAIL_MAILBOX: 'non-un-indirizzo' })).toThrow(MailConfigError);
  });

  it('senza credenziali nessun fornitore e nessuna condizione; con le credenziali fornitore e ricontrollo del destinatario', () => {
    const off = mailSendSetup({ sendCredentials: null, readCredentials: null });
    expect(off).toMatchObject({ provider: null, preconditions: {} });
    expect(off.status).toContain('non configurato');
    const credentials = { clientId: 'id', clientSecret: 'segreto', refreshToken: 'invio', mailbox: 'casella@ideaware.example' };
    const blind = mailSendSetup({ sendCredentials: credentials, readCredentials: null });
    expect(blind.provider?.operations).toEqual(['mail.message.send']);
    expect(blind.provider?.verifiable).toBe(false);
    expect(blind.preconditions).toBe(MAIL_SEND_PRECONDITIONS);
    expect(Object.keys(blind.preconditions)).toEqual(['mail.message.send']);
    const full = mailSendSetup({ sendCredentials: credentials, readCredentials: { ...credentials, refreshToken: 'lettura' } });
    expect(full.provider?.verifiable).toBe(true);
    expect(full.status).toContain('verificabili con la lettura');
    // altra casella: niente verifica
    expect(mailSendSetup({ sendCredentials: credentials, readCredentials: { ...credentials, mailbox: 'altra@ideaware.example' } }).provider?.verifiable).toBe(false);
    for (const setup of [blind, full]) expect(setup.status).not.toMatch(/segreto|invio,|lettura'|casella@/);
  });
});
