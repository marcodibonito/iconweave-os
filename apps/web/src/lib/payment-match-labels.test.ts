import { describe, expect, it } from 'vitest';
import {
  INSTALLMENT_MATCH_SITUATIONS,
  MOVEMENT_MATCH_SITUATIONS,
  PAYMENT_MATCH_INVALID_REASONS,
  PAYMENT_MATCH_SCORE_REASONS,
  PAYMENT_MATCH_STATUSES,
} from '@iconweave/contracts';
import {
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
  MOVEMENT_SITUATION,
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

  it('«Da guardare»: solo le due situazioni da guardare, altrimenti la prima', () => {
    expect(INSTALLMENT_SITUATIONS_TO_REVIEW).toEqual(['paid_in_fic_without_movement', 'paid_at_bank_not_in_fic']);
    expect(reviewSituation('paid_at_bank_not_in_fic')).toBe('paid_at_bank_not_in_fic');
    expect(reviewSituation(['paid_at_bank_not_in_fic', 'open'])).toBe('paid_at_bank_not_in_fic');
    expect(reviewSituation('open')).toBe('paid_in_fic_without_movement');
    expect(reviewSituation(undefined)).toBe('paid_in_fic_without_movement');
  });
});
