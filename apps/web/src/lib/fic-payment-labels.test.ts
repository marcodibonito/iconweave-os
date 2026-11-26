import {
  type FicPaymentAccountResponse,
  type FicWriteConnectionResponse,
  INVOICE_PAYMENT_UPDATE_STATES,
  type InvoicePaymentUpdateResponse,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  FIC_STATE_TONE,
  ficAccountLabel,
  ficAccountOptions,
  ficActionLabel,
  ficActionText,
  ficConfirmText,
  ficStateHint,
  ficUpdateHref,
  ficUpdateIdOf,
  ficWriteConnectionLines,
  latestUpdateByInstallment,
} from './fic-payment-labels';

const ID = '00000000-0000-4000-8000-0000000000a1';

function account(overrides: Partial<FicPaymentAccountResponse>): FicPaymentAccountResponse {
  return {
    id: ID,
    ficAccountId: '1',
    name: 'Banca',
    type: 'bank',
    ibanMasked: null,
    missingSince: null,
    seenAt: '2026-11-24T07:00:00.000Z',
    linkedBankAccountIds: [],
    proposedBankAccountIds: [],
    ...overrides,
  };
}

const connection: FicWriteConnectionResponse = {
  resource: 'fic:azienda-configurata',
  configured: 'unknown',
  configuredAt: null,
  permissions: [
    { operationType: 'fic.issued_invoice.payment.update', agentKey: 'cfo', allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: '' },
    { operationType: 'fic.received_invoice.payment.update', agentKey: 'cfo', allowed: true, ruleCode: 'REQUIRE_APPROVAL', reason: '' },
  ],
  ficAccounts: 0,
  linkedBankAccounts: 0,
  bankAccounts: 1,
};

describe('parole della registrazione su Fatture in Cloud', () => {
  it('azione secondo il verso: incasso per le emesse, pagamento per le ricevute, storno per entrambe', () => {
    expect(ficActionLabel('issued', 'paid')).toBe('Registra l’incasso');
    expect(ficActionLabel('received', 'paid')).toBe('Registra il pagamento');
    expect(ficActionLabel('received', 'reversed')).toBe('Segna stornata');
    expect(ficActionText('issued', 'paid')).toBe('Incasso');
    expect(ficActionText('issued', 'reversed')).toBe('Rata stornata');
  });

  it('ogni stato ha un tono', () => {
    for (const state of INVOICE_PAYMENT_UPDATE_STATES) expect(FIC_STATE_TONE[state]).toBeDefined();
  });

  it('l’esito incerto rimanda al registro, gli altri alla richiesta di consenso', () => {
    const uncertain = { state: { code: 'uncertain' as const, label: '', final: false, active: true, reason: null }, ledgerId: 'L1', approvalId: 'A1' };
    expect(ficUpdateHref(uncertain)).toBe('/impostazioni/registro/L1');
    expect(ficUpdateHref({ ...uncertain, state: { ...uncertain.state, code: 'awaiting_approval' } })).toBe('/approvazioni/A1');
    expect(ficStateHint(uncertain)).toContain('non si riscrive da sola');
    expect(ficStateHint({ ...uncertain, state: { ...uncertain.state, code: 'registered' } })).toBeNull();
  });

  it('conti: IBAN mascherato nel nome, quelli non più presenti fuori dalle scelte', () => {
    expect(ficAccountLabel(account({ ibanMasked: 'IT•• 4321' }))).toBe('Banca (IT•• 4321)');
    const options = ficAccountOptions([account({}), account({ id: 'x', name: 'Vecchio', missingSince: '2026-11-20T00:00:00.000Z' })]);
    expect(options).toEqual([{ value: ID, label: 'Banca' }]);
  });

  it('la conferma dice che adesso non cambia nulla e che si scrive dopo il consenso', () => {
    const paid = ficConfirmText({ direction: 'issued', action: 'paid', invoiceNumber: '42/2026', amount: '1220.00', currency: 'EUR', dueDate: '2026-11-30' });
    expect(paid.message).toContain('diventerà incassata');
    expect(paid.message).toContain('Adesso non cambia nulla');
    expect(paid.message).toContain('42/2026');
    expect(paid.confirmLabel).toBe('Prepara per il consenso');
    const fromMatch = ficConfirmText({ direction: 'received', action: 'paid', invoiceNumber: 'F1', amount: '10.00', currency: 'EUR', dueDate: null, fromMatch: true });
    expect(fromMatch.message).toContain('diventerà pagata, con la data e il conto del movimento abbinato');
    const reversed = ficConfirmText({ direction: 'issued', action: 'reversed', invoiceNumber: 'F2', amount: '10.00', currency: 'EUR', dueDate: null });
    expect(reversed.message).toContain('diventerà stornata');
  });

  it('l’ultima richiesta per rata è la più recente', () => {
    const older = { id: 'u1', invoicePaymentId: 'r1', createdAt: '2026-11-20T10:00:00.000Z' } as InvoicePaymentUpdateResponse;
    const newer = { id: 'u2', invoicePaymentId: 'r1', createdAt: '2026-11-21T10:00:00.000Z' } as InvoicePaymentUpdateResponse;
    const other = { id: 'u3', invoicePaymentId: 'r2', createdAt: '2026-11-19T10:00:00.000Z' } as InvoicePaymentUpdateResponse;
    const latest = latestUpdateByInstallment([newer, older, other]);
    expect(latest.get('r1')?.id).toBe('u2');
    expect(latest.get('r2')?.id).toBe('u3');
  });

  it('azione logica fic:payment:<id> ⇒ identificativo; altro ⇒ null', () => {
    expect(ficUpdateIdOf(`fic:payment:${ID}`)).toBe(ID);
    expect(ficUpdateIdOf(`mail:send:${ID}`)).toBeNull();
  });

  it('stato onesto: non ancora noto, permesso mancante su una operazione, nessun conto', () => {
    const lines = ficWriteConnectionLines(connection);
    expect(lines.map((line) => line.tone)).toEqual(['info', 'error', 'info']);
    expect(lines[0]?.text).toContain('FIC_WRITE_ACCESS_TOKEN');
    expect(lines[1]?.text).toContain('una delle due operazioni');
    const ready = ficWriteConnectionLines({
      ...connection,
      configured: 'yes',
      permissions: connection.permissions.map((permission) => ({ ...permission, allowed: true })),
      ficAccounts: 2,
      linkedBankAccounts: 1,
    });
    expect(ready.map((line) => line.tone)).toEqual(['success', 'success', 'success']);
    expect(ready[2]?.text).toBe('2 conti di pagamento in Fatture in Cloud; 1 di 1 conto collegato qui.');
    expect(ficWriteConnectionLines({ ...connection, configured: 'no' })[0]?.tone).toBe('error');
  });

  it('nessuna riga dello stato contiene un token o un IBAN', () => {
    for (const line of ficWriteConnectionLines(connection)) expect(line.text).not.toMatch(/IT\d{2}[A-Z]/);
  });
});
