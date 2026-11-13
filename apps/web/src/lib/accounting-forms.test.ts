import { describe, expect, it } from 'vitest';
import {
  contractCreateSpec,
  contractStatusSpec,
  contractUpdateSpec,
  deadlineCloseSpec,
  deadlineCreateSpec,
  integerField,
  soldContractValue,
  splitSoldContract,
  subscriptionCancelSpec,
  subscriptionCreateSpec,
  subscriptionRenewSpec,
  subscriptionUpdateSpec,
  taxPaymentCreateSpec,
  taxPaymentDraftUpdateSpec,
  taxPaymentPaySpec,
  taxPaymentUpdateSpec,
} from './accounting-forms';
import { AMOUNT_MESSAGE, prepare } from './crm-forms';
import { FORM_SPECS } from './form-specs';

const CLIENT = '0b5c4c7e-2f7a-4f4e-9b6e-5a1d2c3b4a51';
const CONTRACT = '1c6d5d8f-3a8b-4a5f-8c7f-6b2e3d4c5b62';
const SUPPLIER = '2d7e6e9a-4b9c-4b6a-9d8a-7c3f4e5d6c73';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe('numeri scritti nei campi di testo', () => {
  it('cifre ⇒ numero; vuoto ⇒ valore indicato; altro testo resta per lo schema', () => {
    expect(integerField(form({ n: ' 30 ' }), 'n', null)).toBe(30);
    expect(integerField(form({ n: '' }), 'n', null)).toBeNull();
    expect(integerField(form({}), 'n', undefined)).toBeUndefined();
    expect(integerField(form({ n: 'trenta' }), 'n', null)).toBe('trenta');
  });
});

describe('contratti', () => {
  const base = { clientId: CLIENT, code: '2026-014', title: 'Gestionale', kind: 'recurring', status: 'draft' };

  it('bozza minima: importo in formato italiano, vuoti azzerati, valuta predefinita', () => {
    const result = prepare(contractCreateSpec, form({ ...base, totalAmount: '12.000,50', endsOn: '2027-11-30', renewalNoticeDays: '' }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.input.totalAmount).toBe('12000.50');
      expect(result.input).not.toHaveProperty('renewalNoticeDays');
      expect(result.input).not.toHaveProperty('proposalId');
      expect(result.input.autoRenew).toBe(false);
    }
  });

  it('cliente mancante ⇒ errore accanto al campo', () => {
    const result = prepare(contractCreateSpec, form({ ...base, clientId: '' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.clientId).toBeTruthy();
  });

  it('importo non valido ⇒ messaggio per chi scrive in italiano', () => {
    const result = prepare(contractCreateSpec, form({ ...base, totalAmount: '12,345' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.totalAmount).toBe(AMOUNT_MESSAGE);
  });

  it('preavviso non numerico ⇒ errore dello schema sul campo', () => {
    const result = prepare(contractCreateSpec, form({ ...base, renewalNoticeDays: 'tanti' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.renewalNoticeDays).toMatch(/numero intero/);
  });

  it('modifica: preavviso svuotato ⇒ null; offerta inviata solo se il campo c\'è', () => {
    const without = prepare(contractUpdateSpec, form({ code: 'X', title: 'T', kind: 'one_off', renewalNoticeDays: '' }));
    expect(without.ok && without.input.renewalNoticeDays).toBeNull();
    expect(without.ok && 'proposalId' in without.input).toBe(false);
    const withField = prepare(contractUpdateSpec, form({ code: 'X', title: 'T', kind: 'one_off', proposalId: '' }));
    // Vuoto: lo schema dei contratti (nell'API) lo trasforma in null e scollega l'offerta.
    expect(withField.ok && withField.input.proposalId).toBe('');
  });

  it('cambio di stato: data di firma solo se indicata', () => {
    const active = prepare(contractStatusSpec, form({ status: 'active', signedOn: '2026-11-10' }));
    expect(active.ok && active.input).toEqual({ status: 'active', signedOn: '2026-11-10' });
    const suspended = prepare(contractStatusSpec, form({ status: 'suspended' }));
    expect(suspended.ok && suspended.input).toEqual({ status: 'suspended' });
  });
});

describe('abbonamenti', () => {
  const data = { serviceName: 'Hosting', period: 'yearly', amount: '240', startsOn: '2026-01-01', autoRenew: 'on' };

  it('la scelta del contratto di un venduto porta cliente e contratto', () => {
    expect(splitSoldContract(soldContractValue(CLIENT, CONTRACT))).toEqual({ clientId: CLIENT, contractId: CONTRACT });
    expect(splitSoldContract('')).toEqual({ clientId: '', contractId: '' });
  });

  it('venduto: cliente e contratto dalla stessa scelta', () => {
    const result = prepare(subscriptionCreateSpec, form({ direction: 'sold', contractId: soldContractValue(CLIENT, CONTRACT), ...data }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input).toMatchObject({ direction: 'sold', clientId: CLIENT, contractId: CONTRACT, autoRenew: true });
  });

  it('venduto senza contratto ⇒ errore accanto al contratto', () => {
    const result = prepare(subscriptionCreateSpec, form({ direction: 'sold', contractId: '', ...data }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.contractId).toBeTruthy();
  });

  it('acquistato: fornitore obbligatorio, contratto facoltativo, prossimo rinnovo assente se vuoto', () => {
    const result = prepare(subscriptionCreateSpec, form({ direction: 'purchased', supplierId: SUPPLIER, contractId: '', nextRenewalOn: '', ...data }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.input).toMatchObject({ direction: 'purchased', supplierId: SUPPLIER });
      expect(result.input).not.toHaveProperty('nextRenewalOn');
    }
    const missing = prepare(subscriptionCreateSpec, form({ direction: 'purchased', supplierId: '', ...data }));
    expect(!missing.ok && missing.state.fieldErrors.supplierId).toBeTruthy();
  });

  it('modifica: il contratto si invia solo per gli acquistati', () => {
    const sold = prepare(subscriptionUpdateSpec, form({ direction: 'sold', ...data, nextRenewalOn: '2027-01-01' }));
    expect(sold.ok && 'contractId' in sold.input).toBe(false);
    const purchased = prepare(subscriptionUpdateSpec, form({ direction: 'purchased', ...data, contractId: '' }));
    expect(purchased.ok && purchased.input.contractId).toBe('');
  });

  it('rinnovo: evidenza obbligatoria, rinnovo corrente inviato', () => {
    const empty = prepare(subscriptionRenewSpec, form({ evidence: ' ', renewalOn: '2026-12-01' }));
    expect(!empty.ok && empty.state.fieldErrors.evidence).toBeTruthy();
    const ok = prepare(subscriptionRenewSpec, form({ evidence: 'Fattura 12', renewalOn: '2026-12-01' }));
    expect(ok.ok && ok.input).toEqual({ evidence: 'Fattura 12', renewalOn: '2026-12-01' });
  });

  it('disdetta: data facoltativa', () => {
    const today = prepare(subscriptionCancelSpec, form({ cancelledOn: '' }));
    expect(today.ok && today.input).toEqual({});
  });
});

describe('F24 e scadenze', () => {
  it('F24: anno come numero, importo in formato italiano', () => {
    const result = prepare(taxPaymentCreateSpec, form({ title: 'IVA ottobre', referenceYear: '2026', dueOn: '2026-11-16', amount: '1.840,00' }));
    expect(result.ok && result.input).toMatchObject({ referenceYear: 2026, amount: '1840.00' });
    const bad = prepare(taxPaymentCreateSpec, form({ title: 'IVA', referenceYear: '26', dueOn: '2026-11-16', amount: '1' }));
    expect(!bad.ok && bad.state.fieldErrors.referenceYear).toBeTruthy();
  });

  it('bozza da email: importo e scadenza vuoti restano da compilare (non si inviano), scritti si inviano', () => {
    const base = { title: 'F24 ricevuto per email', referenceYear: '2026', referencePeriod: '', currency: 'EUR', note: '' };
    const empty = prepare(taxPaymentDraftUpdateSpec, form({ ...base, amount: '', dueOn: '' }));
    expect(empty.ok).toBe(true);
    if (empty.ok) {
      expect(empty.input).not.toHaveProperty('amount');
      expect(empty.input).not.toHaveProperty('dueOn');
    }
    const filled = prepare(taxPaymentDraftUpdateSpec, form({ ...base, amount: '1.840,00', dueOn: '2026-12-16' }));
    expect(filled.ok && filled.input).toMatchObject({ amount: '1840.00', dueOn: '2026-12-16' });
    const bad = prepare(taxPaymentDraftUpdateSpec, form({ ...base, amount: '12,345', dueOn: '' }));
    expect(!bad.ok && bad.state.fieldErrors.amount).toBe(AMOUNT_MESSAGE);
  });

  it('il nome del PDF arrivato per email non si tocca: senza il campo nel modulo non si invia', () => {
    const values = { title: 'IVA', referenceYear: '2026', dueOn: '2026-12-16', amount: '10,00' };
    const result = prepare(taxPaymentUpdateSpec, form(values));
    expect(result.ok && result.input).not.toHaveProperty('documentRef');
    const draft = prepare(taxPaymentDraftUpdateSpec, form(values));
    expect(draft.ok && draft.input).not.toHaveProperty('documentRef');
    const manual = prepare(taxPaymentUpdateSpec, form({ ...values, documentRef: 'f24-ottobre.pdf' }));
    expect(manual.ok && manual.input).toMatchObject({ documentRef: 'f24-ottobre.pdf' });
  });

  it('pagamento senza quietanza ⇒ errore accanto al campo', () => {
    const result = prepare(taxPaymentPaySpec, form({ paidOn: '2026-11-13', receiptRef: '' }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.state.fieldErrors.receiptRef).toBeTruthy();
      expect(result.state.fieldErrors.paidOn).toBeUndefined();
    }
  });

  it('scadenza manuale: preavviso facoltativo', () => {
    const result = prepare(deadlineCreateSpec, form({ title: 'Rinnovo PEC', dueOn: '2027-01-10', noticeDays: '' }));
    expect(result.ok && result.input).toEqual({ title: 'Rinnovo PEC', dueOn: '2027-01-10' });
  });

  it('chiusura senza evidenza ⇒ errore accanto al campo', () => {
    const result = prepare(deadlineCloseSpec, form({ evidence: '' }));
    expect(!result.ok && result.state.fieldErrors.evidence).toBeTruthy();
  });

  it('ogni modulo nuovo è disponibile per nome al modulo nel browser', () => {
    for (const name of ['contractCreate', 'subscriptionRenew', 'taxPaymentPay', 'taxPaymentDraftUpdate', 'deadlineClose', 'clientCreate'] as const) {
      expect(FORM_SPECS[name]).toBeDefined();
    }
  });
});
