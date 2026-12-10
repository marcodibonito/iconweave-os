import { describe, expect, it } from 'vitest';
import { agentTaskTakeOverSchema, DELEGATION_PROPOSED_VALUES, delegationChangesSchema, delegationGrantSchema, delegationUseListQuerySchema, policyChangeSchema } from '../src/index.js';

// Forme delle deleghe a gradi (puntata 80). L'uguaglianza delle liste con core e governor la prova l'API.

const { durationDays: _days, ...proposed } = DELEGATION_PROPOSED_VALUES;
const grant = { agentKey: 'ceo', activity: 'task.open', targetAgents: ['cfo'], expiresAt: '2026-12-24T08:00:00.000Z', ...proposed };
const id = '11111111-1111-4111-8111-111111111111';
const path = (value: unknown) => delegationGrantSchema.safeParse(value).error?.issues.map((i) => i.path.join('.'));

describe('concessione', () => {
  it('valori proposti validi; identificativo e istante non li manda il client', () => {
    expect(delegationGrantSchema.parse(grant)).toMatchObject({ activity: 'task.open', maxPerDay: 1 });
    for (const extra of [{ id }, { grantedAt: grant.expiresAt }, { suspension: null }]) expect(delegationGrantSchema.safeParse({ ...grant, ...extra }).success).toBe(false);
  });
  it('limiti con il campo esatto', () => {
    expect(path({ ...grant, maxPerDay: 6 })).toEqual(['maxPerDay']);
    expect(path({ ...grant, maxPerDay: 1.5 })).toEqual(['maxPerDay']);
    expect(path({ ...grant, plafondCents: 199 })).toEqual(['plafondCents']);
    expect(path({ ...grant, targetAgents: [] })).toEqual(['targetAgents']);
    expect(path({ ...grant, targetAgents: ['cfo', 'cfo'] })).toEqual(['targetAgents']);
    expect(path({ ...grant, targetAgents: ['ceo'] })).toEqual(['targetAgents.0']);
    expect(path({ ...grant, expiresAt: undefined })).toEqual(['expiresAt']);
  });
});

describe('altre richieste', () => {
  it('modifica con almeno un aspetto, mai identità', () => {
    expect(delegationChangesSchema.safeParse({}).success).toBe(false);
    expect(delegationChangesSchema.parse({ maxPerDay: 2 })).toEqual({ maxPerDay: 2 });
    expect(delegationChangesSchema.safeParse({ agentKey: 'ceo' }).success).toBe(false);
  });
  it('i cinque comandi della policy', () => {
    const commands = [
      { kind: 'grant_delegation', delegation: grant },
      { kind: 'update_delegation', delegationId: id, changes: { maxPerDay: 2 } },
      { kind: 'suspend_delegation', delegationId: id, reason: 'Pausa' },
      { kind: 'reactivate_delegation', delegationId: id },
      { kind: 'revoke_delegation', delegationId: id },
    ];
    for (const command of commands) {
      const parsed = policyChangeSchema.safeParse({ expectedVersion: 1, command, reason: 'Motivo', evidence: 'Prove' });
      expect(parsed.error?.issues ?? []).toEqual([]);
    }
  });
  it('usi e presa in carico', () => {
    expect(delegationUseListQuerySchema.parse({})).toMatchObject({ limit: 50, offset: 0 });
    expect(delegationUseListQuerySchema.safeParse({ outcome: 'x' }).success).toBe(false);
    expect(agentTaskTakeOverSchema.safeParse({ expectedVersion: 0 }).success).toBe(false);
    expect(agentTaskTakeOverSchema.safeParse({ expectedVersion: 2, altro: 1 }).success).toBe(false);
  });
});
