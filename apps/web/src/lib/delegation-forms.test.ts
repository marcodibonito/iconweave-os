import { describe, expect, it } from 'vitest';
import { agentTaskTakeOverSpec } from './agent-task-forms';
import { prepare } from './crm-forms';
import { DELEGATION_EVIDENCE_MESSAGE, delegationGrantSpec, delegationReactivateSpec, delegationRevokeSpec, delegationSuspendSpec, delegationUpdateSpec } from './delegation-forms';

const ID = '00000000-0000-4000-8000-00000000d001';
const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const GRANT = {
  expectedVersion: '24',
  'target.cfo': 'on',
  maxPerDay: '1',
  maxCost: '2,00',
  plafond: '10',
  stopAfterCancelled: '2',
  expiresOn: '2026-12-24',
  reason: 'Prova',
  evidence: 'Verbale G2',
};

describe('moduli delle deleghe', () => {
  it('concessione: centesimi esatti, fine della giornata di Roma, battito spento se non spuntato', () => {
    expect(prepare(delegationGrantSpec, form(GRANT))).toMatchObject({
      ok: true,
      input: {
        expectedVersion: 24,
        command: {
          kind: 'grant_delegation',
          delegation: {
            agentKey: 'ceo',
            activity: 'task.open',
            targetAgents: ['cfo'],
            maxPerDay: 1,
            maxCostCentsPerTask: 200,
            plafondCents: 1000,
            heartbeatAllowed: false,
            expiresAt: '2026-12-24T22:59:59.999Z',
            stopAfterCancelled: 2,
          },
        },
      },
    });
  });

  it('concessione: ogni errore accanto al suo campo', () => {
    const { 'target.cfo': _none, ...rest } = GRANT;
    const result = prepare(delegationGrantSpec, form({ ...rest, maxPerDay: '9', maxCost: '2,001', plafond: 'dieci', stopAfterCancelled: '0', expiresOn: '2026-02-30', reason: ' ', evidence: '' }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.state.fieldErrors).sort()).toEqual(['evidence', 'expiresOn', 'maxCost', 'maxPerDay', 'plafond', 'reason', 'stopAfterCancelled', 'targetAgents']);
    expect(result.state.fieldErrors.evidence).toBe(DELEGATION_EVIDENCE_MESSAGE);
  });

  it('plafond sotto il tetto del compito: errore sul plafond, anche nella modifica', () => {
    for (const [spec, extra] of [[delegationGrantSpec, {}], [delegationUpdateSpec, { delegationId: ID }]] as const) {
      const result = prepare(spec, form({ ...GRANT, ...extra, maxCost: '5', plafond: '4' }));
      expect(result.ok ? null : Object.keys(result.state.fieldErrors)).toEqual(['plafond']);
    }
  });

  it('modifica: evidenze non richieste qui; se il giorno non cambia resta la scadenza esatta', () => {
    const current = '2026-12-24T09:00:00.000Z';
    const result = prepare(delegationUpdateSpec, form({ ...GRANT, delegationId: ID, currentExpiresAt: current, evidence: '' }));
    expect(result).toMatchObject({ ok: true, input: { command: { kind: 'update_delegation', delegationId: ID, changes: { expiresAt: current } } } });
    const moved = prepare(delegationUpdateSpec, form({ ...GRANT, delegationId: ID, currentExpiresAt: current, expiresOn: '2026-12-23' }));
    expect(moved).toMatchObject({ ok: true, input: { command: { changes: { expiresAt: '2026-12-23T22:59:59.999Z' } } } });
  });

  it('sospensione e revoca chiedono solo il motivo, la riattivazione anche le evidenze', () => {
    const base = { expectedVersion: '24', delegationId: ID };
    expect(prepare(delegationSuspendSpec, form({ ...base, reason: 'Pausa' }))).toMatchObject({ ok: true, input: { command: { kind: 'suspend_delegation', reason: 'Pausa' } } });
    expect(prepare(delegationRevokeSpec, form({ ...base, reason: 'Basta' }))).toMatchObject({ ok: true, input: { command: { kind: 'revoke_delegation' } } });
    for (const spec of [delegationSuspendSpec, delegationRevokeSpec]) {
      const result = prepare(spec, form({ ...base, reason: '' }));
      expect(result.ok ? null : Object.keys(result.state.fieldErrors)).toEqual(['reason']);
    }
    const result = prepare(delegationReactivateSpec, form({ ...base, reason: 'Riparte' }));
    expect(result.ok ? null : Object.keys(result.state.fieldErrors)).toEqual(['evidence']);
  });

  it('presa in carico: la versione della pagina', () => {
    expect(prepare(agentTaskTakeOverSpec, form({ expectedVersion: '3' }))).toMatchObject({ ok: true, input: { expectedVersion: 3 } });
    expect(prepare(agentTaskTakeOverSpec, form({})).ok).toBe(false);
  });
});
