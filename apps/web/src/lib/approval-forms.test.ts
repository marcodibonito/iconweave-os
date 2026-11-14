import { describe, expect, it } from 'vitest';
import { approvalApproveSpec, approvalRejectSpec, approvalRequeueSpec, approvalRevokeSpec } from './approval-forms';
import { prepare } from './crm-forms';
import { FORM_SPECS } from './form-specs';

const HASH = 'ab'.repeat(32);

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

describe('decisione sul consenso', () => {
  it('approvazione: impronta e versione mostrate dalla pagina, nota facoltativa', () => {
    const prepared = prepare(approvalApproveSpec, form({ expectedPayloadHash: HASH, expectedVersion: '3', reason: '' }));
    expect(prepared).toEqual({ ok: true, input: { decision: 'approve', expectedPayloadHash: HASH, expectedVersion: 3, reason: '' } });
  });

  it('rifiuto senza motivo: errore accanto al campo, nessun invio', () => {
    for (const reason of ['', '   ']) {
      const prepared = prepare(approvalRejectSpec, form({ expectedPayloadHash: HASH, expectedVersion: '1', reason }));
      expect(prepared.ok).toBe(false);
      if (!prepared.ok) expect(prepared.state.fieldErrors.reason).toBe('Campo obbligatorio');
    }
  });

  it('rifiuto con motivo', () => {
    const prepared = prepare(approvalRejectSpec, form({ expectedPayloadHash: HASH, expectedVersion: '1', reason: 'Non ora' }));
    expect(prepared).toMatchObject({ ok: true, input: { decision: 'reject', reason: 'Non ora' } });
  });

  it('impronta o versione malformate (campi nascosti manomessi): errore in cima, nessun invio', () => {
    const badHash = prepare(approvalApproveSpec, form({ expectedPayloadHash: 'xyz', expectedVersion: '1' }));
    expect(badHash.ok).toBe(false);
    if (!badHash.ok) expect(badHash.state.formError).toBe('Impronta del payload non valida');
    const badVersion = prepare(approvalApproveSpec, form({ expectedPayloadHash: HASH, expectedVersion: 'uno' }));
    expect(badVersion.ok).toBe(false);
    if (!badVersion.ok) expect(badVersion.state.formError).toBe('Versione non valida');
  });
});

describe('revoca', () => {
  it('motivo obbligatorio, sulla versione letta', () => {
    const missing = prepare(approvalRevokeSpec, form({ expectedVersion: '2', reason: '' }));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.state.fieldErrors.reason).toBe('Campo obbligatorio');
    expect(prepare(approvalRevokeSpec, form({ expectedVersion: '2', reason: 'Cambiato idea' }))).toEqual({
      ok: true,
      input: { expectedVersion: 2, reason: 'Cambiato idea' },
    });
  });

  it('i moduli sono disponibili per nome al modulo nel browser', () => {
    expect(FORM_SPECS.approvalApprove).toBe(approvalApproveSpec);
    expect(FORM_SPECS.approvalReject).toBe(approvalRejectSpec);
    expect(FORM_SPECS.approvalRevoke).toBe(approvalRevokeSpec);
    expect(FORM_SPECS.approvalRequeue).toBe(approvalRequeueSpec);
  });
});

describe("rilancio dell'esecuzione", () => {
  it('solo la versione letta: nessun motivo, nessun altro campo', () => {
    expect(prepare(approvalRequeueSpec, form({ expectedVersion: '2' }))).toEqual({ ok: true, input: { expectedVersion: 2 } });
    expect(prepare(approvalRequeueSpec, form({ expectedVersion: '2', reason: 'ignorato', status: 'APPROVED' }))).toEqual({
      ok: true,
      input: { expectedVersion: 2 },
    });
  });

  it('versione malformata (campo nascosto manomesso): errore in cima, nessun invio', () => {
    for (const expectedVersion of ['', 'due', '0', '-1', '1.5']) {
      const prepared = prepare(approvalRequeueSpec, form({ expectedVersion }));
      expect(prepared.ok, expectedVersion).toBe(false);
      if (!prepared.ok) expect(prepared.state.formError).toBe('Versione non valida');
    }
  });
});
