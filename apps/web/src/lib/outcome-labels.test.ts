import { OUTCOME_REASON_CODE_VALUES, OUTCOME_TASK_KEYS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  closedWithoutDateText,
  durationText,
  elapsedText,
  expectedMarginPercentText,
  expectedMarginText,
  indicatorText,
  interventionLines,
  NOT_REVENUE_NOTE,
  OUTCOME_REASON_TEXT,
  OUTCOME_TASK_LABEL,
  OUTCOME_YEAR_VALUES,
  outcomesYearHref,
  percentText,
  readOutcomeYear,
} from './outcome-labels';

// Parole del consuntivo: solo forma, i numeri come arrivano dall'API.

describe('parole del consuntivo', () => {
  it('ogni motivo e ogni compito ha le sue parole', () => {
    for (const code of OUTCOME_REASON_CODE_VALUES) expect(OUTCOME_REASON_TEXT[code].length).toBeGreaterThan(5);
    for (const task of OUTCOME_TASK_KEYS) expect(OUTCOME_TASK_LABEL[task]).toBeTruthy();
  });

  it('tempi: giorni da un giorno in su, altrimenti ore; il motivo quando manca', () => {
    expect(elapsedText({ hours: '96.0', days: '4.0' })).toBe('4,0 giorni');
    expect(elapsedText({ hours: '12.0', days: '0.5' })).toBe('12,0 ore');
    expect(elapsedText({ hours: '1.0', days: '0.0' })).toBe('1,0 ora');
    expect(durationText({ value: null, reason: 'NOT_SENT' })).toBe('non misurabile: nessuna versione dell’offerta è stata inviata');
    expect(durationText({ value: null, reason: 'CLOSED_AT_MISSING' })).toMatch(/prima che il sistema registrasse/);
  });

  it('interventi solo quelli presenti, al singolare e al plurale', () => {
    expect(
      interventionLines({ versionsCreated: 2, approvalsApproved: 1, approvalsRejected: 0, approvalsRevoked: 0, manualReports: 3, total: 6 }),
    ).toEqual(['2 versioni dell’offerta create', '1 invio approvato', '3 rapporti chiesti a mano']);
  });

  it('margine previsto come arriva, o il motivo', () => {
    const value = {
      total: '1500.00',
      currency: 'EUR',
      basis: 'work_items' as const,
      marginMin: '-300.00',
      marginMax: '900.00',
      marginMinPercent: { value: '-20.0', reason: null },
      marginMaxPercent: { value: '60.0', reason: null },
      belowThreshold: true,
    };
    const margin = { version: { proposalId: 'p', version: 1 }, reasons: [], value };
    expect(expectedMarginText(margin).replace(/\u00a0/g, ' ')).toBe('da −300,00 € (−20,0%) a 900,00 € (60,0%)');
    expect(expectedMarginPercentText(margin)).toBe('−20,0% – 60,0%');
    expect(expectedMarginText({ version: null, reasons: ['NOT_SENT'], value: null })).toBe('non calcolato: nessuna versione dell’offerta è stata inviata');
    expect(expectedMarginText({ version: null, reasons: ['COST_NOT_SET'], value: null })).toMatch(/^non calcolato: costo giornaliero/i);
  });

  it('indicatori: valore, dati insufficienti con i casi e la soglia proposta, base zero', () => {
    expect(indicatorText({ value: '66.7', reason: null, sample: 3 }, percentText, 3)).toBe('66,7%');
    expect(indicatorText({ value: null, reason: 'INSUFFICIENT_DATA', sample: 1 }, percentText, 3)).toBe(
      'Dati insufficienti: 1 caso, ne servono almeno 3 (soglia proposta)',
    );
    expect(indicatorText({ value: null, reason: 'NON_POSITIVE_BASE', sample: 4 }, percentText, 3)).toMatch(/nessuna trattativa vinta/);
  });

  it('chiuse senza data spiegate; nessuna ⇒ niente', () => {
    expect(closedWithoutDateText({ total: 0, won: 0, lost: 0 })).toBeNull();
    expect(closedWithoutDateText({ total: 3, won: 1, lost: 2 })).toMatch(/^3 trattative sono state chiuse .*\(1 vinta e 2 perse\).*nessun anno/);
  });

  it('anno dall’indirizzo solo tra 2000 e 2099', () => {
    expect(readOutcomeYear({ anno: '2026' })).toBe(2026);
    for (const anno of ['1999', '2100', '26', 'x', undefined]) expect(readOutcomeYear({ anno })).toBeNull();
    expect(OUTCOME_YEAR_VALUES).toHaveLength(100);
    expect(outcomesYearHref(2025)).toBe('/crm/consuntivi?anno=2025');
  });

  it('un’offerta inviata non è un ricavo', () => expect(NOT_REVENUE_NOTE).toMatch(/non è un ricavo/));
});
