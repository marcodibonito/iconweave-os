import { describe, expect, it } from 'vitest';
import {
  checkReportSchedule,
  DEFAULT_NOTIFICATION_SETTINGS,
  dueScheduleDate,
  isoWeekday,
  messageContent,
  moreReportsText,
  nextScheduledRun,
  normalizeWeekdays,
  notificationKey,
  notificationText,
  parseClockTime,
  planNotifications,
  remainingRunsInMonth,
  REPORT_FAILURE_REASONS,
  REPORT_NOTICE_MAX_LINES,
  REPORT_SCHEDULE_WINDOW_MINUTES,
  type ReportSchedule,
  reportFailureReason,
  reportNoticeLevel,
  reportNoticeText,
  romeInstant,
  scheduleMonthEstimate,
  TELEGRAM_TEXT_MAX,
  turnEnd,
  turnStart,
  weekdaysValid,
} from '../src/index.js';

// Regole pure della pianificazione dei rapporti degli agenti e dei loro avvisi Telegram. Orologio sempre esplicito,
// fuso Europe/Rome con il cambio d'ora.

const rome = (date: string, hhmm: string) => romeInstant(date, parseClockTime(hhmm) as number);
const at = (hhmm: string) => parseClockTime(hhmm) as number;
const WEEKDAYS: ReportSchedule = { enabled: true, minute: at('07:30'), weekdays: [1, 2, 3, 4, 5] };
const R1 = '44444444-4444-4444-8444-444444444444';
const R2 = '66666666-6666-4666-8666-666666666666';

describe('pianificazione: forma', () => {
  it('giorni validi solo 1–7, crescenti e senza doppioni; accesa ⇒ almeno un giorno', () => {
    expect(weekdaysValid([1, 2, 3, 4, 5])).toBe(true);
    expect(weekdaysValid([])).toBe(true);
    expect(weekdaysValid([2, 1])).toBe(false);
    expect(weekdaysValid([1, 1])).toBe(false);
    expect(weekdaysValid([0])).toBe(false);
    expect(weekdaysValid([8])).toBe(false);
    expect(weekdaysValid([1.5])).toBe(false);
    expect(normalizeWeekdays([5, 1, 5, 3])).toEqual([1, 3, 5]);
    expect(checkReportSchedule(WEEKDAYS)).toEqual({ ok: true });
    expect(checkReportSchedule({ ...WEEKDAYS, weekdays: [] })).toEqual({ ok: false, field: 'weekdays', issue: 'WEEKDAYS_EMPTY' });
    expect(checkReportSchedule({ ...WEEKDAYS, enabled: false, weekdays: [] })).toEqual({ ok: true });
    expect(checkReportSchedule({ ...WEEKDAYS, minute: 1440 })).toEqual({ ok: false, field: 'minute', issue: 'MINUTE_INVALID' });
    expect(checkReportSchedule({ ...WEEKDAYS, weekdays: [3, 2] })).toEqual({ ok: false, field: 'weekdays', issue: 'WEEKDAYS_INVALID' });
  });

  it('giorno ISO della settimana: 18/11/2026 è mercoledì, 22/11/2026 domenica', () => {
    expect(isoWeekday('2026-11-16')).toBe(1);
    expect(isoWeekday('2026-11-18')).toBe(3);
    expect(isoWeekday('2026-11-22')).toBe(7);
  });
});

describe('turno dovuto', () => {
  it('dovuto dall’ora scelta per due ore, nei giorni scelti; prima, dopo e nel fine settimana no', () => {
    expect(REPORT_SCHEDULE_WINDOW_MINUTES).toBe(120);
    expect(dueScheduleDate(rome('2026-11-18', '07:29'), WEEKDAYS)).toBeNull();
    expect(dueScheduleDate(rome('2026-11-18', '07:30'), WEEKDAYS)).toBe('2026-11-18');
    expect(dueScheduleDate(rome('2026-11-18', '09:29'), WEEKDAYS)).toBe('2026-11-18');
    expect(dueScheduleDate(rome('2026-11-18', '09:30'), WEEKDAYS)).toBeNull();
    expect(dueScheduleDate(rome('2026-11-21', '07:45'), WEEKDAYS)).toBeNull();
    expect(dueScheduleDate(rome('2026-11-18', '07:45'), { ...WEEKDAYS, enabled: false })).toBeNull();
  });

  it('nessun recupero: il turno di ieri non è mai dovuto oggi, nemmeno a mezzanotte', () => {
    const late: ReportSchedule = { enabled: true, minute: at('23:00'), weekdays: [3] };
    expect(dueScheduleDate(rome('2026-11-18', '23:59'), late)).toBe('2026-11-18');
    // La finestra si ferma alla mezzanotte di Roma: il giovedì il turno del mercoledì è perso.
    expect(dueScheduleDate(rome('2026-11-19', '00:00'), late)).toBeNull();
    expect(dueScheduleDate(rome('2026-11-19', '00:30'), late)).toBeNull();
    expect(turnEnd('2026-11-18', late.minute).toISOString()).toBe(rome('2026-11-19', '00:00').toISOString());
  });

  it('ora legale (29/03/2026): le 07:30 sono le 05:30 UTC; ora solare (25/10/2026) le 06:30 UTC', () => {
    const daily: ReportSchedule = { enabled: true, minute: at('07:30'), weekdays: [1, 2, 3, 4, 5, 6, 7] };
    expect(turnStart('2026-03-29', daily.minute).toISOString()).toBe('2026-03-29T05:30:00.000Z');
    expect(turnStart('2026-03-28', daily.minute).toISOString()).toBe('2026-03-28T06:30:00.000Z');
    expect(turnStart('2026-10-25', daily.minute).toISOString()).toBe('2026-10-25T06:30:00.000Z');
    expect(dueScheduleDate(new Date('2026-03-29T05:30:00.000Z'), daily)).toBe('2026-03-29');
    expect(dueScheduleDate(new Date('2026-03-29T05:29:00.000Z'), daily)).toBeNull();
    expect(dueScheduleDate(new Date('2026-10-25T06:30:00.000Z'), daily)).toBe('2026-10-25');
  });

  it('un’ora che non esiste (02:30 del 29/03/2026) vale un’ora dopo (03:30, come `romeInstant`); un’ora doppia (02:30 del 25/10/2026) è la prima', () => {
    const night: ReportSchedule = { enabled: true, minute: at('02:30'), weekdays: [7] };
    expect(turnStart('2026-03-29', night.minute).toISOString()).toBe('2026-03-29T01:30:00.000Z');
    expect(dueScheduleDate(new Date('2026-03-29T01:29:00.000Z'), night)).toBeNull();
    expect(dueScheduleDate(new Date('2026-03-29T01:30:00.000Z'), night)).toBe('2026-03-29');
    expect(turnStart('2026-10-25', night.minute).toISOString()).toBe('2026-10-25T00:30:00.000Z');
    expect(dueScheduleDate(new Date('2026-10-25T02:29:00.000Z'), night)).toBe('2026-10-25');
    expect(dueScheduleDate(new Date('2026-10-25T02:30:00.000Z'), night)).toBeNull();
  });
});

describe('prossima esecuzione e turni rimanenti', () => {
  it('la prossima è il primo inizio dopo adesso: il turno già iniziato non conta', () => {
    expect(nextScheduledRun(rome('2026-11-18', '07:00'), WEEKDAYS)).toEqual({ date: '2026-11-18', at: rome('2026-11-18', '07:30') });
    expect(nextScheduledRun(rome('2026-11-18', '07:30'), WEEKDAYS)).toEqual({ date: '2026-11-19', at: rome('2026-11-19', '07:30') });
    // Venerdì sera ⇒ lunedì.
    expect(nextScheduledRun(rome('2026-11-20', '20:00'), WEEKDAYS)).toEqual({ date: '2026-11-23', at: rome('2026-11-23', '07:30') });
    expect(nextScheduledRun(rome('2026-11-20', '20:00'), { ...WEEKDAYS, enabled: false })).toBeNull();
    expect(nextScheduledRun(rome('2026-11-20', '20:00'), { ...WEEKDAYS, weekdays: [] })).toBeNull();
    // Un solo giorno a settimana, oggi già passato ⇒ fra sette giorni.
    expect(nextScheduledRun(rome('2026-11-18', '08:00'), { ...WEEKDAYS, weekdays: [3] })?.date).toBe('2026-11-25');
  });

  it('il cambio d’ora nel mezzo: la prossima resta alle 07:30 di Roma', () => {
    const next = nextScheduledRun(rome('2026-10-24', '08:00'), { ...WEEKDAYS, weekdays: [1] });
    expect(next).toEqual({ date: '2026-10-26', at: new Date('2026-10-26T06:30:00.000Z') });
  });

  it('turni rimanenti nel mese: dal 18/11/2026 alle 07:00 sono 9 (18–20, 23–27, 30); alle 08:00 sono 8', () => {
    expect(remainingRunsInMonth(rome('2026-11-18', '07:00'), WEEKDAYS)).toBe(9);
    expect(remainingRunsInMonth(rome('2026-11-18', '08:00'), WEEKDAYS)).toBe(8);
    expect(remainingRunsInMonth(rome('2026-11-30', '08:00'), WEEKDAYS)).toBe(0);
    expect(remainingRunsInMonth(rome('2026-11-18', '07:00'), { ...WEEKDAYS, enabled: false })).toBe(0);
    // Il primo del mese a mezzanotte: tutti i giorni feriali di dicembre 2026 (23).
    expect(remainingRunsInMonth(rome('2026-12-01', '00:00'), WEEKDAYS)).toBe(23);
  });

  it('stima del mese: costo massimo per chiamata × turni, esatta; senza costo ⇒ null', () => {
    expect(scheduleMonthEstimate(4_100n, 10)).toBe(41_000n);
    expect(scheduleMonthEstimate(4_100n, 0)).toBe(0n);
    expect(scheduleMonthEstimate(null, 10)).toBeNull();
    expect(scheduleMonthEstimate(100n, -1)).toBeNull();
  });
});

describe('avvisi dei rapporti pianificati', () => {
  const now = rome('2026-11-18', '07:32');
  const facts = {
    pendingApprovalIds: [],
    uncertainActions: [],
    failedRuns: [],
    emergencyStopEvents: [],
    digest: null,
    scheduledReports: [
      { reportId: R1, taskKey: 'ceo.briefing', outcome: 'completed' as const, level: 'attention', outcomeCode: null },
      { reportId: R2, taskKey: 'cto.system_report', outcome: 'failed' as const, level: null, outcomeCode: 'BUDGET_DAY_EXCEEDED' },
      { reportId: R2, taskKey: 'cfo.commentary', outcome: 'completed' as const, level: 'ok', outcomeCode: null },
    ],
  };

  it('un avviso per rapporto, con la chiave unica `agent-report:<id>`; compiti fuori elenco ignorati', () => {
    const drafts = planNotifications({ facts, existingKeys: new Set(), settings: DEFAULT_NOTIFICATION_SETTINGS, now });
    expect(drafts.map((d) => [d.kind, d.key, d.subjectId, d.status])).toEqual([
      ['agent_report_ready', `agent-report:${R1}`, R1, 'pending'],
      ['agent_report_failed', `agent-report:${R2}`, R2, 'pending'],
    ]);
    expect(drafts[0]?.report).toEqual({ reportId: R1, taskKey: 'ceo.briefing', level: 'attention', reason: null });
    expect(drafts[1]?.report).toEqual({ reportId: R2, taskKey: 'cto.system_report', level: null, reason: 'budget' });
    expect(notificationKey('agent_report_failed', R1)).toBe(notificationKey('agent_report_ready', R1));
    // Ripetibile: le chiavi esistenti non rinascono.
    expect(planNotifications({ facts, existingKeys: new Set(drafts.map((d) => d.key)), settings: DEFAULT_NOTIFICATION_SETTINGS, now })).toEqual([]);
  });

  it('gruppo spento ⇒ nasce `skipped`; silenzio notturno ⇒ dovuto alle 07:00', () => {
    const off = { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: { ...DEFAULT_NOTIFICATION_SETTINGS.enabled, agent_reports: false } };
    expect(planNotifications({ facts, existingKeys: new Set(), settings: off, now }).every((d) => d.status === 'skipped')).toBe(true);
    const night = rome('2026-11-18', '03:00');
    const drafts = planNotifications({ facts, existingKeys: new Set(), settings: DEFAULT_NOTIFICATION_SETTINGS, now: night });
    expect(drafts.every((d) => d.dueAt.getTime() === rome('2026-11-18', '07:00').getTime())).toBe(true);
  });

  it('stato e motivo da codici chiusi; un valore sconosciuto non passa', () => {
    expect(reportNoticeLevel('critical')).toBe('critical');
    expect(reportNoticeLevel('Tutto ok <b>')).toBeNull();
    expect(reportFailureReason('EMERGENCY_STOP')).toBe('emergency_stop');
    expect(reportFailureReason('MODEL_DATA_CLASS_DENIED')).toBe('region');
    expect(reportFailureReason('MODEL_NOT_ASSIGNED')).toBe('model');
    expect(reportFailureReason('TIMEOUT')).toBe('provider');
    expect(reportFailureReason('OUTPUT_INVALID')).toBe('output');
    expect(reportFailureReason('LEASE_EXPIRED')).toBe('expired');
    expect(reportFailureReason('INPUT_TOO_LARGE')).toBe('input');
    expect(reportFailureReason('BUDGET_NOT_SET')).toBe('budget');
    expect(reportFailureReason('constructor')).toBe('other');
    expect(reportFailureReason(null)).toBe('other');
  });

  it('testo fisso con il link alla scheda del rapporto; mai il testo del modello', () => {
    const drafts = planNotifications({ facts, existingKeys: new Set(), settings: DEFAULT_NOTIFICATION_SETTINGS, now });
    const text = notificationText(
      messageContent(drafts.map((d) => ({ kind: d.kind, subjectId: d.subjectId, digest: null, report: d.report }))),
      'https://os.example.it',
    );
    expect(text).toBe(
      [
        'Iconweave OS',
        `Rapporto tecnico del CTO non riuscito: il tetto di spesa non lo ammette. https://os.example.it/rapporti/${R2}`,
        `Briefing del mattino pronto: stato da guardare. https://os.example.it/rapporti/${R1}`,
      ].join('\n'),
    );
    expect(reportNoticeText({ taskKey: 'ceo.briefing', level: 'ok', reason: null })).toBe('Briefing del mattino pronto: nessun problema segnalato.');
    expect(reportNoticeText({ taskKey: 'ceo.briefing', level: 'critical', reason: null })).toBe('Briefing del mattino pronto: stato critico.');
    expect(reportNoticeText({ taskKey: 'ceo.briefing', level: null, reason: null })).toBe('Briefing del mattino pronto.');
    for (const reason of REPORT_FAILURE_REASONS) {
      expect(reportNoticeText({ taskKey: 'cto.system_report', level: null, reason })).toMatch(/^Rapporto tecnico del CTO non riuscito: [a-zà-ù ]+\.$/);
    }
  });

  it('un identificativo che non è un UUID non entra nel link; oltre il tetto delle righe si conta soltanto', () => {
    const hostile = '<script>x</script>';
    const one = notificationText(
      messageContent([{ kind: 'agent_report_ready', subjectId: hostile, digest: null, report: { reportId: hostile, taskKey: 'ceo.briefing', level: 'ok', reason: null } }]),
      'https://os.example.it',
    );
    expect(one).toBe('Iconweave OS\nBriefing del mattino pronto: nessun problema segnalato. https://os.example.it/rapporti');
    const many = Array.from({ length: 40 }, (_, i) => ({
      kind: 'agent_report_failed' as const,
      subjectId: R1,
      digest: null,
      report: { reportId: R1, taskKey: i % 2 ? 'ceo.briefing' : 'cto.system_report', level: null, reason: 'other' as const },
    }));
    const content = messageContent(many);
    expect(content.reports).toHaveLength(REPORT_NOTICE_MAX_LINES);
    expect(content.moreReports).toBe(40 - REPORT_NOTICE_MAX_LINES);
    const text = notificationText(content, 'https://os.example.it');
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_MAX);
    expect(text.split('\n').at(-1)).toBe(`${moreReportsText(35)} https://os.example.it/rapporti`);
    expect(moreReportsText(1)).toBe('Un altro rapporto pianificato.');
  });
});
