import { describe, expect, it } from 'vitest';
import { bankAccountCreateSpec, bankAccountUpdateSpec } from './bank-forms';
import { prepare } from './crm-forms';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe('modulo dei conti bancari', () => {
  it('nuovo conto: nome e IBAN come scritti, stato dalla scelta', () => {
    const result = prepare(bankAccountCreateSpec, form({ name: 'Conto principale', iban: 'it60 x054 2811 1010 0000 0123 456', active: 'false' }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input).toEqual({ name: 'Conto principale', iban: 'it60 x054 2811 1010 0000 0123 456', active: false });
  });

  it('nuovo conto senza nome ⇒ errore sul campo', () => {
    const result = prepare(bankAccountCreateSpec, form({ name: ' ', iban: 'IT60X0542811101000000123456' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.name).toBeDefined();
  });

  it('modifica con l’IBAN bloccato: il campo non c’è e non si manda', () => {
    const result = prepare(bankAccountUpdateSpec, form({ name: 'Conto spese', active: 'true' }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input).toEqual({ name: 'Conto spese', active: true });
  });

  it('modifica con l’IBAN libero: si manda', () => {
    const result = prepare(bankAccountUpdateSpec, form({ name: 'Conto spese', iban: 'IT02L1234512345123456789012' }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input).toEqual({ name: 'Conto spese', iban: 'IT02L1234512345123456789012' });
  });

  it('nuovo conto PayPal: tipo, niente IBAN, identificativo vuoto ⇒ null', () => {
    const result = prepare(bankAccountCreateSpec, form({ kind: 'paypal', name: 'PayPal aziendale', iban: '', providerAccountRef: '', active: 'true' }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input).toEqual({ kind: 'paypal', name: 'PayPal aziendale', providerAccountRef: null, active: true });
  });

  it('nuovo conto PayPal con l’identificativo del commerciante', () => {
    const result = prepare(bankAccountCreateSpec, form({ kind: 'paypal', name: 'PayPal', providerAccountRef: 'abc123def' }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input).toEqual({ kind: 'paypal', name: 'PayPal', providerAccountRef: 'abc123def' });
  });

  it('identificativo con un’email ⇒ errore sul campo', () => {
    const result = prepare(bankAccountCreateSpec, form({ kind: 'paypal', name: 'PayPal', providerAccountRef: 'nome@esempio.it' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.providerAccountRef).toBeDefined();
  });

  it('modifica di un conto PayPal: identificativo tolto ⇒ null', () => {
    const result = prepare(bankAccountUpdateSpec, form({ name: 'PayPal', providerAccountRef: '' }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input).toEqual({ name: 'PayPal', providerAccountRef: null });
  });
});
