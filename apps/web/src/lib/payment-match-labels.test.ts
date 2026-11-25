import { describe, expect, it } from 'vitest';
import {
  INSTALLMENT_CLOSED_REASONS,
  INSTALLMENT_MATCH_SITUATIONS,
  INSTALLMENT_NOT_OPEN_REASONS,
  MOVEMENT_MATCH_SITUATIONS,
  PAYMENT_MATCH_INVALID_REASONS,
  PAYMENT_MATCH_SCORE_REASONS,
  PAYMENT_MATCH_STATUSES,
} from '@iconweave/contracts';
import {
  INSTALLMENT_CLOSED,
  INSTALLMENT_SITUATION,
  INSTALLMENT_SITUATIONS_TO_REVIEW,
  MATCH_INVALID_REASON,
  MATCH_NOTE,
  MATCH_OUTCOMES,
  MATCH_SCORE_REASON,
  MATCH_STATUS,
  matchConflictEsito,
  matchInvalidText,
  matchOutcome,
  matchWhy,
  installmentNotOpenText,
  invoiceMatchNote,
  installmentOutsideLabel,
  MOVEMENT_SITUATION,
  OPEN_INSTALLMENT_RULE,
  reviewSituation,
} from './payment-match-labels';

describe('etichette della riconciliazione', () => {
  it('ogni codice dell’API ha le sue parole', () => {
    for (const status of PAYMENT_MATCH_STATUSES) expect(MATCH_STATUS[status].label).not.toBe('');
    for (const situation of INSTALLMENT_MATCH_SITUATIONS) expect(INSTALLMENT_SITUATION[situation].text).not.toBe('');
    for (const situation of MOVEMENT_MATCH_SITUATIONS) expect(MOVEMENT_SITUATION[situation].label).not.toBe('');
    for (const reason of PAYMENT_MATCH_SCORE_REASONS) expect(MATCH_SCORE_REASON[reason]).not.toBe('');
    for (const reason of PAYMENT_MATCH_INVALID_REASONS) expect(MATCH_INVALID_REASON[reason]).not.toBe('');
  });

  it('la nota dice che il codice propone e non scrive su Fatture in Cloud', () => {
    expect(MATCH_NOTE).toContain('Non ne conferma nessuno da solo');
    expect(MATCH_NOTE).toContain('Nessuna scrittura su Fatture in Cloud');
  });

  it('i motivi del 422 diventano una frase; quelli sconosciuti si ignorano', () => {
    expect(matchInvalidText({ reasons: ['MOVEMENT_IS_FEE', 'SCONOSCIUTO'] })).toBe('Non si possono abbinare: una commissione non paga una fattura.');
    expect(matchInvalidText({ reasons: ['SCONOSCIUTO'] })).toBeNull();
    expect(matchInvalidText(null)).toBeNull();
    expect(matchInvalidText({ reasons: 'MOVEMENT_IS_FEE' })).toBeNull();
  });

  it('perché la proposta: distanza, motivi, combinazione', () => {
    expect(matchWhy({ daysApart: 0, scoreReasons: ['SAME_DAY', 'NAME_MATCH'], kind: 'single', lines: [] })).toBe('stesso giorno; la controparte ha lo stesso nome');
    expect(matchWhy({ daysApart: 1, scoreReasons: [], kind: 'single', lines: [] })).toBe('a 1 giorno di distanza');
    const lines = [{}, {}] as Parameters<typeof matchWhy>[0]['lines'];
    expect(matchWhy({ daysApart: 16, scoreReasons: ['INVOICE_NUMBER'], kind: 'combination', lines })).toBe(
      'a 16 giorni di distanza; la causale o il riferimento citano il numero della fattura; 2 rate della stessa controparte con la stessa somma',
    );
  });

  it('esiti: solo valori noti; conflitti e assenze ricaricano la pagina', () => {
    expect(matchOutcome('abbinato')).toBe(MATCH_OUTCOMES.abbinato);
    expect(matchOutcome('constructor')).toBeUndefined();
    expect(matchOutcome('qualunque')).toBeUndefined();
    expect(matchOutcome(undefined)).toBeUndefined();
    expect(matchConflictEsito(409, 'PAYMENT_MATCH_CONFLICT')).toBe('in-conflitto');
    expect(matchConflictEsito(409, 'PAYMENT_MATCH_RESIDUAL_EXCEEDED')).toBe('in-conflitto');
    expect(matchConflictEsito(404, undefined)).toBe('non-trovato');
    expect(matchConflictEsito(422, 'PAYMENT_MATCH_INVALID')).toBeNull();
  });

  it('«Da guardare»: solo la rata pagata in banca e non in Fatture in Cloud', () => {
    expect(INSTALLMENT_SITUATIONS_TO_REVIEW).toEqual(['paid_at_bank_not_in_fic']);
    expect(reviewSituation('paid_at_bank_not_in_fic')).toBe('paid_at_bank_not_in_fic');
    expect(reviewSituation('paid_in_fic_without_movement')).toBe('paid_at_bank_not_in_fic');
    expect(reviewSituation('open')).toBe('paid_at_bank_not_in_fic');
    expect(reviewSituation(undefined)).toBe('paid_at_bank_not_in_fic');
  });

  it('la rata pagata in Fatture in Cloud è chiusa, non da riconciliare', () => {
    expect(INSTALLMENT_SITUATION.paid_in_fic_without_movement.label).toBe('Chiusa in Fatture in Cloud');
    expect(INSTALLMENT_SITUATION.paid_in_fic_without_movement.tone).toBe('neutral');
    for (const reason of INSTALLMENT_CLOSED_REASONS) expect(INSTALLMENT_CLOSED[reason].label).not.toBe('');
    expect(INSTALLMENT_CLOSED.INSTALLMENT_PAID_IN_FIC.label).toContain('non da riconciliare');
  });

  it('la regola delle rate aperte è detta nelle note', () => {
    expect(OPEN_INSTALLMENT_RULE).toContain('Si abbinano solo le rate ancora aperte');
    expect(OPEN_INSTALLMENT_RULE).toContain('stornato per intero');
    expect(MATCH_NOTE).toContain('già pagate in Fatture in Cloud');
  });

  it('perché una rata non si abbina, in parole', () => {
    for (const reason of INSTALLMENT_NOT_OPEN_REASONS) expect(installmentNotOpenText([reason])).toContain(MATCH_INVALID_REASON[reason]);
    expect(installmentNotOpenText([])).toBeNull();
    expect(installmentNotOpenText(['INSTALLMENT_PAID_IN_FIC'])).toBe(
      'Non si abbina: la rata è già pagata in Fatture in Cloud: è chiusa, non da riconciliare.',
    );
    expect(installmentNotOpenText(['DOCUMENT_REVERSED', 'INSTALLMENT_PAID_IN_FIC'])).toContain('; ');
    expect(installmentOutsideLabel(['DOCUMENT_REVERSED'])).toBe('Documento stornato');
    expect(installmentOutsideLabel(['INSTALLMENT_REVERSED'])).toBe('Documento stornato');
    expect(installmentOutsideLabel(['DOCUMENT_MISSING'])).toBe('Non più in Fatture in Cloud');
    expect(installmentOutsideLabel(['INSTALLMENT_REMOVED'])).toBe('Rata rimossa');
    expect(installmentOutsideLabel([])).toBe('Fuori dai calcoli');
  });

  it('scheda della fattura: perché le rate non si abbinano', () => {
    const base = { documentReversed: false, documentMissing: false, openCount: 1, paidCount: 0 };
    expect(invoiceMatchNote(base)).toBeNull();
    expect(invoiceMatchNote({ ...base, documentReversed: true, documentMissing: true })).toContain('stornato');
    expect(invoiceMatchNote({ ...base, documentMissing: true })).toContain('non è più presente');
    expect(invoiceMatchNote({ ...base, openCount: 0, paidCount: 2 })).toContain('non da riconciliare');
    expect(invoiceMatchNote({ ...base, openCount: 1, paidCount: 2 })).toBeNull();
    expect(invoiceMatchNote({ ...base, openCount: 0, paidCount: 0 })).toBeNull();
  });
});
