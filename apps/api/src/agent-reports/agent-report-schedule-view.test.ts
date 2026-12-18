import { AGENT_REPORT_SKIP_CODES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { minuteOfTime, scheduleBlockers, scheduleEstimate, scheduleTurnOf, timeOfMinute } from './agent-report-schedule-view.js';

// Composizione pura della pianificazione dei rapporti: ora ⇔ minuti, blocchi all'accensione e avvisi, stima del mese,
// ultimo turno. Istanti espliciti.

const preflight = (fields: Partial<{ configured: boolean; exists: boolean; candidates: number; blockers: string[] }> = {}) => ({
  budget: { configured: fields.configured ?? true, maxCostEur: '0.5000', monthRemainingEur: null, dayRemainingEur: null, perCallLimitEur: null },
  agent: { exists: fields.exists ?? true, active: true },
  candidates: Array.from({ length: fields.candidates ?? 1 }) as never[],
  blockers: (fields.blockers ?? []) as never[],
});

describe('ora del modulo', () => {
  it('HH:MM ⇔ minuti', () => {
    expect(minuteOfTime('07:30')).toBe(450);
    expect(minuteOfTime('00:00')).toBe(0);
    expect(minuteOfTime('23:59')).toBe(1439);
    expect(timeOfMinute(450)).toBe('07:30');
    expect(timeOfMinute(5)).toBe('00:05');
  });
});

describe('blocchi e avvisi', () => {
  it('nessun tetto, agente assente, nessun modello: blocchi; il resto avvisi, senza il rapporto in corso', () => {
    expect(scheduleBlockers(preflight())).toEqual({ enableBlockers: [], warnings: [] });
    expect(scheduleBlockers(preflight({ configured: false, candidates: 0, blockers: ['MODEL_NOT_ASSIGNED', 'BUDGET_NOT_SET'] }))).toEqual({
      enableBlockers: ['BUDGET_NOT_SET', 'MODEL_NOT_ASSIGNED'],
      warnings: [],
    });
    expect(scheduleBlockers(preflight({ exists: false, candidates: 0, blockers: ['AGENT_MISSING'] }))).toEqual({
      enableBlockers: ['AGENT_MISSING'],
      warnings: [],
    });
    expect(scheduleBlockers(preflight({ blockers: ['EMERGENCY_STOP', 'REPORT_PENDING', 'ROUTE_NOT_CONFIGURED', 'BUDGET_DAY_EXCEEDED'] }))).toEqual({
      enableBlockers: [],
      warnings: ['EMERGENCY_STOP', 'ROUTE_NOT_CONFIGURED', 'BUDGET_DAY_EXCEEDED'],
    });
  });
});

describe('stima del mese', () => {
  // Mercoledì 18/11/2026 alle 08:00 di Roma: restano 8 turni lun–ven (19, 20, 23–27, 30).
  const now = new Date('2026-11-18T07:00:00.000Z');
  const schedule = { enabled: true, minute: 450, weekdays: [1, 2, 3, 4, 5] };

  it('turni rimasti × costo massimo, in euro con quattro decimali', () => {
    expect(scheduleEstimate(now, schedule, '0.5000')).toEqual({ remainingRuns: 8, maxCostEur: '0.5000', estimateEur: '4.0000', month: '2026-11' });
  });

  it('spenta ⇒ zero turni; costo non calcolato ⇒ stima nulla', () => {
    expect(scheduleEstimate(now, { ...schedule, enabled: false }, '0.5000')).toMatchObject({ remainingRuns: 0, estimateEur: '0.0000' });
    expect(scheduleEstimate(now, schedule, null)).toMatchObject({ remainingRuns: 8, maxCostEur: null, estimateEur: null });
  });
});

describe('ultimo turno', () => {
  it('saltato con un codice noto; codice sconosciuto ⇒ null; rapporto completato con il suo stato', () => {
    const base = { taskKey: 'cto.system_report', scheduledFor: '2026-11-18', firstAt: '2026-11-18 06:30:00+00', updatedAt: '2026-11-18 06:31:00+00' };
    expect(scheduleTurnOf({ ...base, status: 'skipped', skipCode: 'BUDGET_NOT_SET', report: null })).toEqual({
      scheduledFor: '2026-11-18',
      status: 'skipped',
      skipCode: 'BUDGET_NOT_SET',
      report: null,
      firstAt: '2026-11-18T06:30:00.000Z',
      updatedAt: '2026-11-18T06:31:00.000Z',
    });
    for (const skipCode of AGENT_REPORT_SKIP_CODES) expect(scheduleTurnOf({ ...base, status: 'skipped', skipCode, report: null }).skipCode).toBe(skipCode);
    expect(scheduleTurnOf({ ...base, status: 'skipped', skipCode: 'ALTRO', report: null }).skipCode).toBeNull();
    const output = { summary: 'Tutto in ordine.', status: 'ok', findings: [], suggestions: [] };
    expect(
      scheduleTurnOf({ ...base, status: 'created', skipCode: null, report: { id: 'r', status: 'completed', outcomeCode: null, output } }).report,
    ).toEqual({ id: 'r', status: 'completed', outcomeCode: null, reportStatus: 'ok' });
  });
});
