import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import { bankAccountFicLinkSpec, ficPaymentCreateSpec } from './fic-payment-forms';
import { FORM_SPECS } from './form-specs';

const RATA = '00000000-0000-4000-8000-0000000000a1';
const CONTO = '00000000-0000-4000-8000-0000000000b1';
const ABBINAMENTO = '00000000-0000-4000-8000-0000000000c1';

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe('modulo della registrazione su Fatture in Cloud', () => {
  it('incasso a mano: rata, azione, data, conto e nota', () => {
    const prepared = prepare(ficPaymentCreateSpec, form({ invoicePaymentId: RATA, action: 'paid', paidOn: '2026-11-20', ficPaymentAccountId: CONTO, note: ' bonifico ' }));
    expect(prepared).toEqual({ ok: true, input: { invoicePaymentId: RATA, action: 'paid', paidOn: '2026-11-20', ficPaymentAccountId: CONTO, note: 'bonifico' } });
  });

  it('storno: data e conto non si mandano nemmeno se il modulo li avesse', () => {
    const prepared = prepare(ficPaymentCreateSpec, form({ invoicePaymentId: RATA, action: 'reversed', paidOn: '2026-11-20', ficPaymentAccountId: CONTO }));
    expect(prepared).toEqual({ ok: true, input: { invoicePaymentId: RATA, action: 'reversed' } });
  });

  it('dall’abbinamento: solo la rata e l’abbinamento', () => {
    const prepared = prepare(ficPaymentCreateSpec, form({ invoicePaymentId: RATA, action: 'paid', paymentMatchId: ABBINAMENTO }));
    expect(prepared).toEqual({ ok: true, input: { invoicePaymentId: RATA, action: 'paid', paymentMatchId: ABBINAMENTO } });
  });

  it('data malformata o azione sconosciuta ⇒ errore accanto al campo', () => {
    const bad = prepare(ficPaymentCreateSpec, form({ invoicePaymentId: RATA, action: 'paid', paidOn: '20/11/2026' }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.state.fieldErrors)).toContain('paidOn');
    const action = prepare(ficPaymentCreateSpec, form({ invoicePaymentId: RATA, action: 'annulla' }));
    expect(action.ok).toBe(false);
    if (!action.ok) expect(Object.keys(action.state.fieldErrors)).toContain('action');
  });

  it('nota oltre i 500 caratteri ⇒ errore sulla nota', () => {
    const prepared = prepare(ficPaymentCreateSpec, form({ invoicePaymentId: RATA, action: 'reversed', note: 'x'.repeat(501) }));
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) expect(Object.keys(prepared.state.fieldErrors)).toEqual(['note']);
  });

  it('collegamento del conto: scelta vuota ⇒ null, cioè collegamento tolto', () => {
    expect(prepare(bankAccountFicLinkSpec, form({ ficPaymentAccountId: CONTO }))).toEqual({ ok: true, input: { ficPaymentAccountId: CONTO } });
    expect(prepare(bankAccountFicLinkSpec, form({ ficPaymentAccountId: '' }))).toEqual({ ok: true, input: { ficPaymentAccountId: null } });
  });

  it('i due moduli sono registrati per nome', () => {
    expect(FORM_SPECS.ficPaymentCreate).toBe(ficPaymentCreateSpec);
    expect(FORM_SPECS.bankAccountFicLink).toBe(bankAccountFicLinkSpec);
  });
});
