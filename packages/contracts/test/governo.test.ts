import { describe, expect, it } from 'vitest';
import { auditListQuerySchema, emergencyStopSchema, policyChangeSchema } from '../src/index.js';

const grant = {
  agentKey: 'cfo',
  operationType: 'calendar.event.create',
  maxLevel: 'L1',
  allowedResources: ['scadenze@example.test'],
  allowedRecipients: ['@Example.TEST'],
  maxCostCentsPerAction: 0,
  expiresAt: null,
};

describe('governo: schemi delle richieste', () => {
  it("arresto: motivo obbligatorio; l'azienda non si sceglie dal corpo", () => {
    expect(emergencyStopSchema.safeParse({ reason: '  ' }).success).toBe(false);
    expect(emergencyStopSchema.safeParse({ reason: 'Prova', organizationId: crypto.randomUUID() }).success).toBe(false);
    expect(emergencyStopSchema.parse({ reason: ' Prova ' })).toEqual({ reason: 'Prova' });
  });

  it('concessione: L3 non è un livello concedibile; destinatari in minuscolo', () => {
    const body = { expectedVersion: 0, reason: 'Pilota', evidence: 'Verbale', command: { kind: 'grant', capability: grant } };
    const parsed = policyChangeSchema.parse(body);
    expect(parsed.command.kind === 'grant' && parsed.command.capability.allowedRecipients).toEqual(['@example.test']);
    const l3 = { ...body, command: { kind: 'grant', capability: { ...grant, maxLevel: 'L3' } } };
    expect(policyChangeSchema.safeParse(l3).success).toBe(false);
  });

  it('comandi ammessi e campi sconosciuti rifiutati', () => {
    const base = { expectedVersion: 3, reason: 'x' };
    expect(policyChangeSchema.safeParse({ ...base, command: { kind: 'revoke', agentKey: 'cfo', operationType: 'mail.message.send' } }).success).toBe(true);
    expect(policyChangeSchema.safeParse({ ...base, command: { kind: 'suspend', agentKey: 'cfo', operationType: 'mail.message.send' } }).success).toBe(false);
    expect(policyChangeSchema.safeParse({ ...base, command: { kind: 'execute', agentKey: 'cfo', operationType: 'mail.message.send' } }).success).toBe(false);
    expect(policyChangeSchema.safeParse({ ...base, actor: 'agent', command: { kind: 'revoke', agentKey: 'cfo', operationType: 'mail.message.send' } }).success).toBe(false);
    expect(policyChangeSchema.safeParse({ ...base, expectedVersion: -1, command: { kind: 'revoke', agentKey: 'cfo', operationType: 'mail.message.send' } }).success).toBe(false);
  });

  it('filtri dell\'audit con paginazione', () => {
    expect(auditListQuerySchema.parse({ outcome: 'DENY', ruleCode: 'CAPABILITY_MISSING', limit: '10' })).toEqual({
      outcome: 'DENY',
      ruleCode: 'CAPABILITY_MISSING',
      limit: 10,
      offset: 0,
    });
    expect(auditListQuerySchema.safeParse({ outcome: 'MAYBE' }).success).toBe(false);
    expect(auditListQuerySchema.safeParse({ limit: '1001' }).success).toBe(false);
  });
});
