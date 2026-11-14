import { describe, expect, it } from 'vitest';
import {
  AUDIT_KINDS,
  LEDGER_VERIFICATION_QUEUE_OPTIONS,
  ledgerVerificationJobSchema,
  ledgerVerificationSchema,
  MANUAL_EVIDENCE_MAX,
  manualReconciliationSchema,
} from '../src/index.js';

const ID = '00000000-0000-4000-8000-000000000001';

describe('chiusura a mano: la prova', () => {
  it('«avvenuto»: descrizione e riferimento dell\'effetto, spazi tolti', () => {
    expect(manualReconciliationSchema.parse({ outcome: 'occurred', checked: '  Calendario  ', remoteReference: ' ev-1 ' })).toEqual({
      outcome: 'occurred',
      checked: 'Calendario',
      remoteReference: 'ev-1',
    });
  });

  it('«non avvenuto»: descrizione e come si evita un secondo effetto', () => {
    expect(
      manualReconciliationSchema.parse({ outcome: 'not_occurred', checked: 'Posta inviata', duplicatePrevention: 'Nessun nuovo invio' }),
    ).toEqual({ outcome: 'not_occurred', checked: 'Posta inviata', duplicatePrevention: 'Nessun nuovo invio' });
  });

  it('il campo richiesto dall\'esito, con il percorso del campo; nient\'altro dal corpo', () => {
    const issuePath = (body: unknown) => {
      const result = manualReconciliationSchema.safeParse(body);
      return result.success ? null : result.error.issues[0]?.path.join('.');
    };
    expect(issuePath({ outcome: 'occurred', checked: 'x' })).toBe('remoteReference');
    expect(issuePath({ outcome: 'occurred', checked: '   ', remoteReference: 'r' })).toBe('checked');
    expect(issuePath({ outcome: 'not_occurred', checked: 'x', duplicatePrevention: ' ' })).toBe('duplicatePrevention');
    // il campo dell'altro esito non vale al posto di quello giusto
    expect(issuePath({ outcome: 'not_occurred', checked: 'x', remoteReference: 'r' })).not.toBeNull();
    for (const body of [
      {},
      { outcome: 'forse', checked: 'x' },
      { outcome: 'occurred', checked: 'x', remoteReference: 'r', organizationId: ID },
      { outcome: 'occurred', checked: 'x', remoteReference: 'r', decidedBy: ID },
      { outcome: 'occurred', checked: 'x'.repeat(MANUAL_EVIDENCE_MAX.checked + 1), remoteReference: 'r' },
      { outcome: 'occurred', checked: 'x', remoteReference: 'r'.repeat(MANUAL_EVIDENCE_MAX.remoteReference + 1) },
    ]) {
      expect(manualReconciliationSchema.safeParse(body).success, JSON.stringify(body).slice(0, 80)).toBe(false);
    }
  });
});

describe('verifica presso il fornitore', () => {
  it('nessun dato nel corpo', () => {
    expect(ledgerVerificationSchema.parse({})).toEqual({});
    expect(ledgerVerificationSchema.safeParse({ organizationId: ID }).success).toBe(false);
  });

  it('lavoro con soli identificativi, una verifica per riga alla volta', () => {
    expect(ledgerVerificationJobSchema.parse({ organizationId: ID, ledgerId: ID })).toEqual({ organizationId: ID, ledgerId: ID });
    expect(ledgerVerificationJobSchema.safeParse({ organizationId: ID }).success).toBe(false);
    expect(LEDGER_VERIFICATION_QUEUE_OPTIONS.policy).toBe('exclusive');
  });

  it("richiesta di verifica e chiusura a mano hanno il loro tipo di evento nell'audit", () => {
    expect(AUDIT_KINDS).toContain('reconciliation_requested');
    expect(AUDIT_KINDS).toContain('reconciliation_manual');
  });
});
