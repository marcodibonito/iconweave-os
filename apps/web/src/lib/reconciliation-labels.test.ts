import { AUDIT_KINDS, MANUAL_CLOSE_BLOCKS, VERIFICATION_OUTCOMES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { AUDIT_KIND } from './governance-labels';
import { formatDateTime } from './format';
import {
  claimedAtText,
  isUncertain,
  MANUAL_CLOSE_BLOCK,
  OVERDUE_LABEL,
  readReconciliationOutcome,
  reconciliationConflict,
  reconciliationEventText,
  shouldAutoRefresh,
  VERIFICATION_OUTCOME,
} from './reconciliation-labels';

describe('parole della riconciliazione', () => {
  it('ogni esito della verifica, ogni blocco e ogni evento hanno le loro parole', () => {
    for (const outcome of VERIFICATION_OUTCOMES) expect(VERIFICATION_OUTCOME[outcome].label).toBeTruthy();
    for (const block of MANUAL_CLOSE_BLOCKS) expect(MANUAL_CLOSE_BLOCK[block]).toBeTruthy();
    for (const kind of ['reconciliation', 'reconciliation_requested', 'reconciliation_manual'] as const) {
      expect(AUDIT_KINDS).toContain(kind);
      expect(AUDIT_KIND[kind]).not.toMatch(/_/);
    }
    expect(OVERDUE_LABEL).toBe('Da oltre 24 ore');
  });

  it('storia in parole', () => {
    expect(reconciliationEventText({ kind: 'action_result', details: { status: 'UNKNOWN' } })).toMatch(/^Esito incerto/);
    expect(reconciliationEventText({ kind: 'reconciliation_requested', details: {} })).toMatch(/chiesta dal proprietario/);
    expect(reconciliationEventText({ kind: 'reconciliation', details: { verification: 'unsupported' } })).toBe('Verifica presso il fornitore: non verificabile.');
    expect(reconciliationEventText({ kind: 'reconciliation', details: { verification: 'found' } })).toBe('Verifica presso il fornitore: confermato.');
    expect(reconciliationEventText({ kind: 'reconciliation', details: { verification: '<b>x</b>' } })).toBe('Verifica presso il fornitore.');
    expect(reconciliationEventText({ kind: 'reconciliation_manual', details: { outcome: 'not_occurred' } })).toMatch(/non avvenuto/);
  });

  it('esito di un invio e conflitti', () => {
    expect(readReconciliationOutcome('verifica-accodata')).toBe('verifica-accodata');
    expect(readReconciliationOutcome(['chiusa-avvenuta'])).toBe('chiusa-avvenuta');
    expect(readReconciliationOutcome('toString')).toBeNull();
    expect(readReconciliationOutcome(undefined)).toBeNull();
    expect(reconciliationConflict('RECONCILIATION_VERIFICATION_PENDING')).toBe('gia-in-verifica');
    expect(reconciliationConflict('RECONCILIATION_NOT_UNCERTAIN')).toBe('non-incerta');
    expect(reconciliationConflict('RECONCILIATION_VERIFICATION_REQUIRED')).toBe('verifica-mancante');
    expect(reconciliationConflict('ALTRO')).toBeNull();
  });

  it('incerta e aggiornamento automatico', () => {
    expect(isUncertain('UNKNOWN')).toBe(true);
    expect(isUncertain('RECONCILING')).toBe(true);
    expect(isUncertain('EXECUTING')).toBe(false);
    expect(shouldAutoRefresh('UNKNOWN', { verificationPending: true })).toBe(true);
    expect(shouldAutoRefresh('RECONCILING', { verificationPending: false })).toBe(true);
    expect(shouldAutoRefresh('UNKNOWN', { verificationPending: false })).toBe(false);
  });
});

describe('presa in carico', () => {
  it("l'ora salvata dal reclamo; mai presa; presa prima della 0065 senza ora", () => {
    expect(claimedAtText({ claimedAt: '2026-12-03T09:15:00.000Z', attemptCount: 1 })).toBe(formatDateTime('2026-12-03T09:15:00.000Z'));
    expect(claimedAtText({ claimedAt: null, attemptCount: 0 })).toBe('Mai presa in carico');
    expect(claimedAtText({ claimedAt: null, attemptCount: 1 })).toBe('Non registrata (riga precedente al 3/12/2026)');
  });
});
