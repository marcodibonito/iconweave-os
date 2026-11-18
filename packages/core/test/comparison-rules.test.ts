import { describe, expect, it } from 'vitest';
import {
  BENCHMARK_AGENT_KEY,
  BENCHMARK_DATA_CLASS,
  benchmarkTaskKey,
  blindAssignment,
  type CatalogEntryFacts,
  comparisonCapAllows,
  decideComparisonCall,
  findModelTask,
  isBenchmarkTaskKey,
  MODEL_AGENT_KEYS,
  MODEL_TASK_KEY_PATTERN,
  parseComparisonCap,
  parseEurAmount,
  PROPOSED_COMPARISON_CAP_EUR,
} from '../src/index.js';

// Regole pure del confronto tra modelli (D03): voce scelta senza riserva, arresto che nega, ordine cieco, tetto.

const entry = (fields: Partial<CatalogEntryFacts> = {}): CatalogEntryFacts => ({
  id: '00000000-0000-4000-8000-0000000000e1',
  active: true,
  route: 'anthropic_api',
  modelId: 'claude-opus-5-5',
  routeConfig: {},
  capabilities: { structuredOutput: true, maxContextTokens: 200_000 },
  ...fields,
});

describe('attribuzione delle chiamate del confronto', () => {
  it('il compito registrato ha il formato dei compiti ma non è un compito assegnabile', () => {
    const key = benchmarkTaskKey('lead_qualification');
    expect(key).toBe('benchmark.lead_qualification');
    expect(MODEL_TASK_KEY_PATTERN.test(key)).toBe(true);
    expect(findModelTask(key)).toBeNull();
    expect(isBenchmarkTaskKey(key)).toBe(true);
    expect(isBenchmarkTaskKey('cto.system_report')).toBe(false);
    expect(isBenchmarkTaskKey('benchmark.Lead')).toBe(false);
    expect(isBenchmarkTaskKey('benchmark.a.b')).toBe(false);
    expect(() => benchmarkTaskKey('Lead-1')).toThrow();
  });

  it('«benchmark» non è un agente che può avere un modello', () => {
    expect(MODEL_AGENT_KEYS).not.toContain(BENCHMARK_AGENT_KEY);
    expect(BENCHMARK_DATA_CLASS).toBe('public');
  });
});

describe('decisione su una chiamata del confronto', () => {
  it('voce attiva con risposta strutturata: un solo candidato, primo tentativo, mai forzato', () => {
    const decision = decideComparisonCall({ emergencyStopActive: false, entry: entry() });
    expect(decision).toEqual({
      allowed: true,
      candidate: {
        role: 'primary',
        attempt: 1,
        entryId: entry().id,
        route: 'anthropic_api',
        modelId: 'claude-opus-5-5',
        routeConfig: {},
        region: 'us',
        forcedBy: null,
      },
    });
  });

  it("l'arresto di emergenza nega tutto, prima di ogni altro controllo", () => {
    expect(decideComparisonCall({ emergencyStopActive: true, entry: entry() })).toEqual({ allowed: false, code: 'EMERGENCY_STOP' });
    expect(decideComparisonCall({ emergencyStopActive: true, entry: null })).toEqual({ allowed: false, code: 'EMERGENCY_STOP' });
  });

  it('voce assente o disattivata, regione non calcolabile, risposta strutturata mancante', () => {
    expect(decideComparisonCall({ emergencyStopActive: false, entry: null })).toEqual({ allowed: false, code: 'MODEL_INACTIVE' });
    expect(decideComparisonCall({ emergencyStopActive: false, entry: entry({ active: false }) })).toEqual({ allowed: false, code: 'MODEL_INACTIVE' });
    expect(decideComparisonCall({ emergencyStopActive: false, entry: entry({ route: 'sconosciuta' }) })).toEqual({
      allowed: false,
      code: 'MODEL_REGION_UNKNOWN',
    });
    expect(decideComparisonCall({ emergencyStopActive: false, entry: entry({ route: 'openai', routeConfig: {} }) })).toEqual({
      allowed: false,
      code: 'MODEL_REGION_UNKNOWN',
    });
    expect(
      decideComparisonCall({ emergencyStopActive: false, entry: entry({ capabilities: { structuredOutput: false, maxContextTokens: 1 } }) }),
    ).toEqual({ allowed: false, code: 'MODEL_CAPABILITY_MISSING' });
  });

  it('dati pubblici: ogni regione è ammessa; una classe più delicata negherebbe gli Stati Uniti', () => {
    const local = entry({ route: 'lmstudio', modelId: 'qwen3-32b' });
    expect(decideComparisonCall({ emergencyStopActive: false, entry: local })).toMatchObject({ allowed: true, candidate: { region: 'local' } });
    expect(decideComparisonCall({ emergencyStopActive: false, entry: entry(), dataClass: 'personal' })).toEqual({
      allowed: false,
      code: 'MODEL_DATA_CLASS_DENIED',
    });
  });
});

describe('ordine cieco', () => {
  const ids = ['e1', 'e2', 'e3', 'e4'];

  it('etichette A, B, C, D sull\'ordine mescolato dalla sorgente casuale', () => {
    // Fisher–Yates con j = 0 a ogni passo: [e1,e2,e3,e4] → [e4,e2,e3,e1] → [e3,e2,e4,e1] → [e2,e3,e4,e1]
    expect(blindAssignment(ids, () => 0)).toEqual([
      { entryId: 'e2', label: 'A' },
      { entryId: 'e3', label: 'B' },
      { entryId: 'e4', label: 'C' },
      { entryId: 'e1', label: 'D' },
    ]);
    // j = i a ogni passo: nessuno scambio
    expect(blindAssignment(ids, (n) => n - 1).map((a) => a.entryId)).toEqual(ids);
  });

  it('ogni voce una volta sola; numero di voci da 2 a 4; sorgente fuori intervallo rifiutata', () => {
    expect(() => blindAssignment(['e1'], () => 0)).toThrow();
    expect(() => blindAssignment(['e1', 'e2', 'e3', 'e4', 'e5'], () => 0)).toThrow();
    expect(() => blindAssignment(['e1', 'e1'], () => 0)).toThrow();
    expect(() => blindAssignment(['e1', 'e2'], () => 5)).toThrow();
    const result = blindAssignment(['x', 'y', 'z'], (n) => Math.floor(n / 2));
    expect(new Set(result.map((r) => r.entryId))).toEqual(new Set(['x', 'y', 'z']));
    expect(result.map((r) => r.label)).toEqual(['A', 'B', 'C']);
  });
});

describe('tetto del confronto', () => {
  const eur = (text: string) => parseEurAmount(text);

  it('valore proposto dalla scheda D06, tetti ammessi e rifiutati', () => {
    expect(PROPOSED_COMPARISON_CAP_EUR).toBe('100.00');
    expect(parseComparisonCap('100')).toBe(eur('100'));
    expect(parseComparisonCap(' 12.5 ')).toBe(eur('12.5'));
    expect(parseComparisonCap('10000.00')).toBe(eur('10000'));
    for (const bad of ['0', '0.00', '10000.01', '12,50', '-1', '1.234', 'abc', '']) expect(parseComparisonCap(bad), bad).toBeNull();
  });

  it('impegnato più prossima chiamata: arrivare al tetto è ammesso, superarlo no; zero passa sempre', () => {
    expect(comparisonCapAllows({ capEur: eur('10'), committedEur: eur('9.50'), reservationEur: eur('0.50') })).toBe(true);
    expect(comparisonCapAllows({ capEur: eur('10'), committedEur: eur('9.50'), reservationEur: eur('0.51') })).toBe(false);
    expect(comparisonCapAllows({ capEur: eur('10'), committedEur: eur('12'), reservationEur: 0n })).toBe(true);
    expect(() => comparisonCapAllows({ capEur: eur('10'), committedEur: -1n, reservationEur: 0n })).toThrow();
  });
});
