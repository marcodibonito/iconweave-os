import { MANUAL_EVIDENCE_MAX } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import { FORM_SPECS } from './form-specs';
import { ledgerVerificationSpec, manualReconciliationSpec } from './reconciliation-forms';

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

describe('verifica presso il fornitore', () => {
  it('nessun dato da inviare', () => {
    expect(prepare(ledgerVerificationSpec, form({ qualsiasi: 'x' }))).toEqual({ ok: true, input: {} });
  });
});

describe('chiusura a mano', () => {
  it('«avvenuto»: descrizione e riferimento; il campo dell\'altro esito non parte', () => {
    const prepared = prepare(
      manualReconciliationSpec,
      form({ outcome: 'occurred', checked: ' Calendario ', remoteReference: ' ev-1 ', duplicatePrevention: 'resto' }),
    );
    expect(prepared).toEqual({ ok: true, input: { outcome: 'occurred', checked: ' Calendario ', remoteReference: ' ev-1 ' } });
  });

  it('«non avvenuto»: descrizione e come si evita un secondo effetto', () => {
    const prepared = prepare(manualReconciliationSpec, form({ outcome: 'not_occurred', checked: 'Calendario', duplicatePrevention: 'Nuova azione', remoteReference: 'x' }));
    expect(prepared).toEqual({ ok: true, input: { outcome: 'not_occurred', checked: 'Calendario', duplicatePrevention: 'Nuova azione' } });
  });

  it('errori accanto al campo: esito non scelto, prova mancante, campo dell\'esito mancante, testo troppo lungo', () => {
    const errors = (values: Record<string, string>) => {
      const prepared = prepare(manualReconciliationSpec, form(values));
      return prepared.ok ? {} : prepared.state.fieldErrors;
    };
    expect(Object.keys(errors({ checked: 'x' }))).toEqual(['outcome']);
    expect(Object.keys(errors({ outcome: 'forse', checked: 'x' }))).toEqual(['outcome']);
    expect(errors({ outcome: 'occurred', checked: '  ', remoteReference: 'r' })).toHaveProperty('checked');
    expect(errors({ outcome: 'occurred', checked: 'x' })).toHaveProperty('remoteReference');
    expect(errors({ outcome: 'not_occurred', checked: 'x', duplicatePrevention: ' ' })).toHaveProperty('duplicatePrevention');
    expect(errors({ outcome: 'occurred', checked: 'x'.repeat(MANUAL_EVIDENCE_MAX.checked + 1), remoteReference: 'r' })).toHaveProperty('checked');
  });

  it('i moduli sono registrati per nome', () => {
    expect(FORM_SPECS.ledgerVerification).toBe(ledgerVerificationSpec);
    expect(FORM_SPECS.ledgerManualReconciliation).toBe(manualReconciliationSpec);
  });
});
