import { type ConnectionsResponse, DATA_READ_CONNECTION, type DataReadKeyValue, type DataReadResponse } from '@iconweave/contracts';
import { READ_TURN_MAX_ATTEMPTS, READ_TURN_RETRY_MINUTES } from '../../../../packages/core/src/scheduled-read-rules.js';
import { describe, expect, it } from 'vitest';
import { DATA_AGE_AREAS, type DataAgeArea, dataAgeNotice, dataAgeWatch, MISSED_READ_NOTE, reminderAgeWarning } from './data-age-labels';

// Dati letti da tempo: fascia delle pagine, riga della Home, avvertenza dei solleciti. Lo stato lo dà l'API.

const READS: readonly DataReadKeyValue[] = ['fatture_in_cloud', 'mail_leads', 'mail_f24', 'calendar'];
/** Dieci giorni per le letture indicate, le altre recenti; `broken` ha il collegamento da rinnovare. */
function data(stale: readonly DataReadKeyValue[], options: { broken?: readonly DataReadKeyValue[]; never?: readonly DataReadKeyValue[] } = {}): ConnectionsResponse {
  const broken = new Set((options.broken ?? []).map((read) => DATA_READ_CONNECTION[read]));
  return {
    now: '2026-12-19T08:00:00.000Z',
    toRenew: broken.size,
    connections: (['calendar', 'mail', 'fatture_in_cloud'] as const).map((connection) => ({
      connection, state: broken.has(connection) ? 'to_renew' : 'working', since: null, lastRefusedAt: null, attempts: 0, lastCode: null, lastWorkedAt: null,
    })),
    reads: READS.map((read): DataReadResponse => {
      if (options.never?.includes(read)) return { read, state: 'never', lastSucceededAt: null, days: null };
      return stale.includes(read)
        ? { read, state: 'stale', lastSucceededAt: '2026-12-09T16:00:00.000Z', days: 10 }
        : { read, state: 'fresh', lastSucceededAt: '2026-12-19T06:00:00.000Z', days: 0 };
    }),
  };
}

describe('fascia dei dati letti da tempo', () => {
  it('dice quando, quanti giorni fa, che cosa manca e dove andare', () => {
    expect(dataAgeNotice(data(['fatture_in_cloud']), 'invoices')).toEqual({
      lines: ['Fatture lette l’ultima volta il 9 dic 2026, 10 giorni fa'],
      missing: 'mancano i documenti, gli incassi e i pagamenti registrati dopo.',
      href: '/fatture/importazioni',
      label: 'Apri le importazioni',
    });
  });

  it('dati recenti, mai letti o non noti ⇒ niente', () => {
    for (const area of Object.keys(DATA_AGE_AREAS) as DataAgeArea[]) {
      expect(dataAgeNotice(data([]), area), area).toBeNull();
      expect(dataAgeNotice(data([], { never: READS }), area), area).toBeNull();
      expect(dataAgeNotice(null, area), area).toBeNull();
    }
  });

  it('ogni pagina guarda solo le sue letture; la posta può averne due, su una fascia sola', () => {
    expect(dataAgeNotice(data(['calendar']), 'invoices')).toBeNull();
    expect(dataAgeNotice(data(['mail_f24']), 'mail')?.lines).toEqual(['F24 cercati nella posta l’ultima volta il 9 dic 2026, 10 giorni fa']);
    expect(dataAgeNotice(data(['mail_leads', 'mail_f24']), 'mail')?.lines).toHaveLength(2);
  });

  it('dove c’è già la fascia «da rinnovare» non si ripete; altrove resta', () => {
    const broken = data(['calendar', 'fatture_in_cloud'], { broken: ['calendar', 'fatture_in_cloud'] });
    expect(dataAgeNotice(broken, 'calendar', { renewalShown: true })).toBeNull();
    expect(dataAgeNotice(data(['calendar']), 'calendar', { renewalShown: true })).not.toBeNull();
    expect(dataAgeNotice(broken, 'invoices')).not.toBeNull();
  });
});

describe('Home e solleciti', () => {
  it('una riga sola, dalla più vecchia; niente se il collegamento ha già la sua', () => {
    expect(dataAgeWatch(data([]))).toBeNull();
    expect(dataAgeWatch(data(['fatture_in_cloud', 'calendar'], { broken: ['calendar'] }))).toEqual({
      title: 'Letture ferme da tempo',
      detail: 'Ultima riuscita: fatture, 10 giorni fa',
      href: '/fatture/importazioni',
    });
    expect(dataAgeWatch(data(['calendar'], { broken: ['calendar'] }))).toBeNull();
    const mixed = data(['fatture_in_cloud', 'calendar']);
    mixed.reads = mixed.reads.map((row) => (row.read === 'calendar' ? { ...row, days: 26 } : row));
    expect(dataAgeWatch(mixed)).toMatchObject({ detail: 'Ultima riuscita: calendario, 26 giorni fa; fatture, 10 giorni fa', href: '/calendario/sincronizzazioni' });
  });

  it('conferma dei solleciti: avverte solo con fatture vecchie', () => {
    expect(reminderAgeWarning(null)).toBeNull();
    expect(reminderAgeWarning(data(['calendar']))).toBeNull();
    expect(reminderAgeWarning(data(['fatture_in_cloud']))).toBe('Fatture lette l’ultima volta il 9 dic 2026, 10 giorni fa: alcuni di questi clienti potrebbero aver già pagato.');
  });

  it('la nota delle letture dice i tentativi della regola', () => {
    expect(READ_TURN_MAX_ATTEMPTS).toBe(3);
    expect(MISSED_READ_NOTE).toContain('riprova altre due volte');
    expect(MISSED_READ_NOTE).toContain(`${READ_TURN_RETRY_MINUTES} minuti`);
    // gli orari l'API non li conosce: non si inventano
    expect(MISSED_READ_NOTE).not.toMatch(/\d{1,2}:\d{2}/);
  });
});
