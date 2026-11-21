import { describe, expect, it } from 'vitest';
import { DAILY_DECISION_CAP_MAX, DAILY_DECISION_CAP_MIN, PROPOSED_DAILY_DECISION_CAP } from '@iconweave/contracts';
import {
  DAILY_DECISION_CAP_MAX as GOVERNOR_CAP_MAX,
  DAILY_DECISION_CAP_MIN as GOVERNOR_CAP_MIN,
  PROPOSED_DAILY_DECISION_CAP as GOVERNOR_PROPOSED_CAP,
} from '../../../../packages/governor/src/decision-cap.js';
import { approvalPresentSpec } from './approval-forms';
import {
  APPROVAL_OUTCOMES,
  approvalSituation,
  conflictOutcome,
  dailyCapLine,
  expectedDayText,
  isQueued,
  queueText,
  readApprovalOutcome,
  resolveApprovalOutcome,
  type SituationInput,
} from './approval-labels';
import { prepare } from './crm-forms';
import { FORM_SPECS } from './form-specs';
import { DAILY_CAP_MESSAGE, dailyDecisionCapSpec } from './governance-forms';
import { APPROVAL_PRESENTATION, AUDIT_KIND, dailyCapText } from './governance-labels';

// Tetto giornaliero delle richieste di consenso nell'interfaccia: richiesta in coda in parole, riga del giorno, esiti di
// «Guarda adesso» e della decisione negata, moduli di «Guarda adesso» e del tetto nella policy.

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

const pending: SituationInput = {
  status: 'PENDING',
  expiredByTime: false,
  expiresAt: null,
  ledgerStatus: null,
  lastEvaluation: null,
  lastRequeuedAt: null,
};

describe('richiesta in coda', () => {
  it('in coda solo se in attesa e con presentedAt null; senza il campo conta come presentata', () => {
    expect(isQueued({ status: 'PENDING', presentedAt: null })).toBe(true);
    expect(isQueued({ status: 'PENDING', presentedAt: '2026-11-13T08:00:00Z' })).toBe(false);
    expect(isQueued({ status: 'PENDING' })).toBe(false);
    expect(isQueued({ status: 'APPROVED', presentedAt: null })).toBe(false);
  });

  it('situazione «In coda» con posizione e giorno; presentata ⇒ in attesa della decisione', () => {
    const queued = approvalSituation({ ...pending, presentedAt: null, queuePosition: 3, expectedPresentationDay: '2026-11-15' });
    expect(queued.key).toBe('queued');
    expect(queued.label).toBe('In coda');
    expect(queued.text).toContain('È 3ª in coda.');
    expect(queued.text).toContain('15 novembre 2026');
    expect(queued.text).toContain('Non è approvata');
    expect(approvalSituation({ ...pending, presentedAt: '2026-11-13T08:00:00Z' }).key).toBe('pending');
    expect(approvalSituation(pending).key).toBe('pending');
  });

  it('giorno previsto in parole', () => {
    expect(expectedDayText('2026-11-13', '2026-11-13')).toBe('oggi');
    expect(expectedDayText('2026-11-14', '2026-11-13')).toBe('domani');
    expect(expectedDayText('2026-12-01', '2026-11-30')).toBe('domani');
    expect(expectedDayText('2026-11-16', '2026-11-13')).toBe('il 16 novembre 2026');
    expect(expectedDayText(null, '2026-11-13')).toBeNull();
    expect(queueText({ queuePosition: 1, expectedPresentationDay: '2026-11-14' }, '2026-11-13')).toBe(
      'È 1ª in coda. Sarà presentata domani, se il tetto resta questo.',
    );
    expect(queueText({ queuePosition: null, expectedPresentationDay: null })).toBe('È in coda.');
  });
});

describe('riga del giorno', () => {
  it('«Oggi: N di M richieste presentate (tetto proposto)», le guardate prima a parte', () => {
    expect(dailyCapLine({ presentedToday: 2, dailyCap: 5, capIsProposed: true, presentedTodayOutsideCap: 0 })).toBe(
      'Oggi: 2 di 5 richieste presentate (tetto proposto)',
    );
    expect(dailyCapLine({ presentedToday: 1, dailyCap: 1, capIsProposed: false, presentedTodayOutsideCap: 2 })).toBe(
      'Oggi: 1 di 1 richiesta presentata (tetto della policy), più 2 guardate da te fuori dal tetto',
    );
  });

  it('tetto della policy in parole: proposto o fissato', () => {
    expect(dailyCapText({ dailyDecisionCap: 5, dailyDecisionCapIsProposed: true })).toContain('proposto, non approvato');
    expect(dailyCapText({ dailyDecisionCap: 3, dailyDecisionCapIsProposed: false })).toBe('3 richieste al giorno (fissato nella policy)');
  });
});

describe('esiti', () => {
  it('409 della presentazione e della decisione ⇒ esiti noti', () => {
    expect(conflictOutcome('APPROVAL_ALREADY_PRESENTED')).toBe('gia-presentata');
    expect(conflictOutcome('APPROVAL_NOT_PRESENTED')).toBe('non-presentata');
    for (const outcome of ['presentata', 'gia-presentata', 'non-presentata', 'email-preparata-in-coda'] as const) {
      expect(readApprovalOutcome(outcome)).toBe(outcome);
      expect(APPROVAL_OUTCOMES[outcome].text.length).toBeGreaterThan(0);
    }
  });

  it('«email preparata» dice se la richiesta è nata in coda', () => {
    expect(resolveApprovalOutcome('email-preparata', { status: 'PENDING', presentedAt: null })).toBe('email-preparata-in-coda');
    expect(resolveApprovalOutcome('email-preparata', { status: 'PENDING', presentedAt: '2026-11-13T08:00:00Z' })).toBe('email-preparata');
    expect(resolveApprovalOutcome('approvata', { status: 'APPROVED', presentedAt: '2026-11-13T08:00:00Z' })).toBe('approvata');
    expect(resolveApprovalOutcome(null, { status: 'PENDING', presentedAt: null })).toBeNull();
    expect(APPROVAL_OUTCOMES['email-preparata-in-coda'].text).toContain('in coda');
  });
});

describe('etichette', () => {
  it('ogni presentazione e l’evento d’audit hanno le loro parole', () => {
    expect(Object.keys(APPROVAL_PRESENTATION).sort()).toEqual(['cap', 'owner_early', 'urgent']);
    expect(AUDIT_KIND.approval_presented).toBe('Richiesta presentata');
  });

  it('valori del tetto uguali a quelli del Governor', () => {
    expect([PROPOSED_DAILY_DECISION_CAP, DAILY_DECISION_CAP_MIN, DAILY_DECISION_CAP_MAX]).toEqual([
      GOVERNOR_PROPOSED_CAP,
      GOVERNOR_CAP_MIN,
      GOVERNOR_CAP_MAX,
    ]);
  });
});

describe('moduli', () => {
  it('«Guarda adesso»: solo la versione letta; malformata ⇒ nessun invio', () => {
    expect(prepare(approvalPresentSpec, form({ expectedVersion: '1', reason: 'ignorato' }))).toEqual({ ok: true, input: { expectedVersion: 1 } });
    expect(prepare(approvalPresentSpec, form({ expectedVersion: 'uno' })).ok).toBe(false);
    expect(FORM_SPECS.approvalPresent).toBe(approvalPresentSpec);
  });

  it('tetto nella policy: comando del Governor, errore accanto al campo fuori misura', () => {
    expect(prepare(dailyDecisionCapSpec, form({ expectedVersion: '4', cap: '3', reason: 'Meno richieste', evidence: '' }))).toMatchObject({
      ok: true,
      input: { expectedVersion: 4, command: { kind: 'set_daily_decision_cap', cap: 3 }, reason: 'Meno richieste' },
    });
    for (const cap of ['0', '51', 'tre', '2,5', '']) {
      const prepared = prepare(dailyDecisionCapSpec, form({ expectedVersion: '4', cap, reason: 'Prova' }));
      expect(prepared.ok, cap).toBe(false);
      if (!prepared.ok) expect(prepared.state.fieldErrors.cap, cap).toBe(DAILY_CAP_MESSAGE);
    }
    expect(FORM_SPECS.dailyDecisionCap).toBe(dailyDecisionCapSpec);
  });
});
