import { describe, expect, it } from 'vitest';
import {
  type Capability,
  classifyPolicyChange,
  isRegisteredOperation,
  planPolicyChange,
  type PolicyChangeRequest,
  unregisteredCapabilities,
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

  it('restringere un permesso senza confini (puntata 78): la concessione sulla stessa operazione lo sostituisce come restrizione', () => {
    // nessun comando apposta per risorse o destinatari: «grant» con gli stessi valori ed elenchi al posto di null
    const unbounded = { ...base, allowedResources: null, allowedRecipients: null };
    const narrowed = planPolicyChange(
      request({
        current: policy([unbounded], 7),
        actor: agent,
        command: grant({ allowedResources: ['info@example.test'], allowedRecipients: ['@example.test'] }),
      }),
    );
    // anche un agente può restringere, e senza evidenze: è una restrizione
    expect(narrowed).toMatchObject({ ok: true, changeKind: 'restriction', version: 8 });
    if (narrowed.ok) {
      expect(narrowed.classification.restrictions).toEqual([`cfo ${type}: risorse ristrette`, `cfo ${type}: destinatari ristrette`]);
      expect(narrowed.document.capabilities).toEqual([base]);
    }
    // ma se la concessione toglie la scadenza allenta, e l'agente è respinto
    expect(
      planPolicyChange(
        request({ current: policy([unbounded], 7), actor: agent, command: grant({ allowedResources: ['info@example.test'], expiresAt: null }) }),
      ),
    ).toMatchObject({ ok: false, code: 'POLICY_LOOSENING_FORBIDDEN' });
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

  describe('operazione non più nel registro (fic.payments.list, tolta nella puntata 58)', () => {
    const gone = 'fic.payments.list';
    const stale = capability({ operationType: gone, maxLevel: 'L0', allowedResources: ['fic:azienda-configurata'] });
    const withStale = request({ current: policy([base, stale], 7) });

    it('concederla ⇒ OPERATION_UNKNOWN con il motivo in parole, anche se non è mai stata concessa', () => {
      const result = planPolicyChange(request({ command: grant({ operationType: gone, maxLevel: 'L0' }), evidence: 'x' }));
      expect(result).toMatchObject({ ok: false, code: 'OPERATION_UNKNOWN' });
      if (!result.ok) expect(result.message).toBe(`L'operazione ${gone} non è nel registro delle operazioni: non si può concedere.`);
      // Nemmeno se una versione salvata la contiene già (sarebbe un rinnovo dei limiti).
      const again = planPolicyChange({ ...withStale, command: grant({ operationType: gone, maxLevel: 'L0' }), evidence: 'x' });
      expect(again).toMatchObject({ ok: false, code: 'OPERATION_UNKNOWN' });
    });

    it('riattivarla o sospenderla ⇒ OPERATION_UNKNOWN: si può solo revocare', () => {
      for (const command of [
        { kind: 'reactivate', agentKey: 'cfo', operationType: gone },
        { kind: 'suspend', agentKey: 'cfo', operationType: gone, reason: 'x' },
      ] as const) {
        const result = planPolicyChange({ ...withStale, command, evidence: 'x' });
        expect(result, command.kind).toMatchObject({ ok: false, code: 'OPERATION_UNKNOWN' });
        if (!result.ok) expect(result.message).toContain('si può solo revocare');
      }
    });

    it('revocarla è una restrizione e la toglie; le altre capability restano', () => {
      const result = planPolicyChange({ ...withStale, command: { kind: 'revoke', agentKey: 'cfo', operationType: gone }, actor: agent });
      if (!result.ok) throw new Error(result.code);
      expect(result.changeKind).toBe('restriction');
      expect(result.classification.restrictions).toEqual([`cfo ${gone}: revocata`]);
      expect(result.document.capabilities).toEqual([base]);
      expect(result.version).toBe(8);
    });

    it('revocarne una che non c\'è ⇒ OPERATION_UNKNOWN', () => {
      expect(planPolicyChange(request({ command: { kind: 'revoke', agentKey: 'cmo', operationType: gone } }))).toMatchObject({
        ok: false,
        code: 'OPERATION_UNKNOWN',
      });
    });

    it('una capability rimasta non blocca le altre modifiche', () => {
      const result = planPolicyChange({ ...withStale, command: { kind: 'revoke', agentKey: 'cfo', operationType: type } });
      if (!result.ok) throw new Error(result.code);
      expect(result.document.capabilities).toEqual([stale]);
      const capped = planPolicyChange({ ...withStale, command: { kind: 'set_daily_decision_cap', cap: 4 } });
      expect(capped).toMatchObject({ ok: true, changeKind: 'restriction' });
    });

    it('la validazione accetta il documento salvato e la segnala tra le capability fuori registro', () => {
      expect(validatePolicyDocument({ capabilities: [base, stale] }).ok).toBe(true);
      expect(unregisteredCapabilities({ capabilities: [base, stale] })).toEqual([stale]);
      expect(isRegisteredOperation(gone)).toBe(false);
      expect(isRegisteredOperation('fic.payment_accounts.list')).toBe(true);
      // La forma si controlla comunque: livello L3, campi ignoti, doppioni, operazione vuota.
      expect(validatePolicyDocument({ capabilities: [{ ...stale, maxLevel: 'L3' }] }).ok).toBe(false);
      expect(validatePolicyDocument({ capabilities: [{ ...stale, extra: 1 }] }).ok).toBe(false);
      expect(validatePolicyDocument({ capabilities: [stale, stale] }).ok).toBe(false);
      expect(validatePolicyDocument({ capabilities: [{ ...stale, operationType: ' ' }] }).ok).toBe(false);
      expect(validatePolicyDocument({ capabilities: [{ ...stale, operationType: 7 }] }).ok).toBe(false);
    });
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
