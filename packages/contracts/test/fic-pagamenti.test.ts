import { describe, expect, it } from 'vitest';
import * as core from '../../core/src/fic-payment-rules.js';
import { OPERATIONS } from '../../core/src/operations.js';
import {
  type ApprovalEvaluation,
  FIC_DOCUMENT_GET_OPERATION,
  FIC_PAYMENT_ACCOUNTS_OPERATION,
  FIC_PAYMENT_ACTIONS,
  FIC_PAYMENT_BLOCKER_CODES,
  FIC_PAYMENT_OPERATIONS,
  FIC_PAYMENT_ORIGINS,
  FIC_RESOURCE,
  ficPaymentPayload,
  invoicePaymentUpdateCreateSchema,
  invoicePaymentUpdateListQuerySchema,
  invoicePaymentUpdateState,
  type InvoicePaymentUpdateStateInput,
  bankAccountFicLinkSchema,
} from '../src/index.js';

// Incassi, pagamenti e storni su Fatture in Cloud: copie delle costanti di core, payload, richieste e stato in
// parole-codice ricavato da consenso e registro.

const ID = '11111111-1111-4111-8111-111111111111';

describe('copie di core', () => {
  it('azioni, origini e blocchi uguali a quelli di core', () => {
    expect(FIC_PAYMENT_ACTIONS).toEqual(core.FIC_PAYMENT_ACTIONS);
    expect(FIC_PAYMENT_ORIGINS).toEqual(core.FIC_PAYMENT_ORIGINS);
    expect(FIC_PAYMENT_BLOCKER_CODES).toEqual(core.FIC_PAYMENT_BLOCKER_CODES);
  });

  it('le operazioni esistono nel registro con il livello atteso', () => {
    const byType = new Map(OPERATIONS.map((op) => [op.type, op]));
    expect(byType.get(FIC_PAYMENT_ACCOUNTS_OPERATION)?.baseLevel).toBe('L0');
    expect(byType.get(FIC_DOCUMENT_GET_OPERATION)?.baseLevel).toBe('L0');
    expect(byType.get(FIC_PAYMENT_OPERATIONS.issued)?.baseLevel).toBe('L2');
    expect(byType.get(FIC_PAYMENT_OPERATIONS.received)?.baseLevel).toBe('L2');
  });
});

describe('payload', () => {
  it('incasso con data e conto; storno senza; nessun altro campo', () => {
    const paid = ficPaymentPayload({
      documentId: '10',
      paymentId: '20',
      action: 'paid',
      amount: '122.00',
      dueDate: '2026-11-01',
      paidDate: '2026-10-20',
      paymentAccountId: '30',
    });
    expect(paid).toEqual({
      companyId: FIC_RESOURCE,
      documentId: '10',
      paymentId: '20',
      action: 'paid',
      amount: '122.00',
      dueDate: '2026-11-01',
      paidDate: '2026-10-20',
      paymentAccountId: '30',
    });
    const reversed = ficPaymentPayload({ documentId: '10', paymentId: '20', action: 'reversed', amount: '1.00', dueDate: null, paidDate: '2026-10-20', paymentAccountId: '30' });
    expect(Object.keys(reversed).sort()).toEqual(['action', 'amount', 'companyId', 'documentId', 'dueDate', 'paymentId']);
    expect(() => ficPaymentPayload({ documentId: '1', paymentId: '2', action: 'paid', amount: '1.00', dueDate: null, paidDate: null, paymentAccountId: '3' })).toThrow();
  });
});

describe('richieste', () => {
  it('dalla rata: azione obbligatoria, campi sconosciuti rifiutati', () => {
    expect(invoicePaymentUpdateCreateSchema.safeParse({ invoicePaymentId: ID, action: 'paid', paidOn: '2026-10-20', ficPaymentAccountId: ID }).success).toBe(true);
    expect(invoicePaymentUpdateCreateSchema.safeParse({ invoicePaymentId: ID }).success).toBe(false);
    expect(invoicePaymentUpdateCreateSchema.safeParse({ invoicePaymentId: ID, action: 'paid', amount: '1' }).success).toBe(false);
    expect(invoicePaymentUpdateCreateSchema.safeParse({ invoicePaymentId: ID, action: 'cancelled' }).success).toBe(false);
  });

  it('dall\'abbinamento: solo incasso o pagamento, data e conto dal movimento', () => {
    expect(invoicePaymentUpdateCreateSchema.safeParse({ invoicePaymentId: ID, action: 'paid', paymentMatchId: ID }).success).toBe(true);
    const reversed = invoicePaymentUpdateCreateSchema.safeParse({ invoicePaymentId: ID, action: 'reversed', paymentMatchId: ID });
    expect(reversed.success).toBe(false);
    expect(reversed.error?.issues[0]?.path).toEqual(['action']);
    const dated = invoicePaymentUpdateCreateSchema.safeParse({ invoicePaymentId: ID, action: 'paid', paymentMatchId: ID, paidOn: '2026-10-20' });
    expect(dated.error?.issues[0]?.path).toEqual(['paidOn']);
  });

  it('filtri dell\'elenco e collegamento del conto', () => {
    expect(invoicePaymentUpdateListQuerySchema.safeParse({ state: 'uncertain', invoiceId: ID }).success).toBe(true);
    expect(invoicePaymentUpdateListQuerySchema.safeParse({ state: 'qualunque' }).success).toBe(false);
    expect(bankAccountFicLinkSchema.safeParse({ ficPaymentAccountId: null }).success).toBe(true);
    expect(bankAccountFicLinkSchema.safeParse({ ficPaymentAccountId: 'x' }).success).toBe(false);
  });
});

const base: InvoicePaymentUpdateStateInput = {
  approvalStatus: 'PENDING',
  approvalQueued: false,
  expiredByTime: false,
  ledgerStatus: null,
  ledgerManual: false,
  ledgerError: null,
  lastEvaluation: null,
  lastRequeuedAt: null,
};
const evaluation = (over: Partial<ApprovalEvaluation>): ApprovalEvaluation => ({
  outcome: 'ALLOW',
  ruleCode: 'ALLOWED_WITH_APPROVAL',
  at: '2026-11-25T10:00:00.000Z',
  providerNotRegistered: false,
  ...over,
});
const state = (over: Partial<InvoicePaymentUpdateStateInput>) => invoicePaymentUpdateState({ ...base, ...over });

describe('stato della richiesta', () => {
  it('dal consenso: in attesa, in coda, rifiutata, scaduta, revocata', () => {
    expect(state({})).toMatchObject({ code: 'awaiting_approval', active: true, final: false });
    expect(state({ approvalQueued: true }).code).toBe('queued_for_review');
    expect(state({ approvalStatus: 'REJECTED' })).toMatchObject({ code: 'rejected', final: true, active: false });
    expect(state({ approvalStatus: 'EXPIRED' }).code).toBe('approval_expired');
    expect(state({ approvalStatus: 'APPROVED', expiredByTime: true })).toMatchObject({ code: 'approval_expired', active: false });
    expect(state({ approvalStatus: 'REVOKED' }).code).toBe('approval_revoked');
  });

  it('approvata: in coda; non registrata con il motivo (Governor, fornitore, condizione); rilanciata ⇒ di nuovo in coda', () => {
    expect(state({ approvalStatus: 'APPROVED' })).toMatchObject({ code: 'approved_queued', active: true });
    expect(state({ approvalStatus: 'APPROVED', lastEvaluation: evaluation({ outcome: 'DENY', ruleCode: 'EMERGENCY_STOP' }) })).toMatchObject({
      code: 'not_registered',
      reason: { code: 'EMERGENCY_STOP' },
    });
    expect(state({ approvalStatus: 'APPROVED', lastEvaluation: evaluation({ providerNotRegistered: true }) }).reason?.code).toBe('PROVIDER_NOT_REGISTERED');
    expect(
      state({
        approvalStatus: 'APPROVED',
        lastEvaluation: evaluation({ blockedBy: { code: 'FIC_PAYMENT_INSTALLMENT_NOT_OPEN', reason: 'Rata pagata' } }),
      }),
    ).toMatchObject({ code: 'not_registered', active: true, reason: { code: 'FIC_PAYMENT_INSTALLMENT_NOT_OPEN', text: 'Rata pagata' } });
    expect(
      state({
        approvalStatus: 'APPROVED',
        lastEvaluation: evaluation({ outcome: 'DENY', ruleCode: 'EMERGENCY_STOP' }),
        lastRequeuedAt: '2026-11-25T11:00:00.000Z',
      }).code,
    ).toBe('approved_queued');
  });

  it('dal registro: in scrittura, registrata, incerta, fallita, annullata, chiusure a mano', () => {
    const consumed = { approvalStatus: 'CONSUMED' as const };
    expect(state({ ...consumed }).code).toBe('writing');
    expect(state({ ...consumed, ledgerStatus: 'EXECUTING' }).code).toBe('writing');
    expect(state({ ...consumed, ledgerStatus: 'COMPLETED' })).toMatchObject({ code: 'registered', final: true, active: false });
    expect(state({ ...consumed, ledgerStatus: 'COMPLETED', ledgerManual: true }).code).toBe('registered_manual');
    expect(state({ ...consumed, ledgerStatus: 'UNKNOWN', ledgerError: 'NETWORK: rete' })).toMatchObject({
      code: 'uncertain',
      active: true,
      reason: { code: 'NETWORK' },
    });
    expect(state({ ...consumed, ledgerStatus: 'RECONCILING' }).code).toBe('uncertain');
    expect(state({ ...consumed, ledgerStatus: 'FAILED', ledgerError: 'FIC_DOCUMENT_CHANGED: rata cambiata' })).toMatchObject({
      code: 'failed',
      reason: { code: 'FIC_DOCUMENT_CHANGED' },
    });
    expect(state({ ...consumed, ledgerStatus: 'FAILED', ledgerManual: true }).code).toBe('not_registered_manual');
    expect(state({ ...consumed, ledgerStatus: 'CANCELLED' })).toMatchObject({ code: 'cancelled', final: true });
  });
});
