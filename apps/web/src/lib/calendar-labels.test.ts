import {
  CALENDAR_EVENT_STATES,
  CALENDAR_MANUAL_CHANGES,
  CALENDAR_OPERATIONS,
  CALENDAR_OUTCOME_CODES,
  CALENDAR_RESOURCE,
  CALENDAR_SYNC_STATUSES,
  CALENDAR_SYNC_TRIGGERS,
  CALENDAR_WARNING_CODES,
  type CalendarConnectionResponse,
  type CalendarDeadlineStatusResponse,
  type CalendarSyncCounts,
  type CalendarSyncRunResponse,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  attentionTotal,
  CALENDAR_COUNT_LABELS,
  CALENDAR_EVENT_STATE,
  CALENDAR_MANUAL_CHANGE,
  CALENDAR_OUTCOME,
  CALENDAR_SYNC_STATUS,
  CALENDAR_TRIGGER,
  CALENDAR_WARNING,
  calendarCountsText,
  calendarHeadline,
  calendarIssues,
  calendarRunOutcomeText,
  deadlineErrorText,
  eventStateLabel,
  isActiveCalendarRun,
  writtenStateText,
} from './calendar-labels';
import { findOperationInfo } from './governance-labels';

const counts = (values: Partial<CalendarSyncCounts> = {}): CalendarSyncCounts => ({
  deadlinesExamined: 0,
  eventsCreated: 0,
  eventsUpdated: 0,
  eventsCancelled: 0,
  eventsUnchanged: 0,
  manualChangesRestored: 0,
  actionsReconciled: 0,
  actionsUncertain: 0,
  writeErrors: 0,
  writesDeferred: 0,
  ...values,
});

const run = (values: Partial<CalendarSyncRunResponse> = {}): CalendarSyncRunResponse => ({
  id: 'r1',
  agentKey: 'cfo',
  trigger: 'manual',
  requestedBy: null,
  status: 'completed',
  outcomeCode: null,
  ruleCode: null,
  message: null,
  requestedAt: '2026-11-14T09:00:00Z',
  startedAt: null,
  finishedAt: null,
  counts: counts(),
  warnings: [],
  ...values,
});

const allowedChecks = () =>
  CALENDAR_OPERATIONS.map((operationType) => ({ operationType, allowed: true, ruleCode: 'ALLOWED', reason: 'ok' }));

const connection = (values: Partial<CalendarConnectionResponse> = {}): CalendarConnectionResponse => ({
  resource: CALENDAR_RESOURCE,
  agentKey: 'cfo',
  configured: 'yes',
  permission: { allowed: true, checks: allowedChecks() },
  lastRun: run(),
  activeRun: null,
  summary: { synced: 0, to_write: 0, uncertain: 0, restored: 0, error: 0 },
  ...values,
});

const status = (values: Partial<CalendarDeadlineStatusResponse> = {}): CalendarDeadlineStatusResponse => ({
  deadlineId: 'd1',
  title: 'Rinnovo',
  kind: 'manual',
  dueOn: '2026-11-20',
  deadlineStatus: 'open',
  eventExpected: true,
  state: 'synced',
  eventId: 'iw0000',
  writtenState: 'present',
  writtenAt: '2026-11-14T09:00:00Z',
  ledgerId: null,
  ledgerStatus: null,
  lastRunId: null,
  manualChange: null,
  error: null,
  ...values,
});

describe('etichette complete', () => {
  it('ogni stato, esito, avviso, origine e modifica manuale ha un nome in parole', () => {
    for (const value of CALENDAR_EVENT_STATES) expect(CALENDAR_EVENT_STATE[value].label).not.toBe('');
    for (const value of CALENDAR_EVENT_STATES) expect(CALENDAR_EVENT_STATE[value].text).not.toBe('');
    for (const value of CALENDAR_SYNC_STATUSES) expect(CALENDAR_SYNC_STATUS[value].label).not.toBe('');
    for (const value of CALENDAR_SYNC_TRIGGERS) expect(CALENDAR_TRIGGER[value]).not.toBe('');
    for (const value of CALENDAR_OUTCOME_CODES) expect(CALENDAR_OUTCOME[value]).toMatch(/\.$/);
    for (const value of CALENDAR_WARNING_CODES) expect(CALENDAR_WARNING[value]).not.toBe('');
    for (const value of CALENDAR_MANUAL_CHANGES) expect(CALENDAR_MANUAL_CHANGE[value].label).not.toBe('');
  });

  it('nessun testo nomina un valore delle credenziali: solo i nomi delle variabili', () => {
    const all = JSON.stringify([CALENDAR_OUTCOME, CALENDAR_WARNING]);
    expect(all).not.toMatch(/apps\.googleusercontent|GOCSPX|1\/\/|@group\.calendar/);
    expect(CALENDAR_OUTCOME.NOT_CONFIGURED).toContain('GCAL_CALENDAR_ID');
  });

  it('le operazioni del calendario sono nel catalogo dell’interfaccia, con il loro livello', () => {
    for (const type of CALENDAR_OPERATIONS) expect(findOperationInfo(type)?.label).toBeTruthy();
    expect(findOperationInfo('calendar.event.get')?.baseLevel).toBe('L0');
    expect(findOperationInfo('calendar.event.cancel')?.baseLevel).toBe('L1');
  });
});

describe('stato dell’evento di una scadenza', () => {
  it('allineata e aperta: sul calendario; allineata e chiusa: evento annullato', () => {
    expect(eventStateLabel(status()).label).toBe('Sul calendario');
    expect(eventStateLabel(status({ eventExpected: false, writtenState: 'absent' })).label).toBe('Evento annullato');
    expect(eventStateLabel(status({ state: 'uncertain' })).label).toBe('Esito incerto');
  });

  it('ultimo stato scritto in parole', () => {
    expect(writtenStateText('present')).toContain('presente');
    expect(writtenStateText('absent')).toContain('annullato');
    expect(writtenStateText(null)).toContain('Mai scritto');
  });

  it('codice di errore spiegato; un codice sconosciuto si dice per quello che è', () => {
    expect(deadlineErrorText('EVENT_ID_CONFLICT')).toContain('identificativo');
    expect(deadlineErrorText('REQUEST_REJECTED')).toBe(CALENDAR_OUTCOME.REQUEST_REJECTED);
    expect(deadlineErrorText('XYZ')).toContain('XYZ');
  });

  it('cose che chiedono attenzione: incerti, ripristinati ed errori', () => {
    expect(attentionTotal({ synced: 9, to_write: 4, uncertain: 1, restored: 2, error: 3 })).toBe(6);
    expect(attentionTotal({ synced: 9, to_write: 4, uncertain: 0, restored: 0, error: 0 })).toBe(0);
  });
});

describe('sincronizzazioni', () => {
  it('attive solo in coda o in corso', () => {
    expect(isActiveCalendarRun('queued')).toBe(true);
    expect(isActiveCalendarRun('running')).toBe(true);
    expect(isActiveCalendarRun('completed')).toBe(false);
  });

  it('riassunto: le scadenze esaminate sempre, gli altri conteggi solo se non zero', () => {
    expect(calendarCountsText(run({ counts: counts({ deadlinesExamined: 12, eventsCreated: 1, manualChangesRestored: 2 }) }))).toBe(
      '12 scadenze esaminate · 1 evento creato · 2 modifiche manuali ripristinate',
    );
    expect(CALENDAR_COUNT_LABELS.map((item) => item.key)).toHaveLength(Object.keys(counts()).length);
  });

  it('esito in una riga: in attesa, motivo, conteggi', () => {
    expect(calendarRunOutcomeText(run({ status: 'queued' }))).toBe('In attesa del worker.');
    expect(calendarRunOutcomeText(run({ status: 'failed', outcomeCode: 'UNCERTAIN', message: null }))).toBe(CALENDAR_OUTCOME.UNCERTAIN);
    expect(calendarRunOutcomeText(run({ status: 'failed', outcomeCode: 'DENIED', message: 'Permesso mancante.' }))).toBe('Permesso mancante.');
  });
});

describe('stato del collegamento', () => {
  it('pronto quando permesso e credenziali sono a posto', () => {
    expect(calendarIssues(connection())).toEqual([]);
    expect(calendarHeadline(connection()).label).toBe('Pronto');
  });

  it('arresto di emergenza prima di tutto', () => {
    const checks = CALENDAR_OPERATIONS.map((operationType) => ({ operationType, allowed: false, ruleCode: 'EMERGENCY_STOP', reason: 'stop' }));
    const issues = calendarIssues(connection({ permission: { allowed: false, checks } }));
    expect(issues[0]?.kind).toBe('emergency-stop');
    expect(issues.some((issue) => issue.kind === 'permission')).toBe(false);
  });

  it('permessi mancanti: operazioni nell’ordine da concedere, con livello e risorsa', () => {
    const checks = allowedChecks().map((check) =>
      check.operationType.startsWith('calendar.event.') && check.operationType !== 'calendar.event.get'
        ? { ...check, allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: 'manca' }
        : check,
    );
    const [issue] = calendarIssues(connection({ permission: { allowed: false, checks } }));
    expect(issue?.kind).toBe('permission');
    expect(issue?.resource).toBe('calendar:scadenze');
    expect(issue?.missing?.map((item) => [item.operationType, item.level])).toEqual([
      ['calendar.event.create', 'L1'],
      ['calendar.event.update', 'L1'],
      ['calendar.event.cancel', 'L1'],
    ]);
  });

  it('credenziali non configurate, mai provato, da verificare, ultima non completata', () => {
    expect(calendarIssues(connection({ configured: 'no' }))[0]?.kind).toBe('not-configured');
    expect(calendarIssues(connection({ configured: 'unknown', lastRun: null }))[0]?.kind).toBe('never-run');
    expect(calendarIssues(connection({ configured: 'unknown' }))[0]?.kind).toBe('unverified');
    const failed = run({ status: 'failed', outcomeCode: 'CALENDAR_NOT_FOUND' });
    expect(calendarIssues(connection({ lastRun: failed }))[0]?.text).toContain(CALENDAR_OUTCOME.CALENDAR_NOT_FOUND);
    // Un esito incerto non è un problema del collegamento: lo dice l'elenco delle cose da guardare.
    expect(calendarIssues(connection({ lastRun: run({ status: 'failed', outcomeCode: 'UNCERTAIN' }) }))).toEqual([]);
  });
});
