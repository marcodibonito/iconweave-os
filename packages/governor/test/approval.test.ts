import { payloadHash } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import {
  APPROVAL_STATUSES,
  APPROVAL_TRANSITIONS,
  APPROVAL_TTL_HOURS,
  APPROVAL_TTL_MS,
  type ApprovalSnapshot,
  type ApprovalStatus,
  approvalExpiresAt,
  canTransitionApproval,
  checkApproval,
  evaluate,
  type GovernorDecision,
  isFinalApprovalStatus,
  RULE_CODES,
} from '../src/index.js';
import { action, capability, cfo, input, NOW, ORG, payloads, permissive, policy } from './fixtures.js';

// Motore delle approvazioni, parte pura: stati, transizioni, durata e controllo del consenso nel Governor.
// ID dei test dal catalogo della baseline (sezione 27).

const rule = (decision: GovernorDecision) => [decision.outcome, decision.ruleCode];
const APPROVAL_ID = '00000000-0000-4000-8000-00000000a001';
const LEDGER_ID = '00000000-0000-4000-8000-00000000b001';

const email = (fields: Parameters<typeof action>[1] = {}) => action('mail.message.send', { approvalId: APPROVAL_ID, ...fields });

const snapshot = (fields: Partial<ApprovalSnapshot> = {}): ApprovalSnapshot => ({
  id: APPROVAL_ID,
  organizationId: ORG,
  logicalActionId: 'azione-mail.message.send',
  agentKey: 'cfo',
  operationType: 'mail.message.send',
  payloadHash: payloadHash(payloads['mail.message.send']),
  riskLevel: 'L2',
  status: 'APPROVED',
  expiresAt: new Date(NOW.getTime() + 3_600_000).toISOString(),
  consumedLedgerId: null,
  ...fields,
});

describe('stati e transizioni del consenso', () => {
  it('solo le transizioni decise: PENDING→APPROVED|REJECTED, APPROVED→CONSUMED|EXPIRED|REVOKED', () => {
    const allowed = APPROVAL_STATUSES.flatMap((from) =>
      APPROVAL_STATUSES.filter((to) => canTransitionApproval(from, to)).map((to) => `${from}→${to}`),
    );
    expect(allowed.sort()).toEqual(
      ['APPROVED→CONSUMED', 'APPROVED→EXPIRED', 'APPROVED→REVOKED', 'PENDING→APPROVED', 'PENDING→REJECTED'].sort(),
    );
  });

  it('REJECTED, EXPIRED, REVOKED e CONSUMED sono finali: non si riusano', () => {
    const finals = APPROVAL_STATUSES.filter(isFinalApprovalStatus);
    expect(finals.sort()).toEqual(['CONSUMED', 'EXPIRED', 'REJECTED', 'REVOKED']);
    for (const status of finals) expect(APPROVAL_TRANSITIONS[status]).toEqual([]);
  });

  it('PENDING non scade da solo: nessuna transizione PENDING→EXPIRED', () => {
    expect(canTransitionApproval('PENDING', 'EXPIRED')).toBe(false);
  });

  it('il consenso vale 48 ore dall\'approvazione (costante unica)', () => {
    expect(APPROVAL_TTL_HOURS).toBe(48);
    expect(APPROVAL_TTL_MS).toBe(48 * 3_600_000);
    expect(approvalExpiresAt(NOW).toISOString()).toBe('2026-11-15T08:00:00.000Z');
  });

  it('i codici del controllo stanno tutti nel catalogo delle regole del Governor', () => {
    for (const code of [
      'APPROVAL_NOT_APPLICABLE',
      'APPROVAL_NOT_FOUND',
      'APPROVAL_ACTION_MISMATCH',
      'APPROVAL_HASH_MISMATCH',
      'APPROVAL_PENDING',
      'APPROVAL_REJECTED',
      'APPROVAL_REVOKED',
      'APPROVAL_EXPIRED',
      'APPROVAL_CONSUMED',
      'ALLOWED_WITH_APPROVAL',
    ]) {
      expect(RULE_CODES).toContain(code);
    }
  });
});

describe('Governor con il consenso', () => {
  it('L2 con consenso valido ⇒ ALLOW (ALLOWED_WITH_APPROVAL), con la chiave di idempotenza', () => {
    const decision = evaluate(input({ action: email(), approval: snapshot() }));
    expect(rule(decision)).toEqual(['ALLOW', 'ALLOWED_WITH_APPROVAL']);
    expect(decision.level).toBe('L2');
    expect(decision.idempotencyKey).toMatch(/^[0-9a-f]{64}$/);
  });

  it('T01: L2 senza identificativo del consenso ⇒ REQUIRE_APPROVAL anche se un consenso approvato esiste', () => {
    const decision = evaluate(input({ action: action('mail.message.send'), approval: snapshot() }));
    expect(rule(decision)).toEqual(['REQUIRE_APPROVAL', 'APPROVAL_REQUIRED']);
  });

  it('T01: nessuna auto-approvazione: campi di consenso inventati nell\'azione o nel payload non contano', () => {
    const forged = { ...email(), approval: { status: 'APPROVED' } };
    expect(rule(evaluate(input({ action: forged })))).toEqual(['DENY', 'ATTRIBUTE_INVALID']);
    const inPayload = action('mail.message.send', {
      payload: { ...payloads['mail.message.send'], approvalId: APPROVAL_ID, approved: true } as never,
    });
    expect(rule(evaluate(input({ action: inPayload })))).toEqual(['REQUIRE_APPROVAL', 'APPROVAL_REQUIRED']);
    // l'identificativo senza il consenso caricato dal Gateway non basta
    expect(rule(evaluate(input({ action: email() })))).toEqual(['DENY', 'APPROVAL_NOT_FOUND']);
  });

  it('T02: hash modificato ⇒ DENY APPROVAL_HASH_MISMATCH', () => {
    const changed = email({ payload: { ...payloads['mail.message.send'], body: 'Testo cambiato' } as never });
    expect(rule(evaluate(input({ action: changed, approval: snapshot() })))).toEqual(['DENY', 'APPROVAL_HASH_MISMATCH']);
  });

  it.each<[ApprovalStatus, string]>([
    ['PENDING', 'APPROVAL_PENDING'],
    ['REJECTED', 'APPROVAL_REJECTED'],
    ['REVOKED', 'APPROVAL_REVOKED'],
    ['EXPIRED', 'APPROVAL_EXPIRED'],
    ['CONSUMED', 'APPROVAL_CONSUMED'],
  ])('T02: consenso %s ⇒ DENY %s', (status, code) => {
    const approval = snapshot({ status, ...(status === 'PENDING' || status === 'REJECTED' ? { expiresAt: null } : {}) });
    expect(rule(evaluate(input({ action: email(), approval })))).toEqual(['DENY', code]);
  });

  it('T02: consenso approvato ma oltre le 48 ore ⇒ DENY APPROVAL_EXPIRED, anche se non è ancora segnato EXPIRED', () => {
    const approval = snapshot({ expiresAt: approvalExpiresAt(new Date(NOW.getTime() - APPROVAL_TTL_MS)).toISOString() });
    expect(approval.expiresAt).toBe(NOW.toISOString());
    expect(rule(evaluate(input({ action: email(), approval })))).toEqual(['DENY', 'APPROVAL_EXPIRED']);
    const justBefore = snapshot({ expiresAt: new Date(NOW.getTime() + 1).toISOString() });
    expect(rule(evaluate(input({ action: email(), approval: justBefore })))).toEqual(['ALLOW', 'ALLOWED_WITH_APPROVAL']);
  });

  it('un consenso consumato vale solo per la prenotazione che l\'ha consumato (riconsegna, reclamo)', () => {
    const approval = snapshot({ status: 'CONSUMED', consumedLedgerId: LEDGER_ID });
    expect(rule(evaluate(input({ action: email(), approval, ledgerId: LEDGER_ID })))).toEqual(['ALLOW', 'ALLOWED_WITH_APPROVAL']);
    expect(rule(evaluate(input({ action: email(), approval })))).toEqual(['DENY', 'APPROVAL_CONSUMED']);
    const other = '00000000-0000-4000-8000-00000000b002';
    expect(rule(evaluate(input({ action: email(), approval, ledgerId: other })))).toEqual(['DENY', 'APPROVAL_CONSUMED']);
    expect(
      checkApproval({
        approval,
        approvalId: APPROVAL_ID,
        organizationId: ORG,
        logicalActionId: approval.logicalActionId,
        agentKey: 'cfo',
        operationType: 'mail.message.send',
        payloadHash: approval.payloadHash,
        level: 'L2',
        ledgerId: LEDGER_ID,
        now: NOW,
      }),
    ).toEqual({ ok: true, alreadyConsumed: true });
  });

  it.each<[string, Partial<ApprovalSnapshot>, string]>([
    ['un\'altra azienda', { organizationId: '00000000-0000-4000-8000-000000000002' }, 'APPROVAL_NOT_FOUND'],
    ['un altro identificativo', { id: '00000000-0000-4000-8000-00000000a002' }, 'APPROVAL_NOT_FOUND'],
    ['un\'altra azione logica', { logicalActionId: 'altra-azione' }, 'APPROVAL_ACTION_MISMATCH'],
    ['un altro agente', { agentKey: 'cmo' }, 'APPROVAL_ACTION_MISMATCH'],
    ['un\'altra operazione', { operationType: 'calendar.event.create' }, 'APPROVAL_ACTION_MISMATCH'],
    ['un livello diverso da L2', { riskLevel: 'L1' }, 'APPROVAL_ACTION_MISMATCH'],
  ])('consenso di %s ⇒ DENY %s', (_label, fields, code) => {
    expect(rule(evaluate(input({ action: email(), approval: snapshot(fields) })))).toEqual(['DENY', code]);
  });

  it('un consenso su un\'azione non L2 è rifiutato (APPROVAL_NOT_APPLICABLE)', () => {
    const l1 = action('calendar.event.create', { approvalId: APPROVAL_ID });
    expect(rule(evaluate(input({ action: l1, approval: snapshot({ operationType: 'calendar.event.create' }) })))).toEqual([
      'DENY',
      'APPROVAL_NOT_APPLICABLE',
    ]);
    const read = action('fic.issued_invoices.list', { approvalId: APPROVAL_ID });
    expect(rule(evaluate(input({ action: read })))).toEqual(['DENY', 'APPROVAL_NOT_APPLICABLE']);
  });

  it('L3 mai: nemmeno con un consenso «approvato» per quell\'azione', () => {
    const payment = action('payment.transfer.execute', { approvalId: APPROVAL_ID });
    const approval = snapshot({ operationType: 'payment.transfer.execute', riskLevel: 'L3' as never });
    expect(rule(evaluate(input({ action: payment, approval })))).toEqual(['DENY', 'LEVEL_L3_RESERVED']);
  });

  it('il consenso non scavalca il resto: arresto, capability mancante, sospesa o revocata ⇒ DENY con quella regola', () => {
    const approval = snapshot();
    expect(rule(evaluate(input({ action: email(), approval, emergencyStop: true })))).toEqual(['DENY', 'EMERGENCY_STOP']);
    expect(rule(evaluate(input({ action: email(), approval, policy: policy([]) })))).toEqual(['DENY', 'CAPABILITY_MISSING']);
    const suspended = policy([
      capability({ operationType: 'mail.message.send', suspension: { reason: 'Prova', at: NOW.toISOString() } }),
    ]);
    expect(rule(evaluate(input({ action: email(), approval, policy: suspended })))).toEqual(['DENY', 'CAPABILITY_SUSPENDED']);
    expect(rule(evaluate(input({ action: email(), approval, agent: { ...cfo, active: false } })))).toEqual(['DENY', 'AGENT_INACTIVE']);
    const expired = policy([capability({ operationType: 'mail.message.send', expiresAt: NOW.toISOString() })]);
    expect(rule(evaluate(input({ action: email(), approval, policy: expired })))).toEqual(['DENY', 'CAPABILITY_EXPIRED']);
  });

  it('deterministico: stessi dati ⇒ stessa decisione', () => {
    const approval = snapshot();
    expect(evaluate(input({ action: email(), approval }))).toEqual(evaluate(input({ action: email(), approval, policy: permissive() })));
  });
});
