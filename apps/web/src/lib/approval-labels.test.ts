import { APPROVAL_STATUSES, type ApprovalResponse, type AuditEventResponse } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { APPROVAL_STATUSES as GOVERNOR_APPROVAL_STATUSES } from '../../../../packages/governor/src/approval.js';
import {
  APPROVAL_OUTCOMES,
  APPROVAL_STATUS,
  approvalSituation,
  auditApprovalId,
  canRequeue,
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
    approvalId: null,
    reason: null,
    details: {},
    createdAt: `2026-11-14T10:${String(sequence % 60).padStart(2, '0')}:00.000Z`,
    ...fields,
  };
}

type Input = Parameters<typeof approvalSituation>[0];
const base: Input = { status: 'PENDING', expiredByTime: false, expiresAt: null, ledgerStatus: null, lastEvaluation: null, lastRequeuedAt: null };
const approved: Input = { ...base, status: 'APPROVED', expiresAt: '2026-11-16T10:00:00.000Z' };
const evaluation = (fields: Partial<NonNullable<ApprovalResponse['lastEvaluation']>> = {}): NonNullable<ApprovalResponse['lastEvaluation']> => ({
  outcome: 'DENY',
  ruleCode: 'EMERGENCY_STOP',
  at: '2026-11-14T10:05:00.000Z',
  providerNotRegistered: false,
  ...fields,
});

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

describe('situazione di una richiesta (solo dai dati dell’API, la stessa in elenco e scheda)', () => {
  it('in attesa', () => {
    const situation = approvalSituation(base);
    expect(situation.key).toBe('pending');
    expect(situation.text).toMatch(/contenuto esatto/);
  });

  it('approvata non vuol dire eseguita', () => {
    const situation = approvalSituation(approved);
    expect(situation.key).toBe('approved-waiting');
    expect(situation.label).toBe('Approvata, non ancora eseguita');
    expect(situation.text).toMatch(/Approvata non vuol dire eseguita/);
    expect(situation.text).toMatch(/rivaluta/);
    expect(situation.tone).not.toBe('success');
    expect(situation.reason).toBeUndefined();
  });

  it('approvata ma negata alla rivalutazione per l’arresto di emergenza: dalla rivalutazione dell’API, con la regola e il rimedio', () => {
    const situation = approvalSituation({ ...approved, lastEvaluation: evaluation() });
    expect(situation.key).toBe('approved-denied');
    expect(situation.label).toBe('Approvata, non partita');
    expect(situation.ruleCode).toBe('EMERGENCY_STOP');
    expect(situation.text).toMatch(/arresto di emergenza/);
    expect(situation.text).toMatch(/non riparte da sola/);
    expect(situation.text).toMatch(/Riprova l’esecuzione/);
    expect(situation.reason).toMatch(/arresto di emergenza/);
    expect(situation.notice).toBe('error');
  });

  it('approvata ma negata per permesso mancante', () => {
    const situation = approvalSituation({ ...approved, lastEvaluation: evaluation({ ruleCode: 'CAPABILITY_MISSING' }) });
    expect(situation.key).toBe('approved-denied');
    expect(situation.text).toMatch(/non ha il permesso/);
  });

  it('approvata ma il worker non aveva il fornitore', () => {
    const situation = approvalSituation({
      ...approved,
      lastEvaluation: evaluation({ outcome: 'ALLOW', ruleCode: 'ALLOWED_WITH_APPROVAL', providerNotRegistered: true }),
    });
    expect(situation.key).toBe('approved-no-provider');
    expect(situation.label).toBe('Approvata, non partita');
    expect(situation.text).toMatch(/fornitore non registrato/);
    expect(situation.reason).toMatch(/fornitore non registrato/);
  });

  it('approvata ma fermata da un controllo del dominio prima della prenotazione (destinatario non più in anagrafica)', () => {
    const reason = "Il record in anagrafica non ha più un indirizzo email: l'email non parte. Serve una nuova email.";
    const situation = approvalSituation({
      ...approved,
      lastEvaluation: evaluation({ outcome: 'ALLOW', ruleCode: 'ALLOWED_WITH_APPROVAL', blockedBy: { code: 'RECIPIENT_NOT_IN_REGISTRY', reason } }),
    });
    expect(situation.key).toBe('approved-blocked');
    expect(situation.label).toBe('Approvata, non partita');
    expect(situation.blockedCode).toBe('RECIPIENT_NOT_IN_REGISTRY');
    expect(situation.reason).toBe(reason);
    expect(situation.text).toMatch(/RECIPIENT_NOT_IN_REGISTRY/);
    expect(situation.text).toMatch(/Riprova l’esecuzione/);
    expect(situation.notice).toBe('error');
    expect(situation.ruleCode).toBeUndefined();
  });

  it('controllo del dominio senza motivo registrato: la frase del codice; codice sconosciuto detto per quello che è', () => {
    const known = approvalSituation({
      ...approved,
      lastEvaluation: evaluation({ outcome: 'ALLOW', ruleCode: 'ALLOWED_WITH_APPROVAL', blockedBy: { code: 'REMINDER_INSTALLMENTS_CHANGED', reason: '' } }),
    });
    expect(known.reason).toMatch(/rate del sollecito/);
    const unknown = approvalSituation({
      ...approved,
      lastEvaluation: evaluation({ outcome: 'ALLOW', ruleCode: 'ALLOWED_WITH_APPROVAL', blockedBy: { code: 'NUOVO_CONTROLLO', reason: '' } }),
    });
    expect(unknown.key).toBe('approved-blocked');
    expect(unknown.reason).toMatch(/vedi il codice/);
  });

  it('rilanciata dopo un controllo del dominio non soddisfatto: in coda finché non arriva una rivalutazione nuova', () => {
    const blockedBy = { code: 'RECIPIENT_NOT_IN_REGISTRY', reason: 'Indirizzo cambiato.' };
    const situation = approvalSituation({
      ...approved,
      lastEvaluation: evaluation({ outcome: 'ALLOW', ruleCode: 'ALLOWED_WITH_APPROVAL', blockedBy }),
      lastRequeuedAt: '2026-11-14T10:06:00.000Z',
    });
    expect(situation.key).toBe('approved-requeued');
    expect(situation.text).toMatch(/Indirizzo cambiato/);
  });

  it('dopo la preparazione di una email, la scheda dice che non è partita', () => {
    expect(readApprovalOutcome('email-preparata')).toBe('email-preparata');
    expect(APPROVAL_OUTCOMES['email-preparata'].text).toMatch(/Non è partita/);
    expect(APPROVAL_OUTCOMES['email-preparata'].text).toMatch(/testo esatto/);
  });

  it('rilanciata dopo il blocco: in coda, finché la rivalutazione nuova non arriva', () => {
    const blocked = { ...approved, lastEvaluation: evaluation() };
    const requeued = approvalSituation({ ...blocked, lastRequeuedAt: '2026-11-14T10:06:00.000Z' });
    expect(requeued.key).toBe('approved-requeued');
    expect(requeued.text).toMatch(/rivaluta/);
    expect(requeued.text).toMatch(/arresto di emergenza/);
    expect(requeued.notice).toBe('info');
    // rivalutata di nuovo dopo il rilancio e negata ancora: di nuovo «non partita»
    expect(
      approvalSituation({ ...blocked, lastEvaluation: evaluation({ at: '2026-11-14T10:07:00.000Z' }), lastRequeuedAt: '2026-11-14T10:06:00.000Z' }).key,
    ).toBe('approved-denied');
    // rilanciata prima di qualsiasi rivalutazione
    expect(approvalSituation({ ...approved, lastRequeuedAt: '2026-11-14T10:06:00.000Z' }).key).toBe('approved-requeued');
  });

  it('una rivalutazione che consente (azione ormai partita) non è un blocco', () => {
    expect(approvalSituation({ ...approved, lastEvaluation: evaluation({ outcome: 'ALLOW', ruleCode: 'ALLOWED_WITH_APPROVAL' }) }).key).toBe(
      'approved-waiting',
    );
  });

  it('approvata ma oltre la scadenza: lo dice l’API (expiredByTime), non l’interfaccia', () => {
    const situation = approvalSituation({ ...approved, expiredByTime: true, expiresAt: '2026-11-10T10:00:00.000Z', lastEvaluation: evaluation() });
    expect(situation.key).toBe('approved-past-expiry');
    expect(situation.text).toMatch(/non autorizza più nulla/);
    // Con la stessa data passata ma expiredByTime falso, l'interfaccia non ricalcola.
    expect(approvalSituation({ ...approved, expiresAt: '2000-01-01T00:00:00.000Z' }).key).toBe('approved-waiting');
  });

  it('consumata con azione annullata: evidente, mai come un’esecuzione riuscita; il motivo dalla riga del registro se c’è', () => {
    const consumed = { ...base, status: 'CONSUMED' as const, ledgerStatus: 'CANCELLED' as const };
    const situation = approvalSituation({ ...consumed, ledger: { lastError: "Annullata prima dell'effetto: EMERGENCY_STOP" } });
    expect(situation.key).toBe('consumed-cancelled');
    expect(situation.label).toBe('Usata, azione annullata senza effetto');
    expect(situation.text).toMatch(/NON è stata eseguita/);
    expect(situation.text).toMatch(/EMERGENCY_STOP/);
    expect(situation.tone).not.toBe('success');
    expect(situation.notice).toBe('error');
    // nell'elenco, senza la riga: stessa situazione e stessa etichetta
    expect(approvalSituation(consumed)).toMatchObject({ key: 'consumed-cancelled', label: 'Usata, azione annullata senza effetto' });
  });

  it('consumata con esito incerto rimanda al registro', () => {
    for (const ledgerStatus of ['UNKNOWN', 'RECONCILING'] as const) {
      const situation = approvalSituation({ ...base, status: 'CONSUMED', ledgerStatus });
      expect(situation.key).toBe('consumed-uncertain');
      expect(situation.tone).toBe('danger');
      expect(situation.seeLedger).toBe(true);
      expect(situation.text).toMatch(/da chiarire/);
    }
  });

  it('consumata ed eseguita, fallita, in corso, senza riga', () => {
    expect(approvalSituation({ ...base, status: 'CONSUMED', ledgerStatus: 'COMPLETED' })).toMatchObject({
      key: 'consumed-completed',
      label: 'Usata, azione eseguita',
      tone: 'success',
    });
    expect(approvalSituation({ ...base, status: 'CONSUMED', ledgerStatus: 'FAILED' }).key).toBe('consumed-failed');
    expect(approvalSituation({ ...base, status: 'CONSUMED', ledgerStatus: 'EXECUTING' }).key).toBe('consumed-running');
    expect(approvalSituation({ ...base, status: 'CONSUMED', ledgerStatus: 'PENDING' }).key).toBe('consumed-running');
    expect(approvalSituation({ ...base, status: 'CONSUMED', ledgerStatus: null }).key).toBe('consumed-unknown');
  });

  it('consumata con esito chiuso a mano dal proprietario: lo dice, non parla di conferma del servizio', () => {
    const manual = { outcome: 'occurred' as const, checked: 'x', remoteReference: 'r', duplicatePrevention: null, decidedBy: 'u', decidedAt: '2026-11-14T08:00:00.000Z' };
    const done = approvalSituation({ ...base, status: 'CONSUMED', ledgerStatus: 'COMPLETED', ledger: { lastError: null, reconciliation: { manual } } });
    expect(done).toMatchObject({ key: 'consumed-completed-manual', label: 'Usata, chiusa a mano come avvenuta', seeLedger: true });
    expect(done.text).toMatch(/a mano/);
    expect(done.text).not.toMatch(/il servizio esterno ha confermato/);
    const failed = approvalSituation({
      ...base,
      status: 'CONSUMED',
      ledgerStatus: 'FAILED',
      ledger: { lastError: 'MANUAL_RECONCILIATION', reconciliation: { manual: { ...manual, outcome: 'not_occurred', remoteReference: null, duplicatePrevention: 'd' } } },
    });
    expect(failed.key).toBe('consumed-failed-manual');
    // senza chiusura a mano, le parole di sempre
    expect(approvalSituation({ ...base, status: 'CONSUMED', ledgerStatus: 'COMPLETED', ledger: { lastError: null, reconciliation: { manual: null } } }).key).toBe(
      'consumed-completed',
    );
  });
});

describe('azioni sulla richiesta', () => {
  it('revoca solo di un consenso dato, non usato e non oltre la scadenza', () => {
    expect(canRevoke({ status: 'APPROVED', expiredByTime: false })).toBe(true);
    expect(canRevoke({ status: 'APPROVED', expiredByTime: true })).toBe(false);
    for (const status of ['PENDING', 'REJECTED', 'EXPIRED', 'REVOKED', 'CONSUMED'] as const) {
      expect(canRevoke({ status, expiredByTime: false }), status).toBe(false);
    }
  });

  it('«Riprova l’esecuzione» solo per un consenso dato, non scaduto e senza riga nel registro', () => {
    expect(canRequeue({ status: 'APPROVED', expiredByTime: false, ledgerStatus: null })).toBe(true);
    expect(canRequeue({ status: 'APPROVED', expiredByTime: true, ledgerStatus: null })).toBe(false);
    expect(canRequeue({ status: 'APPROVED', expiredByTime: false, ledgerStatus: 'COMPLETED' })).toBe(false);
    for (const status of ['PENDING', 'REJECTED', 'EXPIRED', 'REVOKED', 'CONSUMED'] as const) {
      expect(canRequeue({ status, expiredByTime: false, ledgerStatus: null }), status).toBe(false);
    }
  });

  it('filtro per stato e pagine; valori non ammessi e ricerca si ignorano', () => {
    const params = readApprovalParams({ stato: 'PENDING', pagina: '2', q: 'testo' });
    expect(params.q).toBe('');
    expect(apiListQuery(params, APPROVAL_FILTERS)).toBe('?limit=50&offset=50&status=PENDING');
    expect(readApprovalParams({ stato: 'pending' }).filters).toEqual({});
  });
});

describe('audit: rimando alla richiesta di consenso', () => {
  const id = '33333333-3333-4333-8333-333333333333';
  it('dal consenso collegato che l’API espone; in mancanza, dal dettaglio della decisione; mai un valore malformato', () => {
    expect(auditApprovalId(event('approval_approved', { approvalId: id }))).toBe(id);
    expect(auditApprovalId(event('governor_decision', { details: { approvalId: id } }))).toBe(id);
    expect(auditApprovalId(event('governor_decision', { details: { approvalId: '../../impostazioni' } }))).toBeNull();
    expect(auditApprovalId(event('policy_changed'))).toBeNull();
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

  it('rilancio: esito accodato (non eseguito) e rifiuto dell’API in parole', () => {
    expect(readApprovalOutcome('rilanciata')).toBe('rilanciata');
    expect(APPROVAL_OUTCOMES.rilanciata.tone).toBe('success');
    expect(APPROVAL_OUTCOMES.rilanciata.text).toMatch(/non è ancora eseguita/);
    expect(APPROVAL_OUTCOMES.rilanciata.text).toMatch(/rivaluta/);
    expect(conflictOutcome('APPROVAL_NOT_REQUEUEABLE')).toBe('non-rilanciabile');
    expect(APPROVAL_OUTCOMES['non-rilanciabile'].tone).toBe('error');
    expect(APPROVAL_OUTCOMES['non-rilanciabile'].text).toMatch(/non è stato registrato/);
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
