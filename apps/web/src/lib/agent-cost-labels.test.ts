import { AGENT_COST_REASON_CODE_VALUES, AGENT_REPORT_VERDICT_FILTERS, AGENT_REPORT_VERDICT_VALUES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  AGENT_COST_NOTE,
  AGENT_COST_REASON_TEXT,
  amountText,
  baselineConfirmText,
  costsApiPath,
  costsHref,
  differenceText,
  durationMinutes,
  minutesText,
  neighbourPeriods,
  periodText,
  rateText,
  readCostPeriod,
  VERDICT_FILTER,
  VERDICT_FILTER_LABEL,
  VERDICT_LABEL,
  verdictConfirmText,
} from './agent-cost-labels';

// Parole del costo degli agenti: numeri come arrivano dall'API, motivi in parole, mai «risparmio».

const nbsp = (text: string) => text.replace(/ /g, ' ');

describe('parole degli indicatori', () => {
  it('ogni esito, filtro e motivo ha le sue parole', () => {
    for (const value of AGENT_REPORT_VERDICT_VALUES) expect(VERDICT_LABEL[value].label).not.toBe('');
    for (const value of AGENT_REPORT_VERDICT_FILTERS) expect(VERDICT_FILTER_LABEL[value]).not.toBe('');
    for (const code of AGENT_COST_REASON_CODE_VALUES) expect(AGENT_COST_REASON_TEXT[code]).not.toBe('');
    expect(VERDICT_FILTER).toMatchObject({ param: 'giudizio', apiParam: 'verdict' });
  });

  it('tassi con numeratore e denominatore, o il motivo', () => {
    expect(rateText({ value: '66.7', numerator: 2, denominator: 3, reason: null })).toBe('66,7% (2 su 3)');
    expect(rateText({ value: null, numerator: 1, denominator: 2, reason: 'INSUFFICIENT_DATA' })).toBe(
      'non calcolato: troppo pochi rapporti giudicati (1 su 2)',
    );
  });

  it('importi e minuti come arrivano; differenza in parole, mai «risparmio»', () => {
    expect(nbsp(amountText({ value: '0.0533', reason: null }))).toBe('0,0533 €');
    expect(amountText({ value: null, reason: 'HOURLY_COST_NOT_SET' })).toBe('non calcolato: costo orario non dichiarato');
    expect(nbsp(differenceText({ value: '19.8000', reason: null }))).toBe('19,80 € in meno con l’agente');
    expect(nbsp(differenceText({ value: '-2.5000', reason: null }))).toBe('2,50 € in più con l’agente');
    expect(differenceText({ value: '0.0000', reason: null })).toContain('nessuna differenza stimata');
    expect(differenceText({ value: null, reason: 'BASELINE_NOT_SET' })).toBe('non calcolata: riferimento manuale non dichiarato');
    expect(durationMinutes(45)).toBe('45 min');
    expect(durationMinutes(120)).toBe('2 h');
    expect(durationMinutes(90)).toBe('1 h 30 min');
    expect(minutesText({ value: null, reason: 'NO_ACCEPTED' })).toBe('non calcolati: nessun rapporto accettato');
    expect(AGENT_COST_NOTE).toContain('stima');
    expect(AGENT_COST_NOTE).toContain('non è misurato');
    expect(`${AGENT_COST_NOTE} ${differenceText({ value: '1.0000', reason: null })}`).not.toMatch(/risparmi/i);
  });
});

describe('periodo', () => {
  it('anno e mese dall’indirizzo, valori fuori regola ignorati', () => {
    expect(readCostPeriod({ anno: '2026', mese: '11' })).toEqual({ year: 2026, month: 11 });
    expect(readCostPeriod({ anno: '2026' })).toEqual({ year: 2026, month: null });
    expect(readCostPeriod({ anno: '1999', mese: '3' })).toEqual({ year: null, month: null });
    expect(readCostPeriod({ anno: '2026', mese: '13' })).toEqual({ year: 2026, month: null });
    expect(readCostPeriod({ mese: '5' })).toEqual({ year: null, month: null });
    expect(costsApiPath({ year: null, month: null })).toBe('/agent-reports/costs');
    expect(costsApiPath({ year: 2026, month: 3 })).toBe('/agent-reports/costs?year=2026&month=3');
    expect(costsHref(2026, null)).toBe('/rapporti/costi?anno=2026');
    expect(costsHref(2026, 1)).toBe('/rapporti/costi?anno=2026&mese=1');
    expect(periodText(2026, 11)).toBe('novembre 2026');
    expect(periodText(2026, null)).toBe('tutto il 2026');
  });

  it('periodo prima e dopo, a cavallo dell’anno e nei limiti', () => {
    expect(neighbourPeriods(2026, 1)).toEqual({ prev: { year: 2025, month: 12 }, next: { year: 2026, month: 2 } });
    expect(neighbourPeriods(2026, 12).next).toEqual({ year: 2027, month: 1 });
    expect(neighbourPeriods(2000, 1).prev).toBeNull();
    expect(neighbourPeriods(2099, null).next).toBeNull();
    expect(neighbourPeriods(2026, null)).toEqual({ prev: { year: 2025, month: null }, next: { year: 2027, month: null } });
  });
});

describe('conferme', () => {
  it('giudizio: nuovo, cambiato o confermato', () => {
    expect(verdictConfirmText(null, 'accepted').title).toBe('Giudicare il rapporto «Accettato»?');
    const current = { id: 'x', version: 1, verdict: 'rework' as const, note: null, decidedBy: 'u', decidedAt: '2026-11-18T08:00:00.000Z' };
    expect(verdictConfirmText(current, 'accepted').title).toBe('Cambiare il giudizio da «Da rifare» a «Accettato»?');
    expect(verdictConfirmText(current, 'rework').title).toContain('Confermare');
  });

  it('riferimento: dice che cosa cambia', () => {
    expect(nbsp(baselineConfirmText(null, { minutesPerResult: '45', hourlyCost: '40.00' }, 'Briefing').message)).toContain('45 min per risultato, 40,00 € l’ora');
    const current = {
      id: 'x',
      taskKey: 'ceo.briefing' as const,
      version: 1,
      minutesPerResult: 30,
      hourlyCost: '40.00',
      currency: 'EUR' as const,
      sample: 's',
      reason: 'r',
      createdBy: 'u',
      createdAt: '2026-11-02T09:00:00.000Z',
    };
    const same = baselineConfirmText(current, { minutesPerResult: '30', hourlyCost: '40' }, 'Briefing');
    expect(same.title).toContain('versione 2');
    expect(same.message).toContain('restano uguali');
    const changed = nbsp(baselineConfirmText(current, { minutesPerResult: '60', hourlyCost: '' }, 'Briefing').message);
    expect(changed).toContain('minuti da 30 min a 1 h');
    expect(changed).toContain('costo orario da 40,00 € a non dichiarato');
  });
});
