import type { ModelViolationResponse } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import {
  ASSIGNMENT_OUTCOMES,
  CATALOG_OUTCOMES,
  modelAssignmentSpec,
  modelCatalogActiveSpec,
  modelCatalogCreateSpec,
  modelCatalogUpdateSpec,
  modelOverrideRenewSpec,
  modelOverrideRevokeSpec,
  OVERRIDE_OUTCOMES,
  priceInput,
  readOutcome,
  readViolationRefs,
  readViolations,
  routeConfigInput,
  tokensInput,
  violationRefs,
} from './model-forms';

const A = '0b9f3a52-6c1d-4e2f-9a7b-1c2d3e4f5a6b';
const B = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

const violation = (fields: Partial<ModelViolationResponse> = {}): ModelViolationResponse => ({
  taskKey: 'cmo.drafting',
  taskLabel: 'Bozze di offerte ed email',
  dataClass: 'personal',
  entryId: A,
  entryKey: 'opus-api',
  entryLabel: 'Opus',
  region: 'us',
  role: 'primary',
  ...fields,
});

describe('assegnazione', () => {
  it('cambio semplice: riserva vuota ⇒ null, versione dalla pagina, nessuna forzatura', () => {
    const prepared = prepare(modelAssignmentSpec, form({ primaryEntryId: A, fallbackEntryId: '', effort: 'high', expectedVersion: '0' }));
    expect(prepared).toEqual({ ok: true, input: { primaryEntryId: A, fallbackEntryId: null, effort: 'high', expectedVersion: 0 } });
  });

  it('campi mancanti accanto al campo; versione malformata respinta', () => {
    const prepared = prepare(modelAssignmentSpec, form({ primaryEntryId: '', effort: '', expectedVersion: 'x' }));
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) {
      expect(Object.keys(prepared.state.fieldErrors).sort()).toEqual(['effort', 'primaryEntryId']);
      expect(prepared.state.formError).toBeTruthy();
    }
  });

  it('forzatura: motivo e violazioni esattamente come le ha date l\'API', () => {
    const refs = violationRefs([violation(), violation({ role: 'fallback', entryId: B })]);
    expect(refs).toEqual([
      { taskKey: 'cmo.drafting', entryId: A, role: 'primary' },
      { taskKey: 'cmo.drafting', entryId: B, role: 'fallback' },
    ]);
    const prepared = prepare(
      modelAssignmentSpec,
      form({ primaryEntryId: A, fallbackEntryId: B, effort: 'max', expectedVersion: '2', 'force.reason': 'Serve per la prova', 'force.violations': JSON.stringify(refs) }),
    );
    expect(prepared).toEqual({
      ok: true,
      input: { primaryEntryId: A, fallbackEntryId: B, effort: 'max', expectedVersion: 2, force: { reason: 'Serve per la prova', violations: refs } },
    });
  });

  it('forzatura senza motivo ⇒ errore accanto al motivo; elenco rovinato ⇒ errore in cima', () => {
    const noReason = prepare(modelAssignmentSpec, form({ primaryEntryId: A, effort: 'low', expectedVersion: '1', 'force.reason': ' ', 'force.violations': JSON.stringify(violationRefs([violation()])) }));
    expect(noReason.ok).toBe(false);
    if (!noReason.ok) expect(noReason.state.fieldErrors['force.reason']).toBeTruthy();
    const broken = prepare(modelAssignmentSpec, form({ primaryEntryId: A, effort: 'low', expectedVersion: '1', 'force.reason': 'Motivo', 'force.violations': '{non json' }));
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.state.formError).toBeTruthy();
  });

  it('il campo nascosto si legge in modo difensivo: niente chiavi in più', () => {
    expect(readViolationRefs('[{"taskKey":"cmo.drafting","entryId":"x","role":"primary","extra":1}]')).toEqual([{ taskKey: 'cmo.drafting', entryId: 'x', role: 'primary' }]);
    expect(readViolationRefs('{"a":1}')).toEqual([]);
    expect(readViolationRefs('null')).toEqual([]);
  });
});

describe('violazioni nel 409', () => {
  it('elenco ben formato ⇒ le righe, solo con i campi dei contratti', () => {
    expect(readViolations({ code: 'MODEL_DATA_CLASS_VIOLATION', violations: [{ ...violation(), extra: '<script>' }] })).toEqual([violation()]);
    expect(readViolations({ violations: [violation({ region: null })] })).toEqual([violation({ region: null })]);
  });

  it('una riga malformata, elenco vuoto o assente ⇒ null (la conferma deve ripetere l\'elenco esatto)', () => {
    expect(readViolations({ violations: [violation(), { ...violation(), dataClass: 'segreti' }] })).toBeNull();
    expect(readViolations({ violations: [{ ...violation(), taskKey: 'altro.compito' }] })).toBeNull();
    expect(readViolations({ violations: [{ ...violation(), region: 'mars' }] })).toBeNull();
    expect(readViolations({ violations: [] })).toBeNull();
    expect(readViolations({ message: 'x' })).toBeNull();
    expect(readViolations(null)).toBeNull();
  });
});

describe('catalogo', () => {
  const base = {
    key: 'fable-eu',
    label: 'Fable su Bedrock',
    modelId: 'eu.anthropic.fable-5-2',
    retention: 'zero',
    inputPricePerMTok: '3,00',
    outputPricePerMTok: '15',
    priceCurrency: 'USD',
    pricesAsOf: '2026-11-17',
    'capabilities.maxContextTokens': '200.000',
  };

  it('Bedrock manda la regione AWS; l\'API diretta una configurazione vuota; prezzi con il punto, token senza separatori', () => {
    const bedrock = prepare(modelCatalogCreateSpec, form({ ...base, route: 'anthropic_bedrock', 'routeConfig.awsRegion': ' eu-central-1 ', dpa: 'on', 'capabilities.structuredOutput': 'on' }));
    expect(bedrock).toEqual({
      ok: true,
      input: {
        key: 'fable-eu',
        label: 'Fable su Bedrock',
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
      },
    });
    const direct = prepare(modelCatalogCreateSpec, form({ ...base, route: 'anthropic_api', 'routeConfig.awsRegion': 'eu-central-1' }));
    expect(direct.ok && direct.input.routeConfig).toEqual({});
    expect(direct.ok && direct.input.dpa).toBe(false);
  });

  it('OpenAI e OpenRouter mandano solo l\'endpoint; LM Studio una configurazione vuota; mai un indirizzo', () => {
    for (const route of ['openai', 'openrouter'] as const) {
      const prepared = prepare(
        modelCatalogCreateSpec,
        form({ ...base, route, modelId: 'gpt-5.1', 'routeConfig.endpoint': ' eu ', 'routeConfig.awsRegion': 'eu-west-1', 'routeConfig.baseUrl': 'http://x' }),
      );
      expect(prepared.ok && prepared.input.routeConfig, route).toEqual({ endpoint: 'eu' });
    }
    // Endpoint non scelto: lo schema lo lascia passare, l'API lo respinge con `routeConfig.endpoint` accanto al campo.
    const empty = prepare(modelCatalogCreateSpec, form({ ...base, route: 'openai', modelId: 'gpt-5.1' }));
    expect(empty.ok && empty.input.routeConfig).toEqual({ endpoint: '' });
    const local = prepare(modelCatalogCreateSpec, form({ ...base, route: 'lmstudio', modelId: 'qwen3-32b@q4_k_m', 'routeConfig.endpoint': 'eu', inputPricePerMTok: '0', outputPricePerMTok: '0' }));
    expect(local.ok && local.input).toMatchObject({ route: 'lmstudio', routeConfig: {}, inputPricePerMTok: '0', outputPricePerMTok: '0' });
    expect(routeConfigInput('anthropic_api', form({ 'routeConfig.endpoint': 'eu' }))).toEqual({});
    expect(modelCatalogCreateSpec.fields).toContain('routeConfig.endpoint');
  });

  it('prezzo e token non validi ⇒ errore accanto al campo', () => {
    const bad = prepare(modelCatalogCreateSpec, form({ ...base, route: 'anthropic_api', inputPricePerMTok: 'tre', 'capabilities.maxContextTokens': '1e6' }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.state.fieldErrors.inputPricePerMTok).toBeTruthy();
      expect(bad.state.fieldErrors['capabilities.maxContextTokens']).toBeTruthy();
    }
    expect(priceInput(' 1,5 ')).toBe('1.5');
    expect(Number.isNaN(tokensInput('12a'))).toBe(true);
    expect(tokensInput("1'000")).toBe(1000);
  });

  it('modifica: solo i campi ammessi, con la versione; attivazione con il solo campo active', () => {
    const update = prepare(modelCatalogUpdateSpec, form({ ...base, expectedVersion: '4', key: 'ignorata', route: 'anthropic_api' }));
    expect(update.ok).toBe(true);
    if (update.ok) {
      expect(update.input).not.toHaveProperty('key');
      expect(update.input).not.toHaveProperty('route');
      expect(update.input).not.toHaveProperty('modelId');
      expect(update.input.expectedVersion).toBe(4);
    }
    expect(prepare(modelCatalogActiveSpec, form({ expectedVersion: '4', active: 'false' }))).toEqual({ ok: true, input: { expectedVersion: 4, active: false } });
  });
});

describe('forzature', () => {
  it('revoca con nota facoltativa; rinnovo con motivo obbligatorio', () => {
    expect(prepare(modelOverrideRevokeSpec, form({ note: '' })).ok).toBe(true);
    expect(prepare(modelOverrideRevokeSpec, form({ note: 'x'.repeat(501) })).ok).toBe(false);
    const renew = prepare(modelOverrideRenewSpec, form({ reason: '' }));
    expect(renew.ok).toBe(false);
    if (!renew.ok) expect(renew.state.fieldErrors.reason).toBeTruthy();
  });
});

describe('esiti', () => {
  it('solo i valori noti', () => {
    expect(readOutcome(ASSIGNMENT_OUTCOMES, 'assegnazione-forzata')).toBe('assegnazione-forzata');
    expect(readOutcome(CATALOG_OUTCOMES, ['voce-creata'])).toBe('voce-creata');
    expect(readOutcome(OVERRIDE_OUTCOMES, 'toString')).toBeNull();
    expect(readOutcome(OVERRIDE_OUTCOMES, undefined)).toBeNull();
  });
});
