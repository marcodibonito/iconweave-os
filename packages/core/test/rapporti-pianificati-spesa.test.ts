import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  deliverableNotices,
  messageContent,
  type NotificationFacts,
  notificationText,
  planNotifications,
  REPORT_OWNER_SKIP_CODES,
  REPORT_SKIP_CODES,
  REPORT_SKIP_RESOLVER,
  reportSkipSeries,
  type ReportTurnFact,
  romeInstant,
  type SkippedReportFact,
  stillRelevant,
} from '../src/index.js';

// Rapporti pianificati e spesa (puntata 95): chi toglie ogni motivo di salto, la serie di turni e il suo avviso.

const V1 = '11111111-1111-4111-8111-111111111111';
const V2 = '22222222-2222-4222-8222-222222222222';
const T1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = romeInstant('2026-12-18', 8 * 60);

/** Turni scritti dal più vecchio al più recente (più leggibile); la regola li vuole al contrario. */
const turns = (...codes: string[]): ReportTurnFact[] =>
  codes
    .map((code, index) => {
      const [name, version] = code.split('@') as [string, string | undefined];
      return {
        turnId: `t${index + 1}`,
        scheduleId: version === 'v1' ? V1 : V2,
        status: name === 'creato' ? ('created' as const) : ('skipped' as const),
        skipCode: name === 'creato' ? null : name,
      };
    })
    .reverse();
const series = (...codes: string[]) => reportSkipSeries(turns(...codes), V2);

describe('motivi dei turni saltati', () => {
  it('ogni motivo è classificato; avvisano solo quelli che toglie il proprietario e che nessuno segnala', () => {
    expect(Object.keys(REPORT_SKIP_RESOLVER).sort()).toEqual([...REPORT_SKIP_CODES].sort());
    expect([...REPORT_OWNER_SKIP_CODES].sort()).toEqual(['AGENT_BUDGET_TOO_LOW', 'AGENT_MISSING', 'BUDGET_NOT_SET', 'CALL_BUDGET_EXCEEDED', 'COST_NOT_COMPUTABLE']);
  });
});

describe('serie di turni saltati', () => {
  it('risale al primo turno con lo stesso motivo', () => {
    expect(series('BUDGET_NOT_SET')).toEqual({ turnId: 't1', code: 'BUDGET_NOT_SET', current: true });
    expect(series('BUDGET_NOT_SET', 'BUDGET_NOT_SET', 'BUDGET_NOT_SET')).toEqual({ turnId: 't1', code: 'BUDGET_NOT_SET', current: true });
  });

  it('un rapporto creato, un altro motivo del proprietario o una versione nuova la interrompono', () => {
    expect(series('BUDGET_NOT_SET', 'creato', 'BUDGET_NOT_SET')?.turnId).toBe('t3');
    expect(series('BUDGET_NOT_SET', 'CALL_BUDGET_EXCEEDED')).toEqual({ turnId: 't2', code: 'CALL_BUDGET_EXCEEDED', current: true });
    expect(series('BUDGET_NOT_SET', 'CALL_BUDGET_EXCEEDED', 'BUDGET_NOT_SET')?.turnId).toBe('t3');
    expect(series('BUDGET_NOT_SET@v1', 'BUDGET_NOT_SET')?.turnId).toBe('t2');
    // Versione appena salvata, nessun turno suo: nessuna serie.
    expect(series('BUDGET_NOT_SET@v1')).toBeNull();
    expect(series('BUDGET_NOT_SET', 'creato')).toBeNull();
    expect(series()).toBeNull();
  });

  it('i salti che si sciolgono da soli non la interrompono e non ne fanno parte; in cima la tengono senza avviso', () => {
    expect(series('CALL_BUDGET_EXCEEDED', 'EMERGENCY_STOP', 'CALL_BUDGET_EXCEEDED')).toEqual({ turnId: 't1', code: 'CALL_BUDGET_EXCEEDED', current: true });
    expect(series('CALL_BUDGET_EXCEEDED', 'BUDGET_EXHAUSTED')).toEqual({ turnId: 't1', code: 'CALL_BUDGET_EXCEEDED', current: false });
    expect(series('BUDGET_EXHAUSTED', 'CALL_BUDGET_EXCEEDED')?.turnId).toBe('t2');
    for (const code of REPORT_SKIP_CODES.filter((c) => REPORT_SKIP_RESOLVER[c] === 'other')) expect(series(code), code).toBeNull();
  });
});

describe('avviso del rapporto che non parte', () => {
  const facts = (skippedReports?: SkippedReportFact[]): NotificationFacts => ({
    pendingApprovalIds: [], uncertainActions: [], failedRuns: [], emergencyStopEvents: [], digest: null, ...(skippedReports ? { skippedReports } : {}),
  });
  const open: SkippedReportFact = { turnId: T1, code: 'CALL_BUDGET_EXCEEDED', notify: true };
  const key = `report-skip:${T1}:CALL_BUDGET_EXCEEDED`;
  const plan = (list: SkippedReportFact[] | undefined, existing: string[] = [], settings = DEFAULT_NOTIFICATION_SETTINGS, now = NOW) =>
    planNotifications({ facts: facts(list), existingKeys: new Set(existing), settings, now });

  it('uno per serie, subito; un motivo nuovo è un avviso nuovo; senza `notify` nessuno', () => {
    expect(plan([open]).map((d) => [d.kind, d.key, d.subjectId, d.status, d.dueAt])).toEqual([['agent_report_skipped', key, T1, 'pending', NOW]]);
    expect(plan([open], [key])).toEqual([]);
    expect(plan([{ ...open, code: 'BUDGET_NOT_SET' }], [key]).map((d) => d.key)).toEqual([`report-skip:${T1}:BUDGET_NOT_SET`]);
    expect(plan([{ ...open, notify: false }])).toEqual([]);
    expect(plan(undefined)).toEqual([]);
  });

  it('gruppo dei rapporti spegnibile; di notte aspetta le 07:00', () => {
    const off = { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: { ...DEFAULT_NOTIFICATION_SETTINGS.enabled, agent_reports: false } };
    expect(plan([open], [], off).map((d) => d.status)).toEqual(['skipped']);
    const night = romeInstant('2026-12-18', 22 * 60);
    const [draft] = plan([open], [], DEFAULT_NOTIFICATION_SETTINGS, night);
    expect(draft?.dueAt).toEqual(romeInstant('2026-12-19', 7 * 60));
    expect(deliverableNotices([{ id: 'x', kind: 'agent_report_skipped', dueAt: draft?.dueAt as Date }], night, DEFAULT_NOTIFICATION_SETTINGS)).toEqual([]);
  });

  it('vale finché la serie c’è, anche sotto un salto che si scioglie da solo; si riconosce dalla chiave', () => {
    const notice = { kind: 'agent_report_skipped' as const, subjectId: T1, key };
    expect(stillRelevant(notice, facts([open]))).toBe(true);
    expect(stillRelevant(notice, facts([{ ...open, notify: false }]))).toBe(true);
    expect(stillRelevant(notice, facts([{ ...open, code: 'BUDGET_NOT_SET' }]))).toBe(false);
    expect(stillRelevant(notice, facts([{ ...open, turnId: T2 }]))).toBe(false);
    expect(stillRelevant(notice, facts([]))).toBe(false);
    expect(stillRelevant(notice, facts())).toBe(false);
    expect(stillRelevant({ kind: 'agent_report_skipped', subjectId: T1 }, facts([open]))).toBe(false);
  });

  it('T08 · testo fisso col solo conteggio e il rimando costante', () => {
    const text = (n: number) =>
      notificationText(messageContent(Array.from({ length: n }, () => ({ kind: 'agent_report_skipped' as const, subjectId: '<b>briefing</b>', digest: null }))), 'https://os.example.it');
    expect(text(1)).toBe('Iconweave OS\nUn rapporto pianificato non è partito: riparte solo con un tuo intervento. https://os.example.it/rapporti');
    expect(text(2)).toBe('Iconweave OS\n2 rapporti pianificati non sono partiti: ripartono solo con un tuo intervento. https://os.example.it/rapporti');
  });
});
