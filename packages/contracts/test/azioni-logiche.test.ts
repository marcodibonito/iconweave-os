import { describe, expect, it } from 'vitest';
import {
  ACTION_STATES,
  type ActionFacts,
  type ActionState,
  actionEffectOf,
  actionHistory,
  actionListQuerySchema,
  actionMatches,
  actionReconcileSchema,
  actionStateOf,
  actionSubjectCandidate,
  actionVerificationOf,
  type AuditEventResponse,
  compareActions,
  composeAction,
  type LedgerEntryResponse,
  logicalActionIdSchema,
} from '../src/index.js';

// Azioni logiche (puntata 61, Prompt 1): una sola regola dello stato per elenco e scheda, ordine, filtri, verifica e
// record indicati dalla forma dell'azione logica.

const T0 = '2026-11-20T08:00:00.000Z';
const T1 = '2026-11-20T08:00:01.000Z';
const T2 = '2026-11-20T08:00:02.000Z';
const UUID = '0b6e1c1a-2d7b-4f5e-9a3c-1f2e3d4c5b6a';

const base = (over: Partial<ActionFacts> = {}): ActionFacts => ({
  logicalActionId: 'mail:send:x',
  operationType: 'mail.message.send',
  operationKnown: true,
  registryEffect: 'effect',
  decisionEffect: 'effect',
  riskLevel: 'L2',
  agentKey: 'cmo',
  resource: 'mail:casella-configurata',
  payloadHash: 'a'.repeat(64),
  policyVersion: 3,
  startedAt: T0,
  lastActivityAt: T2,
  startedOn: '2026-11-20',
  ledger: null,
  approval: null,
  lastDecision: { outcome: 'ALLOW', ruleCode: 'ALLOWED', reason: null, at: T0 },
  lastResult: null,
  ...over,
});

const ledger = (status: NonNullable<ActionFacts['ledger']>['status'], manual = false) => ({ ledger: { id: UUID, status, manual } });
const approval = (status: NonNullable<ActionFacts['approval']>['status'], expiredByTime = false) => ({
  approval: { id: UUID, status, expiredByTime },
});

describe('stato di un’azione logica', () => {
  const cases: Array<[ActionState, Partial<ActionFacts>]> = [
    ['denied', { lastDecision: { outcome: 'DENY', ruleCode: 'CAPABILITY_MISSING', reason: 'Permesso mancante', at: T0 } }],
    ['blocked', { lastResult: { status: 'PRECONDITION_FAILED', code: 'RECIPIENT_NOT_ALLOWED', reason: 'no', at: T1 } }],
    ['blocked', { lastResult: { status: 'PROVIDER_NOT_REGISTERED', code: null, reason: null, at: T1 } }],
    ['awaiting_approval', approval('PENDING')],
    ['approved_not_executed', approval('APPROVED')],
    ['approval_expired', approval('APPROVED', true)],
    ['approval_expired', approval('EXPIRED')],
    ['rejected', approval('REJECTED')],
    ['approval_revoked', approval('REVOKED')],
    ['queued', { ...approval('CONSUMED'), ...ledger('PENDING') }],
    ['executing', ledger('EXECUTING')],
    ['completed', ledger('COMPLETED')],
    ['failed', ledger('FAILED')],
    ['uncertain', ledger('UNKNOWN')],
    ['reconciling', ledger('RECONCILING')],
    ['cancelled', ledger('CANCELLED')],
    ['manually_reconciled', ledger('COMPLETED', true)],
    ['manually_reconciled', ledger('FAILED', true)],
    ['completed', { registryEffect: 'read', lastResult: { status: 'READ_COMPLETED', code: null, reason: null, at: T1 } }],
    ['failed', { registryEffect: 'read', lastResult: { status: 'READ_FAILED', code: null, reason: null, at: T1 } }],
    ['executing', { registryEffect: 'read' }],
    ['no_outcome', approval('CONSUMED')],
    ['no_outcome', { lastDecision: null }],
  ];

  it.each(cases)('%s', (state, over) => {
    expect(actionStateOf(base(over))).toBe(state);
  });

  it('copre ogni stato dell’elenco chiuso', () => {
    expect(new Set(cases.map(([state]) => state))).toEqual(new Set(ACTION_STATES));
  });

  it('un’azione negata senza riga nel registro è un’azione con lo stato denied', () => {
    const facts = base({
      lastDecision: { outcome: 'DENY', ruleCode: 'EMERGENCY_STOP', reason: 'Arresto', at: T0 },
      ledger: null,
      approval: null,
    });
    const action = composeAction(facts);
    expect(action.state).toBe('denied');
    expect(action.ledgerId).toBeNull();
    expect(action.lastDecision?.ruleCode).toBe('EMERGENCY_STOP');
    expect(action.stoppedBy).toBeNull();
  });

  it('la riga del registro prevale sul consenso e sull’audit', () => {
    expect(actionStateOf(base({ ...approval('CONSUMED'), ...ledger('UNKNOWN') }))).toBe('uncertain');
    expect(actionStateOf(base({ ...ledger('COMPLETED'), lastDecision: { outcome: 'DENY', ruleCode: 'X', reason: null, at: T2 } }))).toBe('completed');
  });

  it('una nuova decisione dopo un esito fa valere la decisione (riconsegna ammessa di nuovo)', () => {
    const facts = base({
      registryEffect: 'read',
      lastResult: { status: 'READ_FAILED', code: null, reason: null, at: T0 },
      lastDecision: { outcome: 'ALLOW', ruleCode: 'ALLOWED', reason: null, at: T1 },
    });
    expect(actionStateOf(facts)).toBe('executing');
  });

  it('un consenso dato e fermato da un controllo resta «approvato, non eseguito» con il motivo', () => {
    const action = composeAction(
      base({ ...approval('APPROVED'), lastResult: { status: 'PRECONDITION_FAILED', code: 'PROPOSAL_NOT_PENDING', reason: 'non in attesa', at: T1 } }),
    );
    expect(action.state).toBe('approved_not_executed');
    expect(action.stoppedBy).toEqual({ code: 'PROPOSAL_NOT_PENDING', reason: 'non in attesa' });
  });
});

describe('lettura o effetto', () => {
  it('dal registro, poi dalla riga, poi dalla decisione', () => {
    expect(actionEffectOf({ registryEffect: 'read', decisionEffect: 'effect', ledger: null })).toBe('read');
    expect(actionEffectOf({ registryEffect: null, decisionEffect: 'read', ledger: { id: UUID, status: 'COMPLETED', manual: false } })).toBe('effect');
    expect(actionEffectOf({ registryEffect: null, decisionEffect: 'read', ledger: null })).toBe('read');
    expect(actionEffectOf({ registryEffect: null, decisionEffect: 'altro', ledger: null })).toBeNull();
  });

  it('un’operazione non più nel registro resta un’azione con il suo tipo', () => {
    const action = composeAction(base({ operationType: 'fic.payments.list', operationKnown: false, registryEffect: null, decisionEffect: 'read' }));
    expect(action.operationKnown).toBe(false);
    expect(action.operationType).toBe('fic.payments.list');
    expect(action.effect).toBe('read');
  });
});

describe('ordine e filtri', () => {
  it('prima le incerte, poi dalla più recente, poi per identificativo', () => {
    const items = [
      composeAction(base({ logicalActionId: 'b', startedAt: T2 })),
      composeAction(base({ logicalActionId: 'u', startedAt: T0, ...ledger('UNKNOWN') })),
      composeAction(base({ logicalActionId: 'a', startedAt: T2 })),
      composeAction(base({ logicalActionId: 'old', startedAt: T0 })),
      composeAction(base({ logicalActionId: 'r', startedAt: T1, ...ledger('RECONCILING') })),
    ].sort(compareActions);
    expect(items.map((item) => item.logicalActionId)).toEqual(['r', 'u', 'a', 'b', 'old']);
  });

  it('i filtri lavorano sull’azione composta', () => {
    const action = { ...composeAction(base(ledger('UNKNOWN'))), startedOn: '2026-11-20' };
    expect(actionMatches(action, {})).toBe(true);
    expect(actionMatches(action, { state: 'uncertain', agentKey: 'cmo', level: 'L2', effect: 'effect', operationType: 'mail.message.send' })).toBe(true);
    expect(actionMatches(action, { state: 'completed' })).toBe(false);
    expect(actionMatches(action, { agentKey: 'cfo' })).toBe(false);
    expect(actionMatches(action, { level: 'L0' })).toBe(false);
    expect(actionMatches(action, { effect: 'read' })).toBe(false);
    expect(actionMatches(action, { from: '2026-11-20', to: '2026-11-20' })).toBe(true);
    expect(actionMatches(action, { from: '2026-11-21' })).toBe(false);
    expect(actionMatches(action, { to: '2026-11-19' })).toBe(false);
  });
});

describe('storia', () => {
  const event = (id: string, kind: AuditEventResponse['kind'], createdAt: string): AuditEventResponse => ({
    id,
    kind,
    actorKind: 'system',
    actorUserId: null,
    agentKey: null,
    operationType: null,
    riskLevel: null,
    outcome: null,
    ruleCode: null,
    payloadHash: null,
    policyVersion: null,
    logicalActionId: 'x',
    ledgerId: null,
    approvalId: null,
    reason: null,
    details: {},
    createdAt,
  });

  it('in ordine di tempo, con la fase', () => {
    const history = actionHistory([
      event('3', 'reconciliation_requested', T2),
      event('2', 'action_result', T1),
      event('1b', 'approval_approved', T0),
      event('1a', 'governor_decision', T0),
    ]);
    expect(history.map((item) => [item.id, item.phase])).toEqual([
      ['1a', 'decision'],
      ['1b', 'approval'],
      ['2', 'execution'],
      ['3', 'reconciliation'],
    ]);
  });
});

describe('verifica presso il fornitore', () => {
  const reconciliation = (over: Partial<LedgerEntryResponse['reconciliation']> = {}): LedgerEntryResponse['reconciliation'] => ({
    uncertainSince: null,
    overdue: false,
    lastVerification: null,
    verificationPending: false,
    verificationAllowed: false,
    manualCloseAllowed: false,
    manualCloseBlockedBy: null,
    manual: null,
    ...over,
  });

  it('solo su una riga incerta senza verifica in corso', () => {
    expect(actionVerificationOf(null)).toEqual({ allowed: false, blockedBy: 'NOT_EXECUTED' });
    expect(actionVerificationOf({ status: 'UNKNOWN', reconciliation: reconciliation({ verificationAllowed: true }) })).toEqual({
      allowed: true,
      blockedBy: null,
    });
    expect(actionVerificationOf({ status: 'UNKNOWN', reconciliation: reconciliation({ verificationPending: true }) }).blockedBy).toBe(
      'VERIFICATION_PENDING',
    );
    expect(actionVerificationOf({ status: 'RECONCILING', reconciliation: reconciliation() }).blockedBy).toBe('VERIFICATION_PENDING');
    expect(actionVerificationOf({ status: 'COMPLETED', reconciliation: reconciliation() }).blockedBy).toBe('NOT_UNCERTAIN');
  });
});

describe('forma e record indicati', () => {
  it('identificativo: forma del database, al più 200 caratteri', () => {
    expect(logicalActionIdSchema.safeParse('calendar:create:abc:1').success).toBe(true);
    expect(logicalActionIdSchema.safeParse('x'.repeat(200)).success).toBe(true);
    expect(logicalActionIdSchema.safeParse('x'.repeat(201)).success).toBe(false);
    expect(logicalActionIdSchema.safeParse('a b').success).toBe(false);
    expect(logicalActionIdSchema.safeParse('a/b').success).toBe(false);
    expect(logicalActionIdSchema.safeParse('').success).toBe(false);
  });

  it('record indicati dalla forma', () => {
    expect(actionSubjectCandidate(`mail:send:${UUID}`)).toEqual({ kind: 'outbound_email', id: UUID });
    expect(actionSubjectCandidate(`fic:payment:${UUID}`)).toEqual({ kind: 'invoice_payment', id: UUID });
    expect(actionSubjectCandidate(`notification:${UUID}`)).toEqual({ kind: 'notification', id: UUID });
    expect(actionSubjectCandidate(`calendar:update:${UUID}:2`)).toEqual({ kind: 'calendar_deadline', id: UUID });
    expect(actionSubjectCandidate(`calendar:${UUID}:list:1`)).toEqual({ kind: 'calendar_sync', id: UUID });
    expect(actionSubjectCandidate(`mail:${UUID}:leads:1`)).toEqual({ kind: 'mail_import', id: UUID });
    expect(actionSubjectCandidate(`fic-import:${UUID}:issued:1`)).toEqual({ kind: 'fic_import', id: UUID });
    expect(actionSubjectCandidate('mail:send:non-uuid')).toBeNull();
    expect(actionSubjectCandidate('qualcosa')).toBeNull();
  });

  it('elenco: filtri controllati, periodo in ordine, nessun campo in più', () => {
    expect(actionListQuerySchema.safeParse({ state: 'uncertain', effect: 'read', level: 'L1' }).success).toBe(true);
    expect(actionListQuerySchema.safeParse({ state: 'boh' }).success).toBe(false);
    expect(actionListQuerySchema.safeParse({ from: '2026-11-21', to: '2026-11-20' }).success).toBe(false);
    expect(actionListQuerySchema.safeParse({ q: 'testo' }).success).toBe(false);
    expect(actionReconcileSchema.safeParse({}).success).toBe(true);
    expect(actionReconcileSchema.safeParse({ force: true }).success).toBe(false);
  });
});
