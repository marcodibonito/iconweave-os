import { describe, expect, it } from 'vitest';
import * as notifications from '../../core/src/notification-rules.js';
import * as rules from '../../core/src/report-schedule-rules.js';
import {
  AGENT_REPORT_SCHEDULE_ENABLE_BLOCKERS,
  SCHEDULABLE_REPORT_TASK_KEYS,
  agentReportListQuerySchema,
  agentReportSchedulePreviewQuerySchema,
  agentReportScheduleUpdateSchema,
  AUDIT_KINDS,
  isAgentReportScheduleTask,
  NOTIFICATION_REPORT_LEVELS,
  NOTIFICATION_REPORT_REASONS,
  notificationSettingsUpdateSchema,
  PROPOSED_REPORT_SCHEDULES,
  REPORT_SCHEDULE_TIME_PATTERN,
} from '../src/index.js';

// Contratti della pianificazione dei rapporti: corpo del salvataggio, anteprima, filtro per origine, copie dei codici
// degli avvisi uguali alle regole di core.

const valid = { expectedVersion: 0, enabled: true, time: '07:30', weekdays: [1, 2, 3, 4, 5] };

describe('pianificazione dei rapporti: contratti', () => {
  it('copie dei livelli e dei motivi degli avvisi uguali a quelle di core; tipo d’audit nuovo', () => {
    expect(NOTIFICATION_REPORT_LEVELS).toEqual(notifications.REPORT_NOTICE_LEVELS);
    expect(NOTIFICATION_REPORT_REASONS).toEqual(notifications.REPORT_FAILURE_REASONS);
    expect([...notifications.REPORT_NOTICE_TASK_KEYS].sort()).toEqual([...SCHEDULABLE_REPORT_TASK_KEYS].sort());
    expect(AUDIT_KINDS).toContain('agent_report_schedule_changed');
    expect(AGENT_REPORT_SCHEDULE_ENABLE_BLOCKERS).toEqual(['BUDGET_NOT_SET', 'AGENT_MISSING', 'MODEL_NOT_ASSIGNED']);
  });

  it('valori proposti validi per le regole pure: briefing alle 07:30 dal lunedì al venerdì, CTO spento', () => {
    for (const key of SCHEDULABLE_REPORT_TASK_KEYS) {
      const proposed = PROPOSED_REPORT_SCHEDULES[key];
      expect(proposed.time).toMatch(REPORT_SCHEDULE_TIME_PATTERN);
      const [h, m] = proposed.time.split(':').map(Number) as [number, number];
      expect(rules.checkReportSchedule({ enabled: true, minute: h * 60 + m, weekdays: proposed.weekdays })).toEqual({ ok: true });
    }
    expect(PROPOSED_REPORT_SCHEDULES['ceo.briefing']).toEqual({ enabled: true, time: '07:30', weekdays: [1, 2, 3, 4, 5] });
    expect(PROPOSED_REPORT_SCHEDULES['cto.system_report'].enabled).toBe(false);
  });

  it('salvataggio: giorni senza doppioni e in ordine, motivo vuoto ⇒ null; accesa senza giorni o ora sbagliata ⇒ rifiuto', () => {
    expect(agentReportScheduleUpdateSchema.parse({ ...valid, weekdays: [5, 1, 1, 3], reason: '  ' })).toEqual({
      ...valid,
      weekdays: [1, 3, 5],
      reason: null,
    });
    expect(agentReportScheduleUpdateSchema.parse({ ...valid, enabled: false, weekdays: [] })).toMatchObject({ enabled: false, weekdays: [] });
    for (const body of [
      { ...valid, weekdays: [] },
      { ...valid, weekdays: [0] },
      { ...valid, weekdays: [8] },
      { ...valid, weekdays: [1.5] },
      { ...valid, time: '7:30' },
      { ...valid, time: '24:00' },
      { ...valid, time: '07:60' },
      { ...valid, expectedVersion: -1 },
      { ...valid, reason: 'x'.repeat(501) },
      { ...valid, organizationId: '00000000-0000-4000-8000-000000000001' },
      { enabled: true, time: '07:30', weekdays: [1] },
    ]) {
      expect(agentReportScheduleUpdateSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    const empty = agentReportScheduleUpdateSchema.safeParse({ ...valid, weekdays: [] });
    expect(empty.success ? [] : empty.error.issues.map((i) => i.path.join('.'))).toEqual(['weekdays']);
  });

  it('anteprima: giorni come «1,2,3»; filtro per origine', () => {
    expect(agentReportSchedulePreviewQuerySchema.parse({ time: '08:00', weekdays: '5,1,1' })).toEqual({ time: '08:00', weekdays: [1, 5] });
    expect(agentReportSchedulePreviewQuerySchema.parse({ time: '08:00', weekdays: '' })).toEqual({ time: '08:00', weekdays: [] });
    for (const query of [{ time: '08:00', weekdays: '1;2' }, { time: '08:00', weekdays: '9' }, { time: '8', weekdays: '1' }]) {
      expect(agentReportSchedulePreviewQuerySchema.safeParse(query).success).toBe(false);
    }
    expect(agentReportListQuerySchema.parse({ origin: 'scheduled' })).toMatchObject({ origin: 'scheduled' });
    expect(agentReportListQuerySchema.safeParse({ origin: 'automatic' }).success).toBe(false);
    expect(isAgentReportScheduleTask('ceo.briefing')).toBe(true);
    expect(isAgentReportScheduleTask('cfo.commentary')).toBe(false);
  });

  it('preferenze delle notifiche: il gruppo dei rapporti è facoltativo', () => {
    const base = {
      expectedVersion: 0,
      approvalsEnabled: true,
      uncertainEnabled: true,
      failuresEnabled: true,
      digestEnabled: true,
      quietStart: '21:00',
      quietEnd: '07:00',
      digestAt: '07:30',
    };
    expect(notificationSettingsUpdateSchema.parse(base)).not.toHaveProperty('agentReportsEnabled');
    expect(notificationSettingsUpdateSchema.parse({ ...base, agentReportsEnabled: false })).toMatchObject({ agentReportsEnabled: false });
    expect(notificationSettingsUpdateSchema.safeParse({ ...base, agentReportsEnabled: 'no' }).success).toBe(false);
  });
});
