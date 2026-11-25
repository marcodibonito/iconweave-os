import { describe, expect, it } from 'vitest';
import type { PaymentMatchInstallmentView } from '@iconweave/contracts';
import { prepare } from './crm-forms';
import {
  chosenRates,
  manualMatchConfirmWarnings,
  manualMatchResidual,
  manualMatchRows,
  paymentMatchCancelSpec,
  paymentMatchConfirmSpec,
  paymentMatchDiscardSpec,
  paymentMatchFieldName,
} from './payment-match-forms';

const MOVE = '11111111-2222-4333-8444-555555555555';
const RATE_A = '66666666-7777-4888-9999-000000000001';
const RATE_B = '66666666-7777-4888-9999-000000000002';

const form = (entries: Array<[string, string]>): FormData => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};

describe('conferma di un abbinamento', () => {
  it('movimento, rate scelte e importi in formato italiano diventano le assegnazioni', () => {
    const result = prepare(
      paymentMatchConfirmSpec,
      form([
        ['movement', MOVE],
        ['rate', RATE_A],
        ['rate', RATE_B],
        [`item.${RATE_A}`, '1.000,50'],
        [`item.${RATE_B}`, '499,50'],
        ['note', 'Bonifico unico'],
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input).toEqual({
      allocations: [
        { bankTransactionId: MOVE, invoicePaymentId: RATE_A, amount: '1000.50' },
        { bankTransactionId: MOVE, invoicePaymentId: RATE_B, amount: '499.50' },
      ],
      note: 'Bonifico unico',
    });
  });

  it('nessuna rata scelta ⇒ errore sul campo delle rate', () => {
    const result = prepare(paymentMatchConfirmSpec, form([['movement', MOVE]]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.state.fieldErrors.rates).toBe('Scegli almeno una rata');
  });

  it('importo vuoto, malformato o a zero ⇒ errore accanto alla rata', () => {
    const cases: Array<[string, string]> = [
      ['', 'Indica l’importo'],
      ['12,345', 'Importo non valido: per esempio 120,50 (al massimo 2 decimali)'],
      ['0', 'L’importo deve essere maggiore di zero'],
    ];
    for (const [value, message] of cases) {
      const result = prepare(paymentMatchConfirmSpec, form([['movement', MOVE], ['rate', RATE_A], [`item.${RATE_A}`, value]]));
      expect(result.ok, value).toBe(false);
      if (result.ok) continue;
      expect(result.state.fieldErrors[`item.${RATE_A}`], value).toBe(message);
    }
  });

  it('caselle vuote non contano come rate', () => {
    expect(chosenRates(form([['rate', ''], ['rate', RATE_A]]))).toEqual([RATE_A]);
  });

  it('il campo dell’API torna sul campo del modulo', () => {
    const rates = [RATE_A, RATE_B];
    expect(paymentMatchFieldName('allocations.1.amount', rates)).toBe(`item.${RATE_B}`);
    expect(paymentMatchFieldName('allocations.0.invoicePaymentId', rates)).toBe('rates');
    expect(paymentMatchFieldName('allocations.5.amount', rates)).toBe('rates');
    expect(paymentMatchFieldName('note', rates)).toBe('note');
    expect(paymentMatchFieldName('allocations', rates)).toBe('rates');
  });
});

describe('scarto e annullamento', () => {
  it('lo scarto chiede il motivo', () => {
    const empty = prepare(paymentMatchDiscardSpec, form([['movement', MOVE], ['rate', RATE_A], ['reason', '']]));
    expect(empty.ok).toBe(false);
    const ok = prepare(paymentMatchDiscardSpec, form([['movement', MOVE], ['rate', RATE_A], ['reason', 'Non è questa fattura']]));
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.input).toEqual({ bankTransactionId: MOVE, invoicePaymentIds: [RATE_A], reason: 'Non è questa fattura' });
  });

  it('l’annullamento chiede il motivo', () => {
    const empty = prepare(paymentMatchCancelSpec, form([['reason', '   ']]));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.state.fieldErrors.reason).toBeDefined();
    expect(prepare(paymentMatchCancelSpec, form([['reason', 'Rata sbagliata']])).ok).toBe(true);
  });
});

const reconciliation = (over: Partial<{ allocated: string; allocatedCurrency: string | null; comparable: string | null }> = {}) => ({
  situation: 'unmatched' as const,
  allocated: '0.00',
  allocatedCurrency: null,
  comparable: null,
  matches: [],
  citations: [],
  ...over,
});

describe('abbinamento a mano', () => {
  it('residuo del movimento: importo senza segno meno l’abbinato, mai negativo', () => {
    expect(manualMatchResidual({ amount: '-89.90', originalAmount: null, originalCurrency: null, reconciliation: reconciliation() }, 'EUR')).toBe('89.90');
    expect(
      manualMatchResidual({ amount: '1500.00', originalAmount: null, originalCurrency: null, reconciliation: reconciliation({ allocated: '1000.00', allocatedCurrency: 'EUR', comparable: '1500.00' }) }, 'EUR'),
    ).toBe('500.00');
    expect(
      manualMatchResidual({ amount: '10.00', originalAmount: null, originalCurrency: null, reconciliation: reconciliation({ allocated: '12.00', allocatedCurrency: 'EUR', comparable: '10.00' }) }, 'EUR'),
    ).toBe('0.00');
  });

  it('un movimento PayPal convertito si confronta con l’importo d’origine nella valuta della rata', () => {
    expect(manualMatchResidual({ amount: '-27.12', originalAmount: '-29.00', originalCurrency: 'USD', reconciliation: reconciliation() }, 'USD')).toBe('29.00');
    expect(manualMatchResidual({ amount: '-27.12', originalAmount: '-29.00', originalCurrency: 'USD', reconciliation: reconciliation() }, 'EUR')).toBe('27.12');
  });

  it('le rate compatibili diventano righe con il residuo come massimo', () => {
    const installment: PaymentMatchInstallmentView = {
      installmentId: RATE_A,
      invoiceId: RATE_B,
      invoiceNumber: '12/2026',
      direction: 'issued',
      documentType: 'invoice',
      counterpartyId: null,
      counterpartyName: 'Cliente Dimostrativo Srl',
      amount: '100.00',
      currency: 'EUR',
      status: 'not_paid',
      paidOn: null,
      dueDate: '2026-10-31',
      issueDate: '2026-10-01',
      removed: false,
      documentMissing: false,
      documentReversed: false,
      allocated: '40.00',
      residual: '60.00',
      situation: 'paid_at_bank_not_in_fic',
      open: true,
      notOpenReasons: [],
    };
    const [row] = manualMatchRows([installment]);
    expect(row).toMatchObject({ id: RATE_A, max: '60.00', maxLabel: 'residuo', currency: 'EUR' });
    expect(row?.title).toContain('12/2026');
    expect(row?.detail).toContain('scade il');
    const [credit] = manualMatchRows([{ ...installment, documentType: 'credit_note', paidOn: '2026-10-02', dueDate: null }]);
    expect(credit?.title).toContain('Nota di credito');
    expect(credit?.detail).toContain('pagata in Fatture in Cloud');
    const [warned] = manualMatchRows([installment], { [RATE_A]: 'Attenzione: il movimento cita la fattura 38, non la 12/2026.' });
    expect(warned?.detail).toContain('scade il');
    expect(warned?.detail).toContain('Attenzione: il movimento cita la fattura 38');
  });

  it('gli avvisi delle rate scelte entrano nella conferma, quelli delle altre no', () => {
    const warnings = { [RATE_A]: 'Attenzione: uno.', [RATE_B]: 'Attenzione: due.' };
    expect(manualMatchConfirmWarnings([RATE_A], warnings)).toBe('Attenzione: uno.');
    expect(manualMatchConfirmWarnings([RATE_A, RATE_B], warnings)).toBe('Attenzione: uno. Attenzione: due.');
    expect(manualMatchConfirmWarnings(['altra'], warnings)).toBe('');
    expect(manualMatchConfirmWarnings([], {})).toBe('');
  });

  it('solo rate aperte: una rata pagata, stornata o di un documento sparito non diventa una riga', () => {
    const open: PaymentMatchInstallmentView = {
      installmentId: RATE_A,
      invoiceId: RATE_B,
      invoiceNumber: '13/2026',
      direction: 'issued',
      documentType: 'invoice',
      counterpartyId: null,
      counterpartyName: null,
      amount: '50.00',
      currency: 'EUR',
      status: 'not_paid',
      paidOn: null,
      dueDate: '2026-10-31',
      issueDate: '2026-10-01',
      removed: false,
      documentMissing: false,
      documentReversed: false,
      allocated: '0.00',
      residual: '50.00',
      situation: 'open',
      open: true,
      notOpenReasons: [],
    };
    const paid = { ...open, installmentId: 'pagata', status: 'paid' as const, open: false, notOpenReasons: ['INSTALLMENT_PAID_IN_FIC' as const] };
    const reversed = { ...open, installmentId: 'stornata', documentReversed: true, situation: null, open: false, notOpenReasons: ['DOCUMENT_REVERSED' as const] };
    const missing = { ...open, installmentId: 'sparita', documentMissing: true, situation: null, open: false, notOpenReasons: ['DOCUMENT_MISSING' as const] };
    expect(manualMatchRows([paid, open, reversed, missing]).map((row) => row.id)).toEqual([RATE_A]);
  });
});
