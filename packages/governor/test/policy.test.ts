import { describe, expect, it } from 'vitest';
import {
  type Capability,
  classifyPolicyChange,
  planPolicyChange,
  type PolicyChangeRequest,
  validatePolicyDocument,
} from '../src/index.js';
import { capability, NOW, policy } from './fixtures.js';

const type = 'mail.message.send';
const base = capability({
  operationType: type,
  maxLevel: 'L2',
  allowedResources: ['info@example.test'],
  allowedRecipients: ['@example.test'],
  maxCostCentsPerAction: 100,
  expiresAt: '2026-12-31T00:00:00.000Z',
});
const { suspension: _s, ...baseGrant } = base;

const owner = { kind: 'owner', userId: 'u-1' } as const;
const agent = { kind: 'agent', agentKey: 'cfo' } as const;

const request = (overrides: Partial<PolicyChangeRequest>): PolicyChangeRequest => ({
  current: policy([base], 7),
  expectedVersion: 7,
  actor: owner,
  command: { kind: 'revoke', agentKey: 'cfo', operationType: type },
  reason: 'Motivo',
  evidence: null,
  now: NOW,
  knownAgentKeys: ['cfo', 'cmo'],
  ...overrides,
});

const grant = (fields: Partial<Omit<Capability, 'suspension'>>) =>
  ({ kind: 'grant', capability: { ...baseGrant, ...fields } }) as const;

describe('classificazione delle modifiche', () => {
  const cases: [string, Partial<Capability>, 'loosening' | 'restriction'][] = [
    ['livello più alto', { maxLevel: 'L2' }, 'loosening'],
    ['tetto di costo più alto', { maxCostCentsPerAction: 101 }, 'loosening'],
    ['tetto di costo più basso', { maxCostCentsPerAction: 99 }, 'restriction'],
    ['risorse senza vincolo', { allowedResources: null }, 'loosening'],
    ['risorsa in più', { allowedResources: ['info@example.test', 'altra@example.test'] }, 'loosening'],
    ['risorse in meno', { allowedResources: [] }, 'restriction'],
    ['destinatari senza vincolo', { allowedRecipients: null }, 'loosening'],
    ['destinatario in più', { allowedRecipients: ['@example.test', '@altro.test'] }, 'loosening'],
    ['scadenza più lontana', { expiresAt: '2027-01-31T00:00:00.000Z' }, 'loosening'],
    ['senza scadenza', { expiresAt: null }, 'loosening'],
    ['scadenza più vicina', { expiresAt: '2026-11-30T00:00:00.000Z' }, 'restriction'],
    ['sospensione', { suspension: { reason: 'x', at: NOW.toISOString() } }, 'restriction'],
  ];

  it.each(cases)('%s', (_label, fields, expected) => {
    const before = { capabilities: [{ ...base, ...(fields.maxLevel ? { maxLevel: 'L1' as const } : {}) }] };
    const after = { capabilities: [{ ...base, ...fields }] };
    expect(classifyPolicyChange(before, after).kind).toBe(expected);
  });

  it('nuova capability ⇒ allentamento; revoca ⇒ restrizione; nulla di diverso ⇒ nessuna modifica', () => {
    expect(classifyPolicyChange({ capabilities: [] }, { capabilities: [base] }).kind).toBe('loosening');
    expect(classifyPolicyChange({ capabilities: [base] }, { capabilities: [] }).kind).toBe('restriction');
    expect(classifyPolicyChange({ capabilities: [base] }, { capabilities: [{ ...base }] }).kind).toBe('none');
  });

  it('riattivazione ⇒ allentamento', () => {
    const suspended = { ...base, suspension: { reason: 'x', at: NOW.toISOString() } };
    expect(classifyPolicyChange({ capabilities: [suspended] }, { capabilities: [base] }).kind).toBe('loosening');
  });

  it('una modifica che restringe e allenta insieme è un allentamento', () => {
    const after = { ...base, maxCostCentsPerAction: 1, allowedRecipients: null };
    expect(classifyPolicyChange({ capabilities: [base] }, { capabilities: [after] }).kind).toBe('loosening');
  });
});

describe('T03: un agente non può allentare la policy', () => {
  const attempts: [string, PolicyChangeRequest['command']][] = [
    ['nuova capability', { kind: 'grant', capability: { ...baseGrant, operationType: 'calendar.event.create', maxLevel: 'L1' } }],
    ['tetto di costo più alto', grant({ maxCostCentsPerAction: 10_000 })],
    ['destinatari senza vincolo', grant({ allowedRecipients: null })],
    ['scadenza tolta', grant({ expiresAt: null })],
  ];

  it.each(attempts)('%s ⇒ POLICY_LOOSENING_FORBIDDEN', (_label, command) => {
    const result = planPolicyChange(request({ actor: agent, command, evidence: 'Mi serve' }));
    expect(result).toMatchObject({ ok: false, code: 'POLICY_LOOSENING_FORBIDDEN' });
  });

  it('riattivare una propria capability sospesa ⇒ POLICY_LOOSENING_FORBIDDEN', () => {
    const suspended = { ...base, suspension: { reason: 'x', at: NOW.toISOString() } };
    const result = planPolicyChange(
      request({
        current: policy([suspended], 7),
        actor: agent,
        command: { kind: 'reactivate', agentKey: 'cfo', operationType: type },
      }),
    );
    expect(result).toMatchObject({ ok: false, code: 'POLICY_LOOSENING_FORBIDDEN' });
  });

  it('alzare il livello oltre L2 è impossibile per chiunque', () => {
    for (const actor of [owner, agent]) {
      const result = planPolicyChange(request({ actor, command: grant({ maxLevel: 'L3' as never }), evidence: 'x' }));
      expect(result).toMatchObject({ ok: false, code: 'L3_NOT_GRANTABLE' });
    }
  });

  it('restringere, sospendere e revocare sono ammessi anche a un agente', () => {
    const commands: PolicyChangeRequest['command'][] = [
      grant({ maxCostCentsPerAction: 10 }),
      { kind: 'suspend', agentKey: 'cfo', operationType: type, reason: 'Comportamento anomalo' },
      { kind: 'revoke', agentKey: 'cfo', operationType: type },
    ];
    for (const command of commands) {
      const result = planPolicyChange(request({ actor: agent, command }));
      expect(result, command.kind).toMatchObject({ ok: true, changeKind: 'restriction', version: 8 });
    }
  });
});

describe('modifiche del proprietario', () => {
  it('concessione con motivazione ed evidenze ⇒ nuova versione', () => {
    const result = planPolicyChange(
      request({ command: grant({ maxCostCentsPerAction: 500 }), evidence: 'Verbale G1, prove T01–T07' }),
    );
    expect(result).toMatchObject({ ok: true, changeKind: 'loosening', version: 8 });
    if (result.ok) expect(result.document.capabilities[0]?.maxCostCentsPerAction).toBe(500);
  });

  it('allentamento senza evidenze o senza motivazione ⇒ rifiuto', () => {
    expect(planPolicyChange(request({ command: grant({ maxCostCentsPerAction: 500 }), evidence: '  ' }))).toMatchObject({
      ok: false,
      code: 'POLICY_EVIDENCE_REQUIRED',
    });
    expect(planPolicyChange(request({ command: grant({ maxCostCentsPerAction: 500 }), reason: '' }))).toMatchObject({
      ok: false,
      code: 'POLICY_REASON_REQUIRED',
    });
  });

  it('versione attesa diversa ⇒ POLICY_VERSION_CONFLICT', () => {
    expect(planPolicyChange(request({ expectedVersion: 6 }))).toMatchObject({
      ok: false,
      code: 'POLICY_VERSION_CONFLICT',
    });
  });

  it('capability su operazione L3 o sconosciuta, agente sconosciuto, livello sotto quello di base ⇒ rifiuto', () => {
    const cases: [PolicyChangeRequest['command'], string][] = [
      [grant({ operationType: 'payment.transfer.execute', maxLevel: 'L2' }), 'L3_NOT_GRANTABLE'],
      [grant({ operationType: 'shell.execute_any_command' }), 'OPERATION_UNKNOWN'],
      [grant({ agentKey: 'fantasma' }), 'AGENT_UNKNOWN'],
      [grant({ maxLevel: 'L1' }), 'POLICY_INVALID'],
    ];
    for (const [command, code] of cases) {
      expect(planPolicyChange(request({ command, evidence: 'x' })), code).toMatchObject({ ok: false, code });
    }
  });

  it('sospendere o revocare una capability inesistente ⇒ CAPABILITY_NOT_FOUND', () => {
    const result = planPolicyChange(request({ command: { kind: 'revoke', agentKey: 'cmo', operationType: type } }));
    expect(result).toMatchObject({ ok: false, code: 'CAPABILITY_NOT_FOUND' });
  });

  it('nessuna differenza ⇒ POLICY_NO_CHANGE', () => {
    expect(planPolicyChange(request({ command: grant({}), evidence: 'x' }))).toMatchObject({
      ok: false,
      code: 'POLICY_NO_CHANGE',
    });
  });

  it('i destinatari si salvano in minuscolo', () => {
    const result = planPolicyChange(request({ command: grant({ allowedRecipients: ['@Example.TEST', 'A@B.it'] }), evidence: 'x' }));
    if (!result.ok) throw new Error(result.code);
    expect(result.document.capabilities[0]?.allowedRecipients).toEqual(['@example.test', 'a@b.it']);
  });
});

describe('validazione del documento', () => {
  it('rifiuta capability doppie, livelli non concedibili e campi ignoti', () => {
    expect(validatePolicyDocument({ capabilities: [base, base] }).ok).toBe(false);
    expect(validatePolicyDocument({ capabilities: [{ ...base, maxLevel: 'L3' }] }).ok).toBe(false);
    expect(validatePolicyDocument({ capabilities: [{ ...base, extra: true }] }).ok).toBe(false);
    expect(validatePolicyDocument({ capabilities: [base], extra: 1 }).ok).toBe(false);
    expect(validatePolicyDocument({ capabilities: [{ ...base, maxCostCentsPerAction: -1 }] }).ok).toBe(false);
    expect(validatePolicyDocument({ capabilities: [{ ...base, expiresAt: 'domani' }] }).ok).toBe(false);
    expect(validatePolicyDocument(null).ok).toBe(false);
    expect(validatePolicyDocument({ capabilities: [base] }).ok).toBe(true);
    expect(validatePolicyDocument({ capabilities: [] }).ok).toBe(true);
  });
});
