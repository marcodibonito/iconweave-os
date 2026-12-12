import { describe, expect, it } from 'vitest';
import {
  AUDIT_KINDS,
  auditListQuerySchema,
  entryConnectionState,
  MODEL_AUDIT_KINDS,
  MODEL_OVERRIDE_STATUSES,
  modelAssignmentUpdateSchema,
  modelCallListQuerySchema,
  modelCatalogCreateSchema,
  modelCatalogListQuerySchema,
  modelCatalogUpdateSchema,
  modelOverrideListQuerySchema,
  modelOverrideRenewSchema,
  modelOverrideRevokeSchema,
  modelPriceSchema,
} from '../src/index.js';

// Un modello per agente (puntata 26): forma delle richieste. Le regole (classe dei dati, regione, forzature) le applica
// l'API con `@iconweave/core`; qui solo che cosa entra.

const entry = {
  key: 'fable-bedrock-eu',
  label: 'Fable 5.2 su Bedrock (Francoforte)',
  route: 'anthropic_bedrock',
  modelId: 'eu.anthropic.fable-5-2',
  routeConfig: { awsRegion: 'eu-central-1' },
  retention: 'zero',
  dpa: true,
  inputPricePerMTok: '3.00',
  outputPricePerMTok: '15',
  priceCurrency: 'USD',
  pricesAsOf: '2026-11-17',
  capabilities: { structuredOutput: true, maxContextTokens: 200000 },
};

const firstPath = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) => result.error?.issues[0]?.path.join('.');

describe('catalogo', () => {
  it('una voce completa passa; la configurazione è facoltativa (vuota per l\'API diretta)', () => {
    expect(modelCatalogCreateSchema.parse(entry)).toMatchObject({ key: 'fable-bedrock-eu', routeConfig: { awsRegion: 'eu-central-1' } });
    const { routeConfig: _omit, ...direct } = entry;
    expect(modelCatalogCreateSchema.parse({ ...direct, route: 'anthropic_api', modelId: 'claude-fable-5-2' }).routeConfig).toEqual({});
  });

  it('prezzi solo come stringhe decimali, mai numeri; al più 6 + 6 cifre', () => {
    for (const ok of ['0', '3', '3.00', '0.000001', '999999.999999']) expect(modelPriceSchema.safeParse(ok).success, ok).toBe(true);
    for (const bad of [3, '3,00', '-1', '1e3', '1234567', '0.0000001', '', ' ', 'abc']) {
      expect(modelPriceSchema.safeParse(bad).success, String(bad)).toBe(false);
    }
  });

  it('chiave, strada, conservazione, valuta e capacità controllate', () => {
    expect(firstPath(modelCatalogCreateSchema.safeParse({ ...entry, key: 'Fable' }))).toBe('key');
    expect(firstPath(modelCatalogCreateSchema.safeParse({ ...entry, route: 'azure_openai' }))).toBe('route');
    expect(firstPath(modelCatalogCreateSchema.safeParse({ ...entry, retention: 'forever' }))).toBe('retention');
    expect(firstPath(modelCatalogCreateSchema.safeParse({ ...entry, priceCurrency: 'GBP' }))).toBe('priceCurrency');
    expect(firstPath(modelCatalogCreateSchema.safeParse({ ...entry, modelId: 'spazi non ammessi' }))).toBe('modelId');
    expect(firstPath(modelCatalogCreateSchema.safeParse({ ...entry, capabilities: { structuredOutput: true, maxContextTokens: 0 } }))).toBe(
      'capabilities.maxContextTokens',
    );
    expect(modelCatalogCreateSchema.safeParse({ ...entry, capabilities: { structuredOutput: true, maxContextTokens: 1, extra: 1 } }).success).toBe(false);
    expect(modelCatalogCreateSchema.safeParse({ ...entry, routeConfig: [] }).success).toBe(false);
    expect(modelCatalogCreateSchema.safeParse({ ...entry, apiKey: 'x' }).success).toBe(false);
  });

  it('la modifica non cambia chiave, strada, modello né configurazione: «crea una voce nuova»', () => {
    for (const field of ['key', 'route', 'modelId', 'routeConfig']) {
      const result = modelCatalogUpdateSchema.safeParse({ expectedVersion: 1, [field]: (entry as Record<string, unknown>)[field] });
      expect(result.success, field).toBe(false);
      expect(firstPath(result), field).toBe(field);
      expect(result.error?.issues[0]?.message, field).toMatch(/crea una voce nuova/);
    }
  });

  it('la modifica chiede la versione e almeno un campo', () => {
    expect(modelCatalogUpdateSchema.parse({ expectedVersion: 1, active: false })).toEqual({ expectedVersion: 1, active: false });
    expect(modelCatalogUpdateSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(modelCatalogUpdateSchema.safeParse({ active: false }).success).toBe(false);
    expect(modelCatalogUpdateSchema.safeParse({ expectedVersion: 0, active: false }).success).toBe(false);
  });

  it('filtro active nell\'indirizzo: true o false', () => {
    expect(modelCatalogListQuerySchema.parse({ active: 'true' })).toMatchObject({ active: true, limit: 50, offset: 0 });
    expect(modelCatalogListQuerySchema.parse({ active: 'false' }).active).toBe(false);
    expect(modelCatalogListQuerySchema.safeParse({ active: 'sì' }).success).toBe(false);
    expect(modelCatalogListQuerySchema.safeParse({ limit: '1001' }).success).toBe(false);
  });
});

describe('assegnazioni e forzature', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const assignment = { primaryEntryId: id, fallbackEntryId: null, effort: 'high', expectedVersion: 0 };

  it('assegnazione senza e con forzatura', () => {
    expect(modelAssignmentUpdateSchema.parse(assignment)).toEqual(assignment);
    const forced = { ...assignment, force: { reason: 'Prova con dati finti', violations: [{ taskKey: 'cmo.drafting', entryId: id, role: 'primary' }] } };
    expect(modelAssignmentUpdateSchema.parse(forced).force?.violations).toHaveLength(1);
  });

  it('motivo della forzatura obbligatorio, al più 2000 caratteri; elenco non vuoto', () => {
    const force = (reason: string, violations: unknown[] = [{ taskKey: 'cmo.drafting', entryId: id, role: 'primary' }]) =>
      modelAssignmentUpdateSchema.safeParse({ ...assignment, force: { reason, violations } });
    expect(firstPath(force('   '))).toBe('force.reason');
    expect(firstPath(force('x'.repeat(2001)))).toBe('force.reason');
    expect(force('x'.repeat(2000)).success).toBe(true);
    expect(firstPath(force('motivo', []))).toBe('force.violations');
    expect(firstPath(force('motivo', [{ taskKey: 'cmo.drafting', entryId: id, role: 'riserva' }]))).toBe('force.violations.0.role');
  });

  it('livello, versione e identificativi controllati', () => {
    expect(firstPath(modelAssignmentUpdateSchema.safeParse({ ...assignment, effort: 'ultra' }))).toBe('effort');
    expect(firstPath(modelAssignmentUpdateSchema.safeParse({ ...assignment, expectedVersion: -1 }))).toBe('expectedVersion');
    expect(firstPath(modelAssignmentUpdateSchema.safeParse({ ...assignment, primaryEntryId: 'x' }))).toBe('primaryEntryId');
    expect(firstPath(modelAssignmentUpdateSchema.safeParse({ ...assignment, fallbackEntryId: undefined }))).toBe('fallbackEntryId');
  });

  it('revoca con nota facoltativa (vuota ⇒ null, al più 500); rinnovo con motivo', () => {
    expect(modelOverrideRevokeSchema.parse({})).toEqual({});
    expect(modelOverrideRevokeSchema.parse({ note: '  ' })).toEqual({ note: null });
    expect(modelOverrideRevokeSchema.parse({ note: ' Basta ' })).toEqual({ note: 'Basta' });
    expect(modelOverrideRevokeSchema.safeParse({ note: 'x'.repeat(501) }).success).toBe(false);
    expect(modelOverrideRenewSchema.safeParse({ reason: '' }).success).toBe(false);
    expect(modelOverrideRenewSchema.parse({ reason: 'Ancora necessaria' })).toEqual({ reason: 'Ancora necessaria' });
  });

  it('filtri di forzature e chiamate', () => {
    expect(MODEL_OVERRIDE_STATUSES).toEqual(['active', 'expired', 'revoked', 'superseded']);
    expect(modelOverrideListQuerySchema.parse({ status: 'superseded', agentKey: 'cmo' })).toMatchObject({ status: 'superseded', agentKey: 'cmo' });
    expect(modelOverrideListQuerySchema.safeParse({ status: 'altro' }).success).toBe(false);
    expect(modelOverrideListQuerySchema.safeParse({ agentKey: 'notifier' }).success).toBe(false);
    expect(modelCallListQuerySchema.parse({ forced: 'true', status: 'denied', taskKey: 'cmo.drafting' })).toMatchObject({ forced: true, status: 'denied' });
    expect(modelCallListQuerySchema.safeParse({ taskKey: 'drafting' }).success).toBe(false);
  });

  it('tipi d\'audit del proprietario', () => {
    expect(MODEL_AUDIT_KINDS).toEqual(['model_catalog_changed', 'model_assignment_changed', 'model_override_created', 'model_override_revoked', 'model_budget_changed', 'agent_budget_changed']);
  });

  it('i tipi d\'audit dei modelli sono anche in AUDIT_KINDS e si filtrano nell\'elenco dell\'audit', () => {
    for (const kind of MODEL_AUDIT_KINDS) {
      expect(AUDIT_KINDS).toContain(kind);
      expect(auditListQuerySchema.parse({ kind })).toMatchObject({ kind });
    }
  });
});

describe('strade compatibili OpenAI', () => {
  it('le strade nuove passano lo schema; la configurazione la controlla l\'API con checkRouteConfig', () => {
    for (const [route, modelId, routeConfig] of [
      ['openai', 'gpt-5.1', { endpoint: 'eu' }],
      ['openrouter', 'anthropic/claude-opus-5-5', { endpoint: 'global' }],
      ['lmstudio', 'qwen3-32b@q4_k_m', {}],
    ] as const) {
      expect(modelCatalogCreateSchema.parse({ ...entry, route, modelId, routeConfig })).toMatchObject({ route, modelId, routeConfig });
    }
    expect(modelCatalogCreateSchema.parse({ ...entry, route: 'lmstudio', modelId: 'qwen3', routeConfig: undefined }).routeConfig).toEqual({});
    expect(firstPath(modelCatalogCreateSchema.safeParse({ ...entry, route: 'chatgpt_plus' }))).toBe('route');
  });

  it('collegamento della voce: strada e, per OpenAI e OpenRouter, l\'endpoint', () => {
    const openaiGlobal = { configured: 'yes', endpoints: ['global'] } as const;
    expect(entryConnectionState({ route: 'openai', endpoint: 'eu' }, openaiGlobal)).toEqual({ route: 'yes', endpoint: 'no', reauthorizationRequired: false });
    expect(entryConnectionState({ route: 'openai', endpoint: 'global' }, openaiGlobal)).toEqual({ route: 'yes', endpoint: 'yes', reauthorizationRequired: false });
    expect(entryConnectionState({ route: 'openrouter', endpoint: 'eu' }, { configured: 'no', endpoints: [] })).toEqual({ route: 'no', endpoint: 'no', reauthorizationRequired: false });
    expect(entryConnectionState({ route: 'openrouter', endpoint: 'eu' }, null)).toEqual({ route: 'unknown', endpoint: 'unknown', reauthorizationRequired: false });
    expect(entryConnectionState({ route: 'openai', endpoint: null }, openaiGlobal)).toEqual({ route: 'yes', endpoint: 'unknown', reauthorizationRequired: false });
    expect(entryConnectionState({ route: 'lmstudio', endpoint: null }, { configured: 'yes', endpoints: [] })).toEqual({ route: 'yes', endpoint: null, reauthorizationRequired: false });
    expect(entryConnectionState({ route: 'anthropic_api', endpoint: null }, undefined)).toEqual({ route: 'unknown', endpoint: null, reauthorizationRequired: false });
  });

  it('collegamento della voce: «da riautorizzare» solo per ChatGPT con l’abbonamento configurata', () => {
    const reauth = { configured: 'yes', endpoints: [], reauthorizationRequired: true } as const;
    expect(entryConnectionState({ route: 'openai_chatgpt', endpoint: null }, reauth)).toEqual({ route: 'yes', endpoint: null, reauthorizationRequired: true });
    expect(entryConnectionState({ route: 'openai_chatgpt', endpoint: null }, { configured: 'yes', endpoints: [] })).toEqual({
      route: 'yes',
      endpoint: null,
      reauthorizationRequired: false,
    });
    expect(entryConnectionState({ route: 'openai_chatgpt', endpoint: null }, { ...reauth, configured: 'no' }).reauthorizationRequired).toBe(false);
    expect(entryConnectionState({ route: 'openai_chatgpt', endpoint: null }, null)).toEqual({ route: 'unknown', endpoint: null, reauthorizationRequired: false });
    // Il segno su un'altra strada non vale.
    expect(entryConnectionState({ route: 'lmstudio', endpoint: null }, reauth).reauthorizationRequired).toBe(false);
  });

  it('openai_chatgpt è una strada del catalogo; la configurazione la controlla l’API', () => {
    expect(modelCatalogCreateSchema.parse({ ...entry, route: 'openai_chatgpt', modelId: 'gpt-5.1', routeConfig: {} })).toMatchObject({
      route: 'openai_chatgpt',
      routeConfig: {},
    });
  });
});
