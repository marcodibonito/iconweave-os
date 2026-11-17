import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { prepare } from '../../lib/crm-forms';
import { modelAssignmentSpec, modelCatalogCreateSpec, readViolations, violationRefs } from '../../lib/model-forms';
import * as demo from './models-preview-data';

// La demo dei modelli usa lo stesso schema della pagina vera: un identificativo dimostrativo che non lo passa fermerebbe
// il modulo prima del pannello delle violazioni («Identificativo non valido»).

const IDS = [
  demo.DEMO_OPUS_ID,
  demo.DEMO_FABLE_ID,
  demo.DEMO_ASSIGNMENT_ID,
  demo.DEMO_OVERRIDE_ID,
  demo.DEMO_EXPIRED_OVERRIDE_ID,
  demo.DEMO_OPENAI_EU_ID,
  demo.DEMO_OPENROUTER_GLOBAL_ID,
  demo.DEMO_LMSTUDIO_ID,
  demo.DEMO_CHATGPT_PLAN_ID,
];

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe('dati dimostrativi dei modelli', () => {
  it('le scelte predefinite della demo passano lo schema del modulo', () => {
    for (const id of IDS) {
      expect(prepare(modelAssignmentSpec, form({ primaryEntryId: id, fallbackEntryId: '', effort: 'high', expectedVersion: '2' })).ok, id).toBe(true);
    }
    const prepared = prepare(modelAssignmentSpec, form({ primaryEntryId: demo.DEMO_OPUS_ID, fallbackEntryId: demo.DEMO_FABLE_ID, effort: 'high', expectedVersion: '2' }));
    expect(prepared.ok).toBe(true);
  });

  it('la conferma della forzatura con le violazioni dimostrative passa lo schema', () => {
    expect(readViolations({ violations: demo.DEMO_VIOLATIONS })).toEqual(demo.DEMO_VIOLATIONS);
    const prepared = prepare(
      modelAssignmentSpec,
      form({
        primaryEntryId: demo.DEMO_OPUS_ID,
        fallbackEntryId: demo.DEMO_FABLE_ID,
        effort: 'high',
        expectedVersion: '2',
        'force.reason': 'Prova (demo)',
        'force.violations': JSON.stringify(violationRefs(demo.DEMO_VIOLATIONS)),
      }),
    );
    expect(prepared.ok).toBe(true);
  });

  it('una voce dimostrativa per ciascuna strada nuova, marcata «(demo)», con identificativi finti e distinti', () => {
    expect(demo.DEMO_CATALOG.map((entry) => entry.route)).toEqual(['openai', 'openrouter', 'lmstudio', 'openai_chatgpt']);
    expect(new Set(IDS).size).toBe(IDS.length);
    for (const entry of demo.DEMO_CATALOG) {
      expect(entry.label, entry.key).toMatch(/\(demo\)$/);
      expect(entry.id, entry.key).toMatch(/^00000000-0000-4000-8000-/);
    }
    const lmstudio = demo.DEMO_CATALOG.find((entry) => entry.route === 'lmstudio');
    expect(lmstudio).toMatchObject({ region: 'local', endpoint: null, inputPricePerMTok: '0.00', outputPricePerMTok: '0.00' });
  });

  it('ChatGPT con l’abbonamento: voce …d009 da riautorizzare, con prezzo 0, e collegamento demo da riautorizzare', () => {
    expect(demo.DEMO_CHATGPT_PLAN_ID).toMatch(/d009$/);
    expect(demo.DEMO_CATALOG.find((entry) => entry.id === demo.DEMO_CHATGPT_PLAN_ID)).toMatchObject({
      route: 'openai_chatgpt',
      routeConfig: {},
      endpoint: null,
      region: 'us',
      connection: { route: 'yes', endpoint: null, reauthorizationRequired: true },
      inputPricePerMTok: '0.00',
      outputPricePerMTok: '0.00',
    });
    expect(demo.DEMO_CONNECTION.routes.map((row) => row.route)).toEqual(['anthropic_api', 'anthropic_bedrock', 'openai', 'openrouter', 'lmstudio', 'openai_chatgpt']);
    expect(demo.DEMO_CONNECTION.routes.filter((row) => row.reauthorizationRequired).map((row) => row.route)).toEqual(['openai_chatgpt']);
  });

  it('il modulo del catalogo della demo accetta la strada ChatGPT con l’abbonamento senza configurazione', () => {
    const prepared = prepare(
      modelCatalogCreateSpec,
      form({
        key: 'gpt-chatgpt-plan',
        label: 'GPT con l’abbonamento (demo)',
        route: 'openai_chatgpt',
        modelId: 'gpt-demo',
        'routeConfig.endpoint': 'eu',
        retention: 'standard',
        priceCurrency: 'USD',
        inputPricePerMTok: '0',
        outputPricePerMTok: '0',
        pricesAsOf: '2026-11-17',
        'capabilities.maxContextTokens': '200000',
      }),
    );
    expect(prepared.ok).toBe(true);
    if (prepared.ok) expect(prepared.input.routeConfig).toEqual({});
  });

  it('la demo e la sua azione non scrivono identificativi a mano', () => {
    for (const file of ['./models-preview.tsx', './actions.ts']) {
      const text = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(text, file).not.toMatch(/\b(id|entryId): '/);
    }
  });
});
