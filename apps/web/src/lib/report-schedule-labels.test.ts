import { existsSync } from 'node:fs';
import { AGENT_REPORT_SKIP_CODES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
// Solo nella prova: chi toglie ogni motivo, dal registro vero delle regole.
import { REPORT_SKIP_RESOLVER } from '../../../../packages/core/src/report-schedule-rules.js';
import { prepare } from './crm-forms';
import {
  dayText,
  ESTIMATE_NOTE,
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
  SKIP_TEXT,
  skippedTurnToday,
  warningsTitle,
  weekdaysText,
  WINDOW_NOTE,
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
    expect(lastTurnText(null)).toEqual({ text: 'Nessun turno ancora.', reportId: null, skip: null });
    const base = { scheduledFor: '2026-11-18', firstAt: '2026-11-18T06:30:00.000Z', updatedAt: '2026-11-18T06:40:00.000Z' };
    expect(
      lastTurnText({ ...base, status: 'created', skipCode: null, report: { id: 'r1', status: 'queued', outcomeCode: null, reportStatus: null } }),
    ).toEqual({ text: 'Turno di mercoledì 18 novembre: rapporto creato.', reportId: 'r1', skip: null });
    expect(lastTurnText({ ...base, status: 'skipped', skipCode: 'EMERGENCY_STOP', report: null }).text).toContain('l’arresto di emergenza era attivo');
  });

  it('ogni motivo dice che cosa è successo e che cosa fare; chi si scioglie da solo lo dice; alzare la spesa non è mai l’unica strada', () => {
    for (const code of AGENT_REPORT_SKIP_CODES) {
      expect(SKIP_TEXT[code].reason, code).toBeTruthy();
      expect(SKIP_TEXT[code].text, code).toMatch(/\.$/);
      for (const { href } of SKIP_TEXT[code].links) expect(existsSync(new URL(`../app${href.split('#')[0]}/page.tsx`, import.meta.url)), href).toBe(true);
    }
    for (const code of AGENT_REPORT_SKIP_CODES) expect(/da sol[oi]/.test(SKIP_TEXT[code].text), code).toBe(REPORT_SKIP_RESOLVER[code] === 'other');
    expect(SKIP_TEXT.CALL_BUDGET_EXCEEDED.text).toMatch(/modello meno caro, principale o di riserva/);
    expect(SKIP_TEXT.AGENT_BUDGET_TOO_LOW.links.map((link) => link.href)).toEqual(['/impostazioni/modelli', '/impostazioni/modelli/spesa#tetto-agenti']);
    expect(SKIP_TEXT.COST_NOT_COMPUTABLE.links.map((link) => link.href)).toEqual(['/impostazioni/modelli/catalogo', '/impostazioni/modelli']);
  });

  it('le note dicono la regola vera: costo massimo, principale o riserva, turno saltato e non rapporto negato', () => {
    expect(ESTIMATE_NOTE).not.toContain('negato');
    expect(ESTIMATE_NOTE).toMatch(/costo massimo, lo stesso della richiesta a mano.*principale o con la riserva.*il turno salta/);
    expect(WINDOW_NOTE(120)).toMatch(/per 2 ore.*non sta nei tetti.*Nessun recupero/);
    expect(warningsTitle(['BUDGET_CALL_EXCEEDED'])).toContain('salterebbe');
    expect(warningsTitle(['EMERGENCY_STOP'])).toContain('salterebbe');
    expect(warningsTitle(['MODEL_DATA_CLASS_DENIED'])).toContain('non riuscito');
  });

  it('turno di oggi saltato, nel giorno di Roma', () => {
    const schedule = { taskKey: 'ceo.briefing' as const, lastTurn: { scheduledFor: '2026-11-18', status: 'skipped' as const, skipCode: 'BUDGET_NOT_SET' as const, report: null, firstAt: '', updatedAt: '' } };
    const now = new Date('2026-11-18T09:00:00.000Z');
    expect(skippedTurnToday([schedule], 'ceo.briefing', now)).toEqual({ taskKey: 'ceo.briefing', skip: SKIP_TEXT.BUDGET_NOT_SET });
    // Le 23:30 UTC del 18 sono già il 19 a Roma; le 23:30 UTC del 17 sono il 18.
    expect(skippedTurnToday([schedule], 'ceo.briefing', new Date('2026-11-18T23:30:00.000Z'))).toBeNull();
    expect(skippedTurnToday([schedule], 'ceo.briefing', new Date('2026-11-17T23:30:00.000Z'))).not.toBeNull();
    expect(skippedTurnToday([schedule], 'ceo.evening_report', now)).toBeNull();
    expect(skippedTurnToday([{ ...schedule, lastTurn: { ...schedule.lastTurn, status: 'created', skipCode: null } }], 'ceo.briefing', now)).toBeNull();
    expect(skippedTurnToday([{ ...schedule, lastTurn: null }], 'ceo.briefing', now)).toBeNull();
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
