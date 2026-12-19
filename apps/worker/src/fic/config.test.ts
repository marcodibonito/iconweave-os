import { describe, expect, it } from 'vitest';
import { DEFAULT_FIC_SCHEDULE, FicConfigError, readFicConfig, romeDate, windowStart } from './config.js';

// Configurazione dell'importazione dal file .env del worker (nessun valore reale: solo nomi e valori di prova).

describe('configurazione di Fatture in Cloud nel worker', () => {
  it('senza variabili: non configurato, finestra predefinita, pianificazione accesa', () => {
    expect(readFicConfig({})).toEqual({ credentials: null, importFrom: null, schedule: DEFAULT_FIC_SCHEDULE });
  });

  it('servono entrambe le credenziali; spazi ignorati', () => {
    expect(readFicConfig({ FIC_ACCESS_TOKEN: 'x' }).credentials).toBeNull();
    expect(readFicConfig({ FIC_COMPANY_ID: '1' }).credentials).toBeNull();
    expect(readFicConfig({ FIC_ACCESS_TOKEN: ' x ', FIC_COMPANY_ID: ' 1 ' }).credentials).toEqual({ accessToken: 'x', companyId: '1' });
  });

  it('pianificazione spegnibile; espressione non valida rifiutata', () => {
    expect(readFicConfig({ FIC_IMPORT_SCHEDULE: 'off' }).schedule).toBeNull();
    expect(readFicConfig({ FIC_IMPORT_SCHEDULE: 'OFF' }).schedule).toBeNull();
    expect(readFicConfig({ FIC_IMPORT_SCHEDULE: '30 7 * * 1-5' }).schedule).toBe('30 7 * * 1-5');
    expect(() => readFicConfig({ FIC_IMPORT_SCHEDULE: 'ogni giorno' })).toThrow(FicConfigError);
    // cinque campi, ma un'ora che non esiste
    expect(() => readFicConfig({ FIC_IMPORT_SCHEDULE: '0 25 * * *' })).toThrow(FicConfigError);
  });

  it('inizio della finestra: data valida o 1° gennaio dell’anno precedente (ora italiana)', () => {
    expect(readFicConfig({ FIC_IMPORT_FROM: '2024-06-01' }).importFrom).toBe('2024-06-01');
    expect(() => readFicConfig({ FIC_IMPORT_FROM: '2024-02-30' })).toThrow(FicConfigError);
    expect(windowStart({ importFrom: null }, new Date('2026-11-13T08:00:00Z'))).toBe('2025-01-01');
    // 31 dicembre alle 23:30 UTC è già il 1° gennaio a Roma
    expect(windowStart({ importFrom: null }, new Date('2026-12-31T23:30:00Z'))).toBe('2026-01-01');
    expect(romeDate(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
  });
});
