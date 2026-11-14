import {
  MAIL_CANDIDATE_STATUSES,
  MAIL_OPERATIONS,
  MAIL_OUTCOME_CODES,
  MAIL_PURPOSES,
  MAIL_RESOURCE,
  MAIL_RUN_STATUSES,
  MAIL_WARNING_CODES,
  type MailConnectionResponse,
  type MailRunCounts,
  type MailRunResponse,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  isActiveMailRun,
  isF24Warning,
  isInfoWarning,
  MAIL_CANDIDATE_STATUS,
  MAIL_COUNT_LABELS,
  MAIL_OUTCOME,
  MAIL_PURPOSE,
  MAIL_RUN_STATUS,
  MAIL_WARNING,
  mailCountsText,
  mailReadHeadline,
  mailReadIssues,
  mailRunOutcomeText,
  mailWarningsToCheck,
  messageRefLabel,
} from './mail-labels';

type Read = MailConnectionResponse['reads'][number];

const counts = (values: Partial<MailRunCounts> = {}): MailRunCounts => ({
  messagesRead: 0,
  messagesIgnored: 0,
  messagesAlreadySeen: 0,
  candidatesCreated: 0,
  attachmentsRead: 0,
  draftsCreated: 0,
  draftsIncomplete: 0,
  ...values,
});

const run = (values: Partial<MailRunResponse> = {}): MailRunResponse => ({
  id: 'r1',
  purpose: 'leads',
  agentKey: 'cmo',
  trigger: 'manual',
  requestedBy: null,
  status: 'completed',
  outcomeCode: null,
  ruleCode: null,
  message: null,
  windowFrom: null,
  windowTo: null,
  scanBefore: null,
  cursorBefore: null,
  requestedAt: '2026-11-13T09:00:00Z',
  startedAt: null,
  finishedAt: null,
  counts: counts(),
  warnings: [],
  ...values,
});

const allowedChecks = (purpose: 'leads' | 'f24') =>
  MAIL_OPERATIONS[purpose].map((operationType) => ({ operationType, allowed: true, ruleCode: 'ALLOWED', reason: 'ok' }));

const read = (values: Partial<Read> = {}): Read => ({
  purpose: 'leads',
  agentKey: 'cmo',
  permission: { allowed: true, checks: allowedChecks('leads') },
  lastRun: run(),
  activeRun: null,
  ...values,
});

describe('nomi in italiano', () => {
  it('ogni scopo, stato, esito, avviso e stato del candidato ha un nome', () => {
    for (const purpose of MAIL_PURPOSES) expect(MAIL_PURPOSE[purpose].label).toBeTruthy();
    for (const status of MAIL_RUN_STATUSES) expect(MAIL_RUN_STATUS[status].label).toBeTruthy();
    for (const code of MAIL_OUTCOME_CODES) expect(MAIL_OUTCOME[code]).toBeTruthy();
    for (const code of MAIL_WARNING_CODES) expect(MAIL_WARNING[code]).toBeTruthy();
    for (const status of MAIL_CANDIDATE_STATUSES) expect(MAIL_CANDIDATE_STATUS[status].label).toBeTruthy();
  });

  it('i conteggi mostrati sono quelli della risposta, per ogni scopo', () => {
    const keys = Object.keys(counts());
    for (const purpose of MAIL_PURPOSES) {
      for (const item of MAIL_COUNT_LABELS[purpose]) expect(keys).toContain(item.key);
    }
  });

  it('avvisi informativi: i conteggi degli scarti per motivo non sono un problema né riguardano gli F24', () => {
    expect(MAIL_WARNING.IGNORED_BY_REASON).toBe('Messaggi scartati dalle regole');
    expect(isInfoWarning('IGNORED_BY_REASON')).toBe(true);
    expect(isF24Warning('IGNORED_BY_REASON')).toBe(false);
    for (const code of MAIL_WARNING_CODES.filter((c) => c !== 'IGNORED_BY_REASON')) expect(isInfoWarning(code)).toBe(false);
    const summary = { code: 'IGNORED_BY_REASON' as const, message: 'Messaggi scartati dalle regole: 3 (3 mittenti già noti).', messageRef: null };
    const skipped = { code: 'MESSAGE_SKIPPED' as const, message: 'Messaggio non valutato: data di arrivo mancante.', messageRef: 'gmail:abc' };
    expect(mailWarningsToCheck([summary])).toBe(0);
    expect(mailWarningsToCheck([summary, skipped])).toBe(1);
    expect(mailWarningsToCheck([])).toBe(0);
  });

  it('in coda e in corso sono attive', () => {
    expect(isActiveMailRun('queued')).toBe(true);
    expect(isActiveMailRun('running')).toBe(true);
    expect(isActiveMailRun('completed')).toBe(false);
    expect(isActiveMailRun('skipped')).toBe(false);
  });
});

describe('esito di una lettura in una riga', () => {
  it('completata: i messaggi letti sempre, il resto solo se non è zero', () => {
    expect(mailCountsText(run({ counts: counts({ messagesRead: 12, candidatesCreated: 1 }) }))).toBe('12 messaggi letti · 1 candidato nuovo');
    expect(
      mailCountsText(run({ purpose: 'f24', agentKey: 'cfo', counts: counts({ messagesRead: 2, draftsCreated: 2, draftsIncomplete: 1 }) })),
    ).toBe('2 messaggi letti · 2 bozze di F24 create · 1 bozza da compilare');
  });

  it('in coda, con esito o completata', () => {
    expect(mailRunOutcomeText(run({ status: 'queued' }))).toBe('In attesa del worker.');
    expect(mailRunOutcomeText(run({ status: 'failed', outcomeCode: 'NOT_CONFIGURED', message: null }))).toBe(MAIL_OUTCOME.NOT_CONFIGURED);
    expect(mailRunOutcomeText(run({ status: 'failed', outcomeCode: 'DENIED', message: 'Permesso mancante.' }))).toBe('Permesso mancante.');
    expect(mailRunOutcomeText(run({ counts: counts({ messagesRead: 1 }) }))).toBe('1 messaggio letto');
  });

  it('rimando al messaggio negli avvisi, senza collegamento', () => {
    expect(messageRefLabel('gmail:18c2a')).toBe('messaggio 18c2a');
    expect(messageRefLabel('altro')).toBe('altro');
    expect(messageRefLabel(null)).toBeNull();
  });
});

describe('stato di ciascuna lettura', () => {
  it('permesso concesso, credenziali provate, ultima completata ⇒ pronta', () => {
    expect(mailReadIssues(read(), 'yes', MAIL_RESOURCE)).toEqual([]);
    expect(mailReadHeadline(read(), 'yes', MAIL_RESOURCE)).toEqual({ label: 'Pronta', tone: 'success' });
  });

  it('permesso mancante: l’elenco esatto delle operazioni da concedere e la risorsa', () => {
    const f24 = read({
      purpose: 'f24',
      agentKey: 'cfo',
      permission: {
        allowed: false,
        checks: [
          { operationType: 'mail.messages.list', allowed: true, ruleCode: 'ALLOWED', reason: 'ok' },
          { operationType: 'mail.attachment.get', allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: 'manca' },
        ],
      },
    });
    const [issue] = mailReadIssues(f24, 'yes', MAIL_RESOURCE);
    expect(issue?.kind).toBe('permission');
    expect(issue?.missing?.map((item) => item.operationType)).toEqual(['mail.attachment.get']);
    expect(issue?.text).toContain('cfo');
    expect(issue?.resource).toBe(MAIL_RESOURCE);
    expect(mailReadHeadline(f24, 'yes', MAIL_RESOURCE).label).toBe('Permesso non concesso');
  });

  it('arresto di emergenza: lo dice, non chiede permessi', () => {
    const stopped = read({
      permission: {
        allowed: false,
        checks: [{ operationType: 'mail.messages.list', allowed: false, ruleCode: 'EMERGENCY_STOP', reason: 'arresto' }],
      },
    });
    const issues = mailReadIssues(stopped, 'yes', MAIL_RESOURCE);
    expect(issues.map((issue) => issue.kind)).toEqual(['emergency-stop']);
    expect(mailReadHeadline(stopped, 'yes', MAIL_RESOURCE)).toEqual({ label: 'Arresto di emergenza', tone: 'danger' });
  });

  it('credenziali non configurate, mai provata, da verificare', () => {
    expect(mailReadHeadline(read({ lastRun: run({ status: 'failed', outcomeCode: 'NOT_CONFIGURED' }) }), 'no', MAIL_RESOURCE).label).toBe(
      'Credenziali non configurate',
    );
    expect(mailReadHeadline(read({ lastRun: null }), 'unknown', MAIL_RESOURCE).label).toBe('Mai provata');
    expect(mailReadHeadline(read({ lastRun: null }), 'yes', MAIL_RESOURCE).label).toBe('Mai provata');
    expect(mailReadHeadline(read({ lastRun: run({ status: 'failed', outcomeCode: 'DENIED' }) }), 'unknown', MAIL_RESOURCE).label).toBe(
      'Credenziali da verificare',
    );
  });

  it('ultima lettura non completata per un problema del servizio', () => {
    const failed = read({ lastRun: run({ status: 'failed', outcomeCode: 'UNAUTHORIZED' }) });
    const [issue] = mailReadIssues(failed, 'yes', MAIL_RESOURCE);
    expect(issue?.kind).toBe('last-failed');
    expect(issue?.text).toContain(MAIL_OUTCOME.UNAUTHORIZED);
    // Negata quando il permesso ora c'è: risolto, non si segnala.
    expect(mailReadIssues(read({ lastRun: run({ status: 'failed', outcomeCode: 'DENIED' }) }), 'yes', MAIL_RESOURCE)).toEqual([]);
  });

  it('i testi non contengono mai un indirizzo di posta', () => {
    const texts = [
      ...Object.values(MAIL_OUTCOME),
      ...Object.values(MAIL_WARNING),
      ...mailReadIssues(read({ lastRun: null }), 'no', MAIL_RESOURCE).map((issue) => issue.text),
    ];
    for (const text of texts) expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
  });
});
