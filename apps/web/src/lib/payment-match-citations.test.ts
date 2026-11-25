import { describe, expect, it } from 'vitest';
import { CITED_INVOICE_STATES, PAYMENT_MATCH_EXCLUSION_REASONS, type PaymentMatchCitation } from '@iconweave/contracts';
import {
  CITED_INVOICE_STATE,
  citationNumber,
  citationSentences,
  citedNumbersText,
  exclusionsText,
  manualMatchWarningTexts,
  MATCH_EXCLUSION_REASON,
  toChooseLabel,
} from './payment-match-labels';

// La fattura citata nei dettagli (puntata 57, prompt 6): parole dell'interfaccia. Dati inventati.

const INVOICE_38 = '00000000-0000-4000-8000-000000000038';
const RATE_42 = '00000000-0000-4000-8000-000000000042';

const cited38: PaymentMatchCitation = {
  number: '38',
  year: null,
  strength: 'strong',
  invoices: [
    {
      invoiceId: INVOICE_38,
      invoiceNumber: '38',
      direction: 'issued',
      documentType: 'invoice',
      issueDate: '2026-08-01',
      counterpartyId: null,
      counterpartyName: 'Cliente Esempio Due Srl',
      state: 'paid_in_fic',
      counterpartyInMovement: true,
    },
  ],
};

describe('fatture citate nei dettagli: parole', () => {
  it('ogni motivo di esclusione e ogni stato hanno le parole', () => {
    for (const reason of PAYMENT_MATCH_EXCLUSION_REASONS) {
      expect(MATCH_EXCLUSION_REASON[reason].label).not.toBe('');
      expect(MATCH_EXCLUSION_REASON[reason].text).not.toBe('');
    }
    for (const state of CITED_INVOICE_STATES) expect(CITED_INVOICE_STATE[state]).not.toBe('');
  });

  it('numero con o senza anno, elenco «Fatture citate nei dettagli: …»', () => {
    expect(citationNumber({ number: '38', year: null })).toBe('38');
    expect(citationNumber({ number: '38', year: 2026 })).toBe('38/2026');
    expect(citedNumbersText([])).toBeNull();
    expect(citedNumbersText([{ number: '38', year: null }])).toBe('Fattura citata nei dettagli: 38');
    expect(citedNumbersText([{ number: '38', year: 2026 }, { number: '39', year: 2026 }])).toBe('Fatture citate nei dettagli: 38/2026, 39/2026');
  });

  it('proposte escluse per motivo: niente se zero, altrimenti il conteggio in parole', () => {
    expect(exclusionsText({ CITES_OTHER_INVOICE: 0, BEFORE_ISSUE_DATE: 0 })).toBeNull();
    const one = exclusionsText({ CITES_OTHER_INVOICE: 1, BEFORE_ISSUE_DATE: 0 });
    expect(one).toContain('Una proposta con lo stesso importo non è nata');
    expect(one).toContain('un’altra fattura');
    expect(one).not.toContain('emissione');
    const many = exclusionsText({ CITES_OTHER_INVOICE: 2, BEFORE_ISSUE_DATE: 3 });
    expect(many).toContain('5 proposte');
    expect(many).toContain('2 perché');
    expect(many).toContain('3 perché');
    expect(many).toContain('a mano');
  });

  it('la scheda del movimento del 4/9: paga la 38, già chiusa', () => {
    const [sentence] = citationSentences([cited38], true);
    expect(sentence?.before).toBe('Paga ');
    expect(sentence?.link).toEqual({ href: `/fatture/${INVOICE_38}`, label: 'la fattura 38' });
    expect(sentence?.after).toContain('Cliente Esempio Due Srl');
    expect(sentence?.after).toContain('già chiusa in Fatture in Cloud');
  });

  it('citazione non trovata: forte ⇒ da controllare; debole ⇒ probabilmente non è una fattura', () => {
    const [strong] = citationSentences([{ number: '77', year: null, strength: 'strong', invoices: [] }], true);
    expect(strong?.link).toBeNull();
    expect(strong?.before).toContain('non risulta tra le fatture emesse');
    expect(strong?.before).toContain('«da scegliere»');
    const [weak] = citationSentences([{ number: '123456', year: null, strength: 'weak', invoices: [] }], false);
    expect(weak?.before).toContain('probabilmente non è un numero di fattura');
    expect(weak?.before).toContain('ricevuta');
    const [maybe] = citationSentences([{ ...cited38, strength: 'weak' }], true);
    expect(maybe?.before).toBe('Forse paga ');
  });

  it('due fatture con lo stesso numero: dice quale controparte non compare nel movimento', () => {
    const other = { ...cited38.invoices[0]!, invoiceId: '00000000-0000-4000-8000-000000000039', counterpartyName: 'Altro Cliente Srl', counterpartyInMovement: false };
    const sentences = citationSentences([{ ...cited38, invoices: [cited38.invoices[0]!, other] }], true);
    expect(sentences).toHaveLength(2);
    expect(sentences[0]?.after).not.toContain('non compare');
    expect(sentences[1]?.after).toContain('non compare nel movimento');
  });

  it('abbinamento a mano: gli avvisi della 42 in parole, solo per le rate che li hanno', () => {
    const texts = manualMatchWarningTexts(
      [
        { installmentId: RATE_42, invoiceNumber: '42', issueDate: '2026-11-02' },
        { installmentId: 'altra', invoiceNumber: '7', issueDate: null },
      ],
      { [RATE_42]: ['CITES_OTHER_INVOICE', 'BEFORE_ISSUE_DATE'] },
      [cited38],
      '2026-09-04',
    );
    expect(Object.keys(texts)).toEqual([RATE_42]);
    expect(texts[RATE_42]).toContain('cita la fattura 38, non la 42');
    expect(texts[RATE_42]).toContain('precedente all’emissione della fattura 42');
    const unnamed = manualMatchWarningTexts([{ installmentId: RATE_42, invoiceNumber: '42', issueDate: null }], { [RATE_42]: ['CITES_OTHER_INVOICE'] }, [], '2026-09-04');
    expect(unnamed[RATE_42]).toContain('un’altra fattura');
  });

  it('«da scegliere» dice il perché quando la fattura citata non risulta', () => {
    expect(toChooseLabel(['CITED_INVOICE_NOT_FOUND'])).toContain('non risulta');
    expect(toChooseLabel(['AMBIGUOUS', 'CITED_INVOICE_NOT_FOUND'])).toContain('in più proposte');
    expect(toChooseLabel(['AMBIGUOUS'])).toContain('in più proposte');
  });
});
