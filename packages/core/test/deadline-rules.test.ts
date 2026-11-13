import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonthsClamped,
  contractDeadline,
  DEFAULT_NOTICE_DAYS,
  deadlineState,
  firstRenewal,
  invoiceDeadlineTitle,
  invoiceDocumentLabel,
  invoicePaymentDeadline,
  nextRenewal,
  noticeFrom,
  romeDate,
  subscriptionDeadline,
  taxPaymentDeadline,
} from '../src/index.js';

// Regole dello scadenzario: funzioni pure, stessi dati ⇒ stesso risultato.

describe('date contabili', () => {
  it('somma di giorni anche a cavallo di mese e anno', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
  });

  it('somma di mesi: il giorno si ferma all\'ultimo del mese', () => {
    expect(addMonthsClamped('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsClamped('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonthsClamped('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonthsClamped('2026-11-15', 3)).toBe('2027-02-15');
    expect(addMonthsClamped('2026-02-28', 1, 31)).toBe('2026-03-31');
  });

  it('data odierna nel fuso Europe/Rome, non in UTC', () => {
    expect(romeDate(new Date('2026-11-13T22:59:59Z'))).toBe('2026-11-13');
    expect(romeDate(new Date('2026-11-13T23:00:00Z'))).toBe('2026-11-14');
    // ora legale: a fine giugno Roma è UTC+2
    expect(romeDate(new Date('2026-06-30T21:59:59Z'))).toBe('2026-06-30');
    expect(romeDate(new Date('2026-06-30T22:00:00Z'))).toBe('2026-07-01');
  });
});

describe('rinnovi degli abbonamenti', () => {
  it('primo rinnovo: un periodo dopo la decorrenza', () => {
    expect(firstRenewal('2026-01-15', 'monthly')).toBe('2026-02-15');
    expect(firstRenewal('2026-01-15', 'quarterly')).toBe('2026-04-15');
    expect(firstRenewal('2026-01-15', 'semiannual')).toBe('2026-07-15');
    expect(firstRenewal('2026-01-15', 'yearly')).toBe('2027-01-15');
  });

  it('mensile dal 31 gennaio: fine febbraio, poi di nuovo il 31', () => {
    expect(nextRenewal('2026-01-31', '2026-01-31', 'monthly')).toBe('2026-02-28');
    expect(nextRenewal('2026-01-31', '2026-02-28', 'monthly')).toBe('2026-03-31');
    expect(nextRenewal('2026-01-31', '2026-03-31', 'monthly')).toBe('2026-04-30');
    expect(nextRenewal('2026-01-31', '2026-04-30', 'monthly')).toBe('2026-05-31');
    expect(nextRenewal('2026-01-30', '2026-02-28', 'monthly')).toBe('2026-03-30');
  });

  it('annuale dal 29 febbraio: 28 febbraio negli anni non bisestili, 29 nei bisestili', () => {
    expect(firstRenewal('2024-02-29', 'yearly')).toBe('2025-02-28');
    expect(nextRenewal('2024-02-29', '2025-02-28', 'yearly')).toBe('2026-02-28');
    expect(nextRenewal('2024-02-29', '2027-02-28', 'yearly')).toBe('2028-02-29');
  });

  it('rinnovo spostato a mano fuori dal calendario della decorrenza: vale il giorno del rinnovo', () => {
    expect(nextRenewal('2026-01-15', '2026-03-20', 'monthly')).toBe('2026-04-20');
    expect(nextRenewal('2026-01-15', '2026-03-20', 'quarterly')).toBe('2026-06-20');
  });
});

describe('stato calcolato', () => {
  const open = (dueOn: string, noticeDays: number) => ({ status: 'open' as const, dueOn, noticeDays });

  it('aperta prima del preavviso, in scadenza dal preavviso fino al giorno stesso, poi scaduta', () => {
    expect(deadlineState(open('2026-12-31', 30), '2026-11-30')).toBe('open');
    expect(deadlineState(open('2026-12-31', 30), '2026-12-01')).toBe('due_soon');
    expect(deadlineState(open('2026-12-31', 30), '2026-12-31')).toBe('due_soon');
    expect(deadlineState(open('2026-12-31', 30), '2027-01-01')).toBe('overdue');
    expect(deadlineState(open('2026-12-31', 0), '2026-12-30')).toBe('open');
    expect(deadlineState(open('2026-12-31', 0), '2026-12-31')).toBe('due_soon');
  });

  it('chiusa e annullata non dipendono dalla data', () => {
    expect(deadlineState({ status: 'closed', dueOn: '2020-01-01', noticeDays: 7 }, '2026-11-13')).toBe('closed');
    expect(deadlineState({ status: 'cancelled', dueOn: '2020-01-01', noticeDays: 7 }, '2026-11-13')).toBe('cancelled');
  });

  it('inizio del preavviso', () => {
    expect(noticeFrom('2026-12-31', 30)).toBe('2026-12-01');
    expect(noticeFrom('2027-01-05', 7)).toBe('2026-12-29');
  });
});

describe('scadenze derivate dai record', () => {
  const contract = { code: 'C-1', title: 'Manutenzione', endsOn: '2027-06-30', renewalNoticeDays: null };

  it('preavvisi predefiniti in un solo punto', () => {
    expect(DEFAULT_NOTICE_DAYS).toEqual({
      contract: 30,
      subscription: 30,
      f24: 7,
      manual: 7,
      invoice_collection: 7,
      supplier_payment: 7,
    });
  });

  it('contratto: alla data di fine, se attivo o sospeso', () => {
    expect(contractDeadline({ ...contract, status: 'active' })).toEqual({
      dueOn: '2027-06-30',
      noticeDays: 30,
      title: 'Scadenza contratto C-1 · Manutenzione',
    });
    expect(contractDeadline({ ...contract, status: 'suspended', renewalNoticeDays: 90 })?.noticeDays).toBe(90);
    expect(contractDeadline({ ...contract, status: 'active', endsOn: null })).toBeNull();
    for (const status of ['draft', 'terminated', 'expired'] as const) {
      expect(contractDeadline({ ...contract, status })).toBeNull();
    }
  });

  it('abbonamento: al prossimo rinnovo, se attivo o sospeso', () => {
    const subscription = {
      direction: 'purchased' as const,
      serviceName: 'Fatture in Cloud',
      nextRenewalOn: '2027-01-31',
      renewalNoticeDays: null,
    };
    expect(subscriptionDeadline({ ...subscription, status: 'active' })).toEqual({
      dueOn: '2027-01-31',
      noticeDays: 30,
      title: 'Rinnovo abbonamento acquistato · Fatture in Cloud',
    });
    expect(subscriptionDeadline({ ...subscription, status: 'suspended', renewalNoticeDays: 60 })?.noticeDays).toBe(60);
    expect(subscriptionDeadline({ ...subscription, direction: 'sold', status: 'active' })?.title).toBe(
      'Rinnovo abbonamento venduto · Fatture in Cloud',
    );
    expect(subscriptionDeadline({ ...subscription, status: 'cancelled' })).toBeNull();
  });

  it('F24: alla scadenza, solo da pagare', () => {
    const tax = { title: 'IVA novembre', dueOn: '2026-12-16' };
    expect(taxPaymentDeadline({ ...tax, status: 'to_pay' })).toEqual({
      dueOn: '2026-12-16',
      noticeDays: 7,
      title: 'F24 · IVA novembre',
    });
    for (const status of ['draft', 'paid', 'cancelled'] as const) {
      expect(taxPaymentDeadline({ ...tax, status })).toBeNull();
    }
  });
});

describe('scadenze delle rate di fattura', () => {
  const base = { direction: 'issued' as const, documentType: 'invoice' as const, number: '12/A', counterparty: 'Rossi Srl' };
  const payment = { status: 'not_paid' as const, dueDate: '2026-12-31', paidOn: null, removed: false };

  it('rata da pagare di una fattura emessa ⇒ incasso alla data della rata, preavviso 7 giorni', () => {
    expect(invoicePaymentDeadline({ ...base, payment })).toEqual({
      action: 'open',
      kind: 'invoice_collection',
      target: { dueOn: '2026-12-31', noticeDays: 7, title: 'Incasso fattura 12/A · Rossi Srl' },
    });
  });

  it('rata da pagare di una fattura ricevuta ⇒ pagamento al fornitore', () => {
    expect(invoicePaymentDeadline({ ...base, direction: 'received', payment })).toEqual({
      action: 'open',
      kind: 'supplier_payment',
      target: { dueOn: '2026-12-31', noticeDays: 7, title: 'Pagamento fattura 12/A · Rossi Srl' },
    });
  });

  it('rata pagata ⇒ chiusura con la data del pagamento come evidenza', () => {
    expect(invoicePaymentDeadline({ ...base, payment: { ...payment, status: 'paid', paidOn: '2026-12-20' } })).toEqual({
      action: 'close',
      kind: 'invoice_collection',
      evidence: 'Pagata in Fatture in Cloud il 2026-12-20',
    });
  });

  it('rata stornata, rimossa o senza data, nota di credito ⇒ nessuna scadenza aperta', () => {
    const cancel = { action: 'cancel', kind: 'invoice_collection' };
    expect(invoicePaymentDeadline({ ...base, payment: { ...payment, status: 'reversed' } })).toEqual(cancel);
    expect(invoicePaymentDeadline({ ...base, payment: { ...payment, removed: true } })).toEqual(cancel);
    expect(invoicePaymentDeadline({ ...base, payment: { ...payment, dueDate: null } })).toEqual(cancel);
    expect(invoicePaymentDeadline({ ...base, documentType: 'credit_note', payment })).toEqual(cancel);
    // una rata pagata ma rimossa non chiude nulla: si annulla
    expect(
      invoicePaymentDeadline({ ...base, payment: { ...payment, status: 'paid', paidOn: '2026-12-20', removed: true } }),
    ).toEqual(cancel);
  });

  it('nome del documento: fattura o nota di credito, emessa o ricevuta', () => {
    expect(invoiceDocumentLabel('issued', 'invoice', '12/A')).toBe('Fattura emessa 12/A');
    expect(invoiceDocumentLabel('received', 'invoice', 'R-9')).toBe('Fattura ricevuta R-9');
    expect(invoiceDocumentLabel('issued', 'credit_note', '3/NC')).toBe('Nota di credito emessa 3/NC');
    expect(invoiceDocumentLabel('received', 'credit_note', 'NC-12')).toBe('Nota di credito ricevuta NC-12');
  });

  it('titolo: per le fatture resta quello di sempre (ripetibilità), per le note di credito non dice «fattura»', () => {
    expect(invoiceDeadlineTitle(base)).toBe('Incasso fattura 12/A · Rossi Srl');
    expect(invoiceDeadlineTitle({ ...base, direction: 'received' })).toBe('Pagamento fattura 12/A · Rossi Srl');
    expect(invoiceDeadlineTitle({ ...base, documentType: 'credit_note', number: '3/NC' })).toBe('Nota di credito emessa 3/NC · Rossi Srl');
    expect(invoiceDeadlineTitle({ ...base, direction: 'received', documentType: 'credit_note', number: 'NC-12' })).toBe(
      'Nota di credito ricevuta NC-12 · Rossi Srl',
    );
    expect(invoiceDeadlineTitle({ ...base, documentType: 'credit_note', counterparty: 'x'.repeat(500) }).length).toBe(200);
  });

  it('il titolo resta entro 200 caratteri anche con nomi lunghi', () => {
    const plan = invoicePaymentDeadline({ ...base, counterparty: 'x'.repeat(500), payment });
    expect(plan.action === 'open' && plan.target.title.length).toBe(200);
  });
});
