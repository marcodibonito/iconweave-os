import { APPROVAL_STATUSES, type ApprovalDetailResponse, type AuditEventResponse, type LedgerEntryResponse } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { APPROVAL_STATUSES as GOVERNOR_APPROVAL_STATUSES } from '../../../../packages/governor/src/approval.js';
import {
  APPROVAL_OUTCOMES,
  APPROVAL_STATUS,
  approvalListState,
  approvalSituation,
  blockedAfterApproval,
  canRevoke,
  conflictOutcome,
  payloadTree,
  readApprovalOutcome,
  readApprovalParams,
} from './approval-labels';
import { apiListQuery } from './list-params';
import { APPROVAL_FILTERS } from './approval-labels';

let sequence = 0;
function event(kind: AuditEventResponse['kind'], fields: Partial<AuditEventResponse> = {}): AuditEventResponse {
  sequence += 1;
  return {
    id: `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`,
    kind,
    actorKind: 'system',
    actorUserId: null,
    agentKey: null,
    operationType: 'mail.message.send',
    riskLevel: 'L2',
    outcome: null,
    ruleCode: null,
    payloadHash: 'a'.repeat(64),
    policyVersion: 2,
    logicalActionId: 'email-1',
    ledgerId: null,
    reason: null,
    details: {},
    createdAt: `2026-11-14T10:${String(sequence % 60).padStart(2, '0')}:00.000Z`,
    ...fields,
  };
}

function ledger(status: LedgerEntryResponse['status'], lastError: string | null = null): LedgerEntryResponse {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    logicalActionId: 'email-1',
    idempotencyKey: 'k',
    operationType: 'mail.message.send',
    provider: 'gmail',
    agentKey: 'cmo',
    taskId: null,
    payload: {},
    payloadHash: 'a'.repeat(64),
    riskLevel: 'L2',
    policyVersion: 2,
    approvalId: '22222222-2222-4222-8222-222222222222',
    status,
    attemptCount: 1,
    leaseExpiresAt: null,
    remoteOperationId: null,
    result: null,
    costCents: null,
    lastError,
    reconciliationEvidence: null,
    createdAt: '2026-11-14T10:00:00.000Z',
    updatedAt: '2026-11-14T10:00:00.000Z',
  };
}

type Input = Pick<ApprovalDetailResponse, 'status' | 'expiredByTime' | 'expiresAt' | 'history' | 'ledger'>;
const base: Input = { status: 'PENDING', expiredByTime: false, expiresAt: null, history: [], ledger: null };
const requested = event('governor_decision', { outcome: 'REQUIRE_APPROVAL', ruleCode: 'APPROVAL_REQUIRED', actorKind: 'agent', agentKey: 'cmo' });
const approvedEvent = event('approval_approved', { actorKind: 'owner' });

describe('stati del consenso', () => {
  it('ogni stato del Governor ha nome e spiegazione', () => {
    expect([...APPROVAL_STATUSES]).toEqual([...GOVERNOR_APPROVAL_STATUSES]);
    for (const status of APPROVAL_STATUSES) expect(APPROVAL_STATUS[status].text).toBeTruthy();
  });

  it('rifiutata, scaduta e revocata dicono che non si riusano', () => {
    for (const status of ['REJECTED', 'EXPIRED', 'REVOKED'] as const) {
      expect(approvalSituation({ ...base, status }).text).toMatch(/non si riusa/i);
    }
  });
});

describe('situazione di una richiesta (solo dai dati dell’API)', () => {
  it('in attesa', () => {
    const situation = approvalSituation(base);
    expect(situation.key).toBe('pending');
    expect(situation.text).toMatch(/contenuto esatto/);
  });

  it('approvata non vuol dire eseguita', () => {
    const situation = approvalSituation({ ...base, status: 'APPROVED', expiresAt: '2026-11-16T10:00:00.000Z', history: [requested, approvedEvent] });
    expect(situation.key).toBe('approved-waiting');
    expect(situation.label).toBe('Approvata, non ancora eseguita');
    expect(situation.text).toMatch(/Approvata non vuol dire eseguita/);
    expect(situation.text).toMatch(/rivaluta/);
    expect(situation.tone).not.toBe('success');
  });

  it('approvata ma negata alla rivalutazione per l’arresto di emergenza: si legge dalla storia, con la regola', () => {
    const denied = event('governor_decision', { outcome: 'DENY', ruleCode: 'EMERGENCY_STOP', actorKind: 'agent', agentKey: 'cmo' });
    const situation = approvalSituation({ ...base, status: 'APPROVED', expiresAt: '2026-11-16T10:00:00.000Z', history: [requested, approvedEvent, denied] });
    expect(situation.key).toBe('approved-denied');
    expect(situation.ruleCode).toBe('EMERGENCY_STOP');
    expect(situation.text).toMatch(/arresto di emergenza/);
    expect(situation.text).toMatch(/non riparte da sola/);
    expect(situation.notice).toBe('error');
  });

  it('approvata ma negata per permesso mancante', () => {
    const denied = event('governor_decision', { outcome: 'DENY', ruleCode: 'CAPABILITY_MISSING' });
    const situation = approvalSituation({ ...base, status: 'APPROVED', history: [requested, approvedEvent, denied] });
    expect(situation.key).toBe('approved-denied');
    expect(situation.text).toMatch(/non ha il permesso/);
  });

  it('approvata ma il worker non aveva il fornitore', () => {
    const allowed = event('governor_decision', { outcome: 'ALLOW', ruleCode: 'ALLOWED_WITH_APPROVAL' });
    const missing = event('action_result', { details: { status: 'PROVIDER_NOT_REGISTERED' } });
    const situation = approvalSituation({ ...base, status: 'APPROVED', history: [requested, approvedEvent, allowed, missing] });
    expect(situation.key).toBe('approved-no-provider');
    expect(situation.text).toMatch(/fornitore non registrato/);
  });

  it('un rifiuto del Governor prima dell’approvazione non conta', () => {
    const earlier = event('governor_decision', { outcome: 'DENY', ruleCode: 'APPROVAL_PENDING' });
    expect(blockedAfterApproval([requested, earlier, approvedEvent])).toBeNull();
    expect(blockedAfterApproval([requested, earlier])).toBeNull();
  });

  it('approvata ma oltre la scadenza: lo dice l’API (expiredByTime), non l’interfaccia', () => {
    const situation = approvalSituation({ ...base, status: 'APPROVED', expiredByTime: true, expiresAt: '2026-11-10T10:00:00.000Z' });
    expect(situation.key).toBe('approved-past-expiry');
    expect(situation.text).toMatch(/non autorizza più nulla/);
    // Con la stessa data passata ma expiredByTime falso, l'interfaccia non ricalcola.
    expect(approvalSituation({ ...base, status: 'APPROVED', expiresAt: '2000-01-01T00:00:00.000Z' }).key).toBe('approved-waiting');
  });

  it('consumata con azione annullata: evidente, mai come un’esecuzione riuscita', () => {
    const situation = approvalSituation({ ...base, status: 'CONSUMED', ledger: ledger('CANCELLED', "Annullata prima dell'effetto: EMERGENCY_STOP") });
    expect(situation.key).toBe('consumed-cancelled');
    expect(situation.label).toBe('Usata, azione annullata senza effetto');
    expect(situation.text).toMatch(/NON è stata eseguita/);
    expect(situation.text).toMatch(/EMERGENCY_STOP/);
    expect(situation.tone).not.toBe('success');
    expect(situation.notice).toBe('error');
  });

  it('consumata con esito incerto rimanda al registro', () => {
    for (const status of ['UNKNOWN', 'RECONCILING'] as const) {
      const situation = approvalSituation({ ...base, status: 'CONSUMED', ledger: ledger(status) });
      expect(situation.key).toBe('consumed-uncertain');
      expect(situation.tone).toBe('danger');
      expect(situation.seeLedger).toBe(true);
      expect(situation.text).toMatch(/da chiarire/);
    }
  });

  it('consumata ed eseguita, fallita, in corso', () => {
    expect(approvalSituation({ ...base, status: 'CONSUMED', ledger: ledger('COMPLETED') })).toMatchObject({ key: 'consumed-completed', tone: 'success' });
    expect(approvalSituation({ ...base, status: 'CONSUMED', ledger: ledger('FAILED') }).key).toBe('consumed-failed');
    expect(approvalSituation({ ...base, status: 'CONSUMED', ledger: ledger('EXECUTING') }).key).toBe('consumed-running');
    expect(approvalSituation({ ...base, status: 'CONSUMED', ledger: null }).key).toBe('consumed-unknown');
  });
});

describe('elenco', () => {
  it('per un consenso usato non si finge di conoscere l’esito', () => {
    expect(approvalListState({ status: 'CONSUMED', expiredByTime: false }).label).toBe('Usata: esito nella scheda');
    expect(approvalListState({ status: 'APPROVED', expiredByTime: false }).label).toBe('Approvata, non ancora usata');
    expect(approvalListState({ status: 'APPROVED', expiredByTime: true }).label).toBe('Approvata, oltre la scadenza');
    expect(approvalListState({ status: 'PENDING', expiredByTime: false }).label).toBe('In attesa');
  });

  it('revoca solo di un consenso dato, non usato e non oltre la scadenza', () => {
    expect(canRevoke({ status: 'APPROVED', expiredByTime: false })).toBe(true);
    expect(canRevoke({ status: 'APPROVED', expiredByTime: true })).toBe(false);
    for (const status of ['PENDING', 'REJECTED', 'EXPIRED', 'REVOKED', 'CONSUMED'] as const) {
      expect(canRevoke({ status, expiredByTime: false }), status).toBe(false);
    }
  });

  it('filtro per stato e pagine; valori non ammessi e ricerca si ignorano', () => {
    const params = readApprovalParams({ stato: 'PENDING', pagina: '2', q: 'testo' });
    expect(params.q).toBe('');
    expect(apiListQuery(params, APPROVAL_FILTERS)).toBe('?limit=20&offset=20&status=PENDING');
    expect(readApprovalParams({ stato: 'pending' }).filters).toEqual({});
  });
});

describe('esito dopo decisione o revoca', () => {
  it('solo i valori noti: nessun testo dall’indirizzo', () => {
    expect(readApprovalOutcome('approvata')).toBe('approvata');
    expect(readApprovalOutcome(['cambiata', 'altro'])).toBe('cambiata');
    expect(readApprovalOutcome('<script>alert(1)</script>')).toBeNull();
    expect(readApprovalOutcome('toString')).toBeNull();
    expect(readApprovalOutcome(undefined)).toBeNull();
    expect(APPROVAL_OUTCOMES.approvata.text).toMatch(/non è ancora eseguita/);
  });

  it('i 409 dell’API diventano un esito in parole; altri codici restano errori del modulo', () => {
    expect(conflictOutcome('APPROVAL_VERSION_CONFLICT')).toBe('cambiata');
    expect(conflictOutcome('APPROVAL_HASH_MISMATCH')).toBe('impronta');
    expect(conflictOutcome('APPROVAL_STATE_CONFLICT')).toBe('non-decidibile');
    expect(conflictOutcome('APPROVAL_REASON_REQUIRED')).toBeNull();
    expect(conflictOutcome(undefined)).toBeNull();
    for (const key of ['cambiata', 'impronta', 'non-decidibile'] as const) {
      expect(APPROVAL_OUTCOMES[key].tone).toBe('error');
      expect(APPROVAL_OUTCOMES[key].text).toMatch(/(non è stata|nessuna decisione è stata) registrata/);
    }
  });
});

describe('contenuto esatto', () => {
  it('albero dei campi nell’ordine del payload, tipi distinti, annidati compresi', () => {
    expect(payloadTree({ b: 'testo', a: 2, c: true, d: null, e: [1, 'x'], f: { g: { h: '' } }, i: [], j: {} })).toEqual({
      kind: 'object',
      fields: [
        { key: 'b', value: { kind: 'text', value: 'testo' } },
        { key: 'a', value: { kind: 'number', value: '2' } },
        { key: 'c', value: { kind: 'boolean', value: 'true' } },
        { key: 'd', value: { kind: 'null' } },
        { key: 'e', value: { kind: 'list', items: [{ kind: 'number', value: '1' }, { kind: 'text', value: 'x' }] } },
        { key: 'f', value: { kind: 'object', fields: [{ key: 'g', value: { kind: 'object', fields: [{ key: 'h', value: { kind: 'text', value: '' } }] } }] } },
        { key: 'i', value: { kind: 'list', items: [] } },
        { key: 'j', value: { kind: 'object', fields: [] } },
      ],
    });
  });
});
