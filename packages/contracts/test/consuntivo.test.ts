import { describe, expect, it } from 'vitest';
import {
  MAX_LIMIT,
  OUTCOME_BASIS_CODES,
  OUTCOME_BASIS_TEXT,
  OUTCOME_TASK_KEYS,
  outcomeBasis,
  opportunityOutcomeSummaryQuerySchema,
} from '../src/index.js';

// Consuntivo della trattativa e indicatori dell'anno: richiesta del riepilogo e base dei numeri.

describe('richiesta degli indicatori', () => {
  it('anno facoltativo tra 2000 e 2099, pagine con il tetto comune', () => {
    expect(opportunityOutcomeSummaryQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(opportunityOutcomeSummaryQuerySchema.parse({ year: '2026', limit: '25', offset: '25' })).toEqual({ year: 2026, limit: 25, offset: 25 });
    for (const year of ['1999', '2100', '26', 'abcd', '2026.0']) {
      const parsed = opportunityOutcomeSummaryQuerySchema.safeParse({ year });
      expect(parsed.success, year).toBe(false);
      expect(parsed.error?.issues[0]?.path).toEqual(['year']);
    }
    expect(opportunityOutcomeSummaryQuerySchema.safeParse({ limit: String(MAX_LIMIT + 1) }).success).toBe(false);
    expect(opportunityOutcomeSummaryQuerySchema.safeParse({ anno: '2026' }).success).toBe(false);
  });
});

describe('base dei numeri', () => {
  it('ogni codice ha il suo testo; il testo segue l’ordine dei codici, senza doppioni', () => {
    for (const code of OUTCOME_BASIS_CODES) expect(OUTCOME_BASIS_TEXT[code].length).toBeGreaterThan(10);
    const basis = outcomeBasis(['ACTUALS_NOT_TRACKED', 'MAIL_TRIAGE_EXCLUDED', 'ACTUALS_NOT_TRACKED']);
    expect(basis.codes).toEqual(['MAIL_TRIAGE_EXCLUDED', 'ACTUALS_NOT_TRACKED']);
    expect(basis.text).toBe(`${OUTCOME_BASIS_TEXT.MAIL_TRIAGE_EXCLUDED} ${OUTCOME_BASIS_TEXT.ACTUALS_NOT_TRACKED}`);
  });

  it('mai «ricavo» o «fatturato» come nome di un importo del consuntivo', () => {
    // La sola frase ammessa con «ricavo» è quella che dice che un'offerta non lo è.
    for (const [code, text] of Object.entries(OUTCOME_BASIS_TEXT)) {
      if (code === 'PROPOSAL_NOT_REVENUE') expect(text).toMatch(/non è un ricavo/);
      else expect(text).not.toMatch(/ricav|fatturat/i);
    }
  });

  it('compiti contati: i quattro sulla trattativa e la qualificazione del lead; lo smistamento della posta no', () => {
    expect(OUTCOME_TASK_KEYS).toEqual(['cmo.lead_qualification', 'cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review', 'ceo.offer_assessment']);
    expect(OUTCOME_TASK_KEYS).not.toContain('cmo.mail_triage');
  });
});
