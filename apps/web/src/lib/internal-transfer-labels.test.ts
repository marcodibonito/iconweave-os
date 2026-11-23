import { INTERNAL_TRANSFER_INVALID_REASONS, INTERNAL_TRANSFER_SCORE_REASONS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import { internalTransferCancelSpec, internalTransferConfirmSpec, internalTransferDiscardSpec } from './internal-transfer-forms';
import {
  invalidReasonsText,
  proposalWhy,
  TRANSFER_INVALID_REASON,
  TRANSFER_OUTCOMES,
  TRANSFER_SCORE_REASON,
  transferConflictEsito,
} from './internal-transfer-labels';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

const OUT = '11111111-2222-4333-8444-555555555555';
const IN = '66666666-7777-4888-9999-000000000000';

describe('giroconti in parole (puntata 56)', () => {
  it('ogni motivo ha la sua frase', () => {
    for (const reason of INTERNAL_TRANSFER_INVALID_REASONS) expect(TRANSFER_INVALID_REASON[reason].length).toBeGreaterThan(5);
    for (const reason of INTERNAL_TRANSFER_SCORE_REASONS) expect(TRANSFER_SCORE_REASON[reason].length).toBeGreaterThan(5);
  });

  it('motivi del 422: solo quelli noti', () => {
    expect(invalidReasonsText({ reasons: ['AMOUNT_MISMATCH', 'ALTRO', 'TOO_FAR_APART'] })).toBe('Non è un giroconto: gli importi non sono uguali; le date sono troppo lontane.');
    expect(invalidReasonsText({ reasons: ['ALTRO'] })).toBeNull();
    expect(invalidReasonsText(null)).toBeNull();
  });

  it('perché la coppia è proposta', () => {
    expect(proposalWhy({ daysApart: 0, scoreReasons: ['SAME_DAY'] })).toBe('stesso giorno');
    expect(proposalWhy({ daysApart: 2, scoreReasons: ['PAYPAL_IN_BANK_TEXT'] })).toBe('a 2 giorni di distanza; il movimento della banca nomina PayPal');
  });

  it('409 e 404 ricaricano la pagina con un esito noto; il resto resta nel modulo', () => {
    expect(transferConflictEsito(409, 'INTERNAL_TRANSFER_CONFLICT')).toBe('in-conflitto');
    expect(transferConflictEsito(404, 'NOT_FOUND')).toBe('non-trovato');
    expect(transferConflictEsito(422, 'INTERNAL_TRANSFER_INVALID')).toBeNull();
    for (const esito of ['in-conflitto', 'non-trovato', 'confermato', 'scartato', 'annullato']) expect(TRANSFER_OUTCOMES[esito]).toBeDefined();
  });
});

describe('moduli dei giroconti', () => {
  it('conferma: i due movimenti', () => {
    const result = prepare(internalTransferConfirmSpec, form({ outgoingTransactionId: OUT, incomingTransactionId: IN }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input).toEqual({ outgoingTransactionId: OUT, incomingTransactionId: IN });
  });

  it('scarto: il motivo è facoltativo (vuoto ammesso, lo azzera l’API)', () => {
    const result = prepare(internalTransferDiscardSpec, form({ outgoingTransactionId: OUT, incomingTransactionId: IN, reason: ' ' }));
    expect(result.ok).toBe(true);
  });

  it('scarto con un motivo troppo lungo ⇒ errore sul campo', () => {
    const result = prepare(internalTransferDiscardSpec, form({ outgoingTransactionId: OUT, incomingTransactionId: IN, reason: 'x'.repeat(501) }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.reason).toBeDefined();
  });

  it('annullamento senza motivo ⇒ errore sul campo', () => {
    const result = prepare(internalTransferCancelSpec, form({ reason: '' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.reason).toBeDefined();
  });
});
