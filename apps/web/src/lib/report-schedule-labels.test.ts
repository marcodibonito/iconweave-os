import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import {
  dayText,
  estimateText,
  lastTurnText,
  nextRunText,
  originDetail,
  originLabel,
  readScheduleOutcome,
  readSchedulePreview,
  reportScheduleSpec,
  scheduleConfirmMessage,
  scheduleModelText,
  weekdaysText,
} from './report-schedule-labels';

// Pianificazione dei rapporti in parole: nessun calcolo, solo i numeri dell'API tradotti.

const form = (entries: [string, string][]): FormData => {
  const data = new FormData();
  for (const [key, value] of entries) data.append(key, value);
  return data;
};

describe('giorni e ore', () => {
  it('giorni in parole', () => {
    expect(weekdaysText([1, 2, 3, 4, 5])).toBe('dal lunedì al venerdì');
    expect(weekdaysText([1, 2, 3, 4, 5, 6, 7])).toBe('tutti i giorni');
    expect(weekdaysText([6, 7])).toBe('sabato e domenica');
    expect(weekdaysText([5, 1, 3])).toBe('lunedì, mercoledì e venerdì');
    expect(weekdaysText([2])).toBe('martedì');
    expect(weekdaysText([])).toBe('nessun giorno');
  });

  it('prossima esecuzione nell’ora di Roma, anche con l’ora legale', () => {
    expect(nextRunText({ date: '2026-11-16', at: '2026-11-16T06:30:00.000Z' }, true)).toBe('lunedì 16 novembre alle 07:30 (ora di Roma)');
    expect(nextRunText({ date: '2026-07-06', at: '2026-07-06T05:30:00.000Z' }, true)).toBe('lunedì 6 luglio alle 07:30 (ora di Roma)');
    expect(nextRunText(null, false)).toBe('Nessuna: la pianificazione è spenta.');
    expect(nextRunText(null, true)).toBe('Nessuna nei prossimi giorni.');
    expect(dayText('2026-11-18')).toBe('mercoledì 18 novembre');
    expect(dayText('non-una-data')).toBe('non-una-data');
  });
});

describe('stima e modello', () => {
  it('importi come li dà l’API, mai ricalcolati', () => {
    expect(estimateText({ remainingRuns: 8, maxCostEur: '0.2500', estimateEur: '2.0000', month: '2026-11' })).toBe(
      'Fino a 2,00 € per 8 esecuzioni rimaste in novembre 2026 (al massimo 0,25 € ciascuna).',
    );
    expect(estimateText({ remainingRuns: 1, maxCostEur: '0.1234', estimateEur: '0.1234', month: '2026-12' })).toContain('1 esecuzione rimaste in dicembre 2026');
    expect(estimateText({ remainingRuns: 3, maxCostEur: null, estimateEur: null, month: '2026-11' })).toContain('costo non calcolabile');
    expect(estimateText({ remainingRuns: 0, maxCostEur: '0.2500', estimateEur: '0.0000', month: '2026-11' })).toBe(
      'Nessuna esecuzione rimasta in novembre 2026.',
    );
    expect(scheduleModelText(null)).toBe('Nessun modello assegnato');
    expect(scheduleModelText({ role: 'primary', label: 'Fable UE', modelId: 'eu.x', region: 'eu' })).toMatch(/^«Fable UE» \(eu\.x\), dati trattati /);
  });

  it('la conferma ripete ora, giorni, prossima esecuzione, modello, regione e stima', () => {
    const text = scheduleConfirmMessage({
      taskTitle: 'Briefing del mattino del CEO',
      time: '07:30',
      weekdays: [1, 2, 3, 4, 5],
      nextRun: { date: '2026-11-19', at: '2026-11-19T06:30:00.000Z' },
      model: { role: 'primary', label: 'Fable UE', modelId: 'eu.x', region: 'eu' },
      estimate: { remainingRuns: 8, maxCostEur: '0.2500', estimateEur: '2.0000', month: '2026-11' },
      windowMinutes: 120,
    });
    for (const part of ['alle 07:30 (ora di Roma), dal lunedì al venerdì', 'giovedì 19 novembre alle 07:30', '«Fable UE» (eu.x)', 'Fino a 2,00 €', 'per 2 ore', 'Nessun recupero']) {
      expect(text).toContain(part);
    }
  });
});

describe('ultimo turno e origine', () => {
  it('creato con il rimando, saltato con il motivo', () => {
    expect(lastTurnText(null)).toEqual({ text: 'Nessun turno ancora.', reportId: null });
    const base = { scheduledFor: '2026-11-18', firstAt: '2026-11-18T06:30:00.000Z', updatedAt: '2026-11-18T06:40:00.000Z' };
    expect(
      lastTurnText({ ...base, status: 'created', skipCode: null, report: { id: 'r1', status: 'queued', outcomeCode: null, reportStatus: null } }),
    ).toEqual({ text: 'Turno di mercoledì 18 novembre: rapporto creato.', reportId: 'r1' });
    expect(lastTurnText({ ...base, status: 'skipped', skipCode: 'EMERGENCY_STOP', report: null }).text).toContain('l’arresto di emergenza era attivo');
  });

  it('origine in parole', () => {
    expect(originLabel('scheduled').label).toBe('Pianificato');
    expect(originLabel('manual').label).toBe('Chiesto a mano');
    expect(originDetail({ origin: 'scheduled', scheduledFor: '2026-11-18' })).toBe('Pianificato: turno di mercoledì 18 novembre');
    expect(originDetail({ origin: 'manual', scheduledFor: null })).toBe('Chiesto a mano');
  });
});

describe('modulo e indirizzo', () => {
  it('dal modulo al corpo di PUT, con lo schema dei contratti', () => {
    const ok = prepare(
      reportScheduleSpec,
      form([
        ['expectedVersion', '2'],
        ['enabled', 'true'],
        ['time', '07:30'],
        ['weekdays', '5'],
        ['weekdays', '1'],
        ['reason', ''],
      ]),
    );
    expect(ok).toEqual({ ok: true, input: { expectedVersion: 2, enabled: true, time: '07:30', weekdays: [5, 1], reason: '' } });
    expect(prepare(reportScheduleSpec, form([['expectedVersion', '2'], ['enabled', 'true'], ['time', '07:30']])).ok).toBe(false);
    expect(prepare(reportScheduleSpec, form([['expectedVersion', 'x'], ['enabled', 'false'], ['time', '07:30']])).ok).toBe(false);
    expect(prepare(reportScheduleSpec, form([['expectedVersion', '1'], ['enabled', 'false'], ['time', '07:30']])).ok).toBe(true);
  });

  it('anteprima dall’indirizzo: solo compiti noti e valori validi', () => {
    expect(readSchedulePreview({})).toEqual({ kind: 'none' });
    expect(readSchedulePreview({ pianifica: 'cfo.commentary', ora: '07:30', giorno: '1' })).toEqual({ kind: 'none' });
    expect(readSchedulePreview({ pianifica: 'ceo.briefing', ora: '07:30', giorno: ['5', '1'] })).toEqual({
      kind: 'ok',
      taskKey: 'ceo.briefing',
      time: '07:30',
      weekdays: [1, 5],
    });
    expect(readSchedulePreview({ pianifica: 'ceo.briefing', ora: '07:30' })).toMatchObject({ kind: 'invalid', message: expect.stringContaining('almeno un giorno') });
    expect(readSchedulePreview({ pianifica: 'ceo.briefing', ora: '7', giorno: '1' })).toMatchObject({ kind: 'invalid' });
    expect(readSchedulePreview({ pianifica: 'ceo.briefing', ora: '07:30', giorno: '1&x=2' })).toMatchObject({ kind: 'invalid' });
  });

  it('esiti: solo i valori noti', () => {
    expect(readScheduleOutcome('pianificazione-accesa')).toBe('pianificazione-accesa');
    expect(readScheduleOutcome(['pianificazione-in-conflitto'])).toBe('pianificazione-in-conflitto');
    expect(readScheduleOutcome('altro')).toBeNull();
    expect(readScheduleOutcome(undefined)).toBeNull();
  });
});
