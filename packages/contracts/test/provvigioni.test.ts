import { describe, expect, it } from 'vitest';
import {
  commissionAgreementCreateSchema,
  commissionAgreementIssues,
  commissionAgreementUpdateSchema,
  commissionListQuerySchema,
  commissionPaymentCreateSchema,
  commissionReviewCloseSchema,
  positiveAmountSchema,
  ratePercentSchema,
} from '../src/index.js';

const id = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';

describe('accordo provvigionale', () => {
  it('creazione: ambito con il suo oggetto, percentuale, valuta predefinita', () => {
    const parsed = commissionAgreementCreateSchema.parse({
      supplierId: id,
      scope: 'client_invoices',
      clientId: other,
      base: 'invoiced',
      ratePercent: ' 12.5 ',
      validFrom: '2026-01-01',
    });
    expect(parsed).toMatchObject({ ratePercent: '12.5', currency: 'EUR' });
  });

  it('percentuale e fisso insieme, oggetto sbagliato per l\'ambito, valore del contratto fuori ambito ⇒ problemi sul campo', () => {
    const result = commissionAgreementCreateSchema.safeParse({
      supplierId: id,
      scope: 'subscription',
      clientId: other,
      base: 'contract_value',
      ratePercent: '10',
      fixedAmount: '100',
      validFrom: '2026-02-01',
      validTo: '2026-01-31',
    });
    expect(result.success).toBe(false);
    const paths = result.error?.issues.map((issue) => issue.path.join('.')).sort();
    expect(paths).toEqual(['base', 'clientId', 'ratePercent', 'subscriptionId', 'validTo']);
  });

  it('i controlli di coerenza si riusano sui valori dopo una modifica', () => {
    expect(
      commissionAgreementIssues({ scope: 'contract', contractId: id, base: 'contract_value', fixedAmount: '500.00', validFrom: '2026-01-01' }),
    ).toEqual([]);
    expect(commissionAgreementUpdateSchema.safeParse({}).success).toBe(false);
    expect(commissionAgreementUpdateSchema.parse({ validTo: null })).toEqual({ validTo: null });
  });

  it('percentuale tra 0 escluso e 100 con al massimo due decimali; importo positivo', () => {
    expect(ratePercentSchema.safeParse('100').success).toBe(true);
    expect(ratePercentSchema.safeParse('0.01').success).toBe(true);
    for (const bad of ['0', '0.00', '100.01', '12.345', '-5', '1e1']) expect(ratePercentSchema.safeParse(bad).success).toBe(false);
    expect(positiveAmountSchema.safeParse('0.00').success).toBe(false);
    expect(positiveAmountSchema.safeParse('0.01').success).toBe(true);
  });
});

describe('maturato, esami e pagamenti', () => {
  it('elenco: filtro anomalie da testo, intervallo ordinato', () => {
    expect(commissionListQuerySchema.parse({ anomaly: 'true' })).toMatchObject({ anomaly: true, limit: 50, offset: 0 });
    expect(commissionListQuerySchema.safeParse({ from: '2026-02-01', to: '2026-01-01' }).success).toBe(false);
  });

  it('chiusura dell\'esame: storni con importi positivi, oppure nessun effetto con il motivo', () => {
    expect(commissionReviewCloseSchema.parse({ outcome: 'reversed', reversals: [{ commissionId: id, amount: '10.00' }] })).toMatchObject({
      outcome: 'reversed',
    });
    expect(commissionReviewCloseSchema.safeParse({ outcome: 'reversed', reversals: [] }).success).toBe(false);
    expect(commissionReviewCloseSchema.safeParse({ outcome: 'reversed', reversals: [{ commissionId: id, amount: '0' }] }).success).toBe(false);
    expect(commissionReviewCloseSchema.safeParse({ outcome: 'no_effect' }).success).toBe(false);
    expect(commissionReviewCloseSchema.safeParse({ outcome: 'no_effect', note: '   ' }).success).toBe(false);
    expect(commissionReviewCloseSchema.parse({ outcome: 'no_effect', note: ' Servizio senza provvigione ' })).toEqual({
      outcome: 'no_effect',
      note: 'Servizio senza provvigione',
    });
  });

  it('pagamento: prova obbligatoria, almeno una riga, importi positivi', () => {
    const base = { supplierId: id, paidOn: '2026-11-10', amount: '50.00', proofRef: 'CRO 123', items: [{ commissionId: other, amount: '50.00' }] };
    expect(commissionPaymentCreateSchema.parse(base)).toMatchObject({ currency: 'EUR', proofRef: 'CRO 123' });
    expect(commissionPaymentCreateSchema.safeParse({ ...base, proofRef: '  ' }).success).toBe(false);
    expect(commissionPaymentCreateSchema.safeParse({ ...base, items: [] }).success).toBe(false);
    expect(commissionPaymentCreateSchema.safeParse({ ...base, amount: '0' }).success).toBe(false);
  });
});
