import { describe, expect, it } from 'vitest';
import { CalendarConfigError, DEFAULT_CALENDAR_SCHEDULE, readCalendarConfig } from './config.js';

const FULL = {
  GCAL_CLIENT_ID: 'client.apps.googleusercontent.com',
  GCAL_CLIENT_SECRET: 'GOCSPX-segreto-FINTO',
  GCAL_REFRESH_TOKEN: '1//aggiornamento-FINTO',
  GCAL_CALENDAR_ID: 'abc123@group.calendar.google.com',
};

describe('configurazione del calendario', () => {
  it('senza variabili: non configurato, pianificazione predefinita (che il worker attiva solo con le credenziali)', () => {
    expect(readCalendarConfig({})).toEqual({ credentials: null, schedule: DEFAULT_CALENDAR_SCHEDULE });
  });

  it('con tutte le variabili: credenziali complete; ne manca una ⇒ non configurato', () => {
    expect(readCalendarConfig(FULL).credentials).toEqual({
      clientId: FULL.GCAL_CLIENT_ID,
      clientSecret: FULL.GCAL_CLIENT_SECRET,
      refreshToken: FULL.GCAL_REFRESH_TOKEN,
      calendarId: FULL.GCAL_CALENDAR_ID,
    });
    for (const name of Object.keys(FULL)) {
      expect(readCalendarConfig({ ...FULL, [name]: '  ' }).credentials, name).toBeNull();
    }
  });

  it('pianificazione: off la spegne; un\'espressione non valida è un errore che non ripete i valori', () => {
    expect(readCalendarConfig({ CALENDAR_SYNC_SCHEDULE: 'OFF' }).schedule).toBeNull();
    expect(readCalendarConfig({ CALENDAR_SYNC_SCHEDULE: '0 8 * * 1-5' }).schedule).toBe('0 8 * * 1-5');
    expect(() => readCalendarConfig({ CALENDAR_SYNC_SCHEDULE: 'ogni giorno' })).toThrow(CalendarConfigError);
    // cinque campi, ma un'ora che non esiste
    expect(() => readCalendarConfig({ CALENDAR_SYNC_SCHEDULE: '0 25 * * *' })).toThrow(CalendarConfigError);
    try {
      readCalendarConfig({ ...FULL, GCAL_CALENDAR_ID: 'con spazio/segreto-FINTO' });
      throw new Error('atteso un errore');
    } catch (error) {
      expect(error).toBeInstanceOf(CalendarConfigError);
      expect((error as Error).message).not.toContain('segreto-FINTO');
    }
  });
});
