import {
  MODEL_AGENT_KEY_VALUES,
  MODEL_CANDIDATE_REJECTIONS,
  MODEL_DATA_CLASSES,
  MODEL_DATA_REGIONS,
  MODEL_DENY_CODE_VALUES,
  MODEL_EFFORT_VALUES,
  MODEL_ENDPOINT_ROUTE_VALUES,
  MODEL_ENDPOINT_VALUES,
  MODEL_OVERRIDE_TTL_DAYS,
  MODEL_PRICE_CURRENCY_VALUES,
  MODEL_PRICE_TEXT_PATTERN,
  MODEL_RETENTION_VALUES,
  MODEL_ROUTE_VALUES,
  MODEL_TASK_KEYS,
  OVERRIDE_RENEW_WINDOW_DAYS as CONTRACT_RENEW_WINDOW_DAYS,
} from '@iconweave/contracts';
import {
  DATA_CLASSES,
  DATA_REGIONS,
  ENDPOINT_ROUTES,
  MODEL_AGENT_KEYS,
  MODEL_ENDPOINTS,
  MODEL_DENY_CODES,
  MODEL_EFFORTS,
  MODEL_PRICE_CURRENCIES,
  MODEL_PRICE_PATTERN,
  MODEL_RETENTIONS,
  MODEL_ROUTES,
  MODEL_TASKS,
  OVERRIDE_RENEW_WINDOW_DAYS,
  OVERRIDE_TTL_DAYS,
} from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { entryEndpoint, formatPrice, regionInfo, renewalBlock, routeConnections } from './model-view.js';

// Copie dei valori di `@iconweave/core` nei contratti (che non dipendono da core) e regole pure di presentazione.

describe('contratti allineati a @iconweave/core', () => {
  it('stessi valori, stesso ordine', () => {
    expect(MODEL_DATA_CLASSES).toEqual(DATA_CLASSES);
    expect(MODEL_DATA_REGIONS).toEqual(DATA_REGIONS);
    expect(MODEL_ROUTE_VALUES).toEqual(MODEL_ROUTES);
    expect(MODEL_ENDPOINT_VALUES).toEqual(MODEL_ENDPOINTS);
    expect(MODEL_ENDPOINT_ROUTE_VALUES).toEqual(ENDPOINT_ROUTES);
    expect(MODEL_EFFORT_VALUES).toEqual(MODEL_EFFORTS);
    expect(MODEL_RETENTION_VALUES).toEqual(MODEL_RETENTIONS);
    expect(MODEL_PRICE_CURRENCY_VALUES).toEqual(MODEL_PRICE_CURRENCIES);
    expect(MODEL_PRICE_TEXT_PATTERN.source).toBe(MODEL_PRICE_PATTERN.source);
    expect(MODEL_TASK_KEYS).toEqual(Object.keys(MODEL_TASKS).sort());
    expect(MODEL_AGENT_KEY_VALUES).toEqual(MODEL_AGENT_KEYS);
    expect(MODEL_DENY_CODE_VALUES).toEqual(MODEL_DENY_CODES);
    expect(MODEL_CANDIDATE_REJECTIONS.every((code) => (MODEL_DENY_CODES as readonly string[]).includes(code))).toBe(true);
    expect(MODEL_OVERRIDE_TTL_DAYS).toBe(OVERRIDE_TTL_DAYS);
    // La finestra del rinnovo è la stessa dell'avviso Telegram della forzatura in scadenza.
    expect(CONTRACT_RENEW_WINDOW_DAYS).toBe(OVERRIDE_RENEW_WINDOW_DAYS);
  });
});

describe('prezzi', () => {
  it('almeno due decimali, senza zeri finali oltre', () => {
    expect(formatPrice('3.000000')).toBe('3.00');
    expect(formatPrice('0.300000')).toBe('0.30');
    expect(formatPrice('1.234500')).toBe('1.2345');
    expect(formatPrice('15')).toBe('15.00');
    expect(formatPrice('0.000001')).toBe('0.000001');
  });
});

describe('regione', () => {
  it('calcolata dal codice, con il motivo quando non si calcola', () => {
    expect(regionInfo('anthropic_api', 'claude-x', {})).toEqual({ region: 'us', regionProblem: null });
    expect(regionInfo('anthropic_bedrock', 'eu.anthropic.x', { awsRegion: 'eu-central-1' })).toEqual({ region: 'eu', regionProblem: null });
    expect(regionInfo('anthropic_bedrock', 'global.anthropic.x', { awsRegion: 'eu-central-1' }).region).toBe('us');
    expect(regionInfo('anthropic_bedrock', 'anthropic.x', {}).region).toBeNull();
    expect(regionInfo('anthropic_bedrock', 'anthropic.x', {}).regionProblem).toMatch(/regione AWS/);
    expect(regionInfo('altro', 'x', {}).regionProblem).toBe('Strada sconosciuta.');
  });

  it('strade compatibili OpenAI: regione dall\'endpoint, LM Studio locale, configurazione sbagliata col motivo', () => {
    expect(regionInfo('openai', 'gpt-5.1', { endpoint: 'global' })).toEqual({ region: 'us', regionProblem: null });
    expect(regionInfo('openai', 'gpt-5.1', { endpoint: 'eu' })).toEqual({ region: 'eu', regionProblem: null });
    expect(regionInfo('openrouter', 'openai/gpt-5.1', { endpoint: 'global' })).toEqual({ region: 'us', regionProblem: null });
    expect(regionInfo('openrouter', 'anthropic/claude-opus-5-5', { endpoint: 'eu' })).toEqual({ region: 'eu', regionProblem: null });
    expect(regionInfo('lmstudio', 'qwen3-32b@q4_k_m', {})).toEqual({ region: 'local', regionProblem: null });
    expect(regionInfo('openai', 'gpt-5.1', {}).regionProblem).toMatch(/endpoint/);
    expect(regionInfo('lmstudio', 'x', { baseUrl: 'http://10.0.0.1' }).regionProblem).toMatch(/LM Studio/);
  });

  it('endpoint della voce solo per openai e openrouter', () => {
    expect(entryEndpoint('openai', { endpoint: 'eu' })).toBe('eu');
    expect(entryEndpoint('openrouter', { endpoint: 'global' })).toBe('global');
    expect(entryEndpoint('openai', { endpoint: 'mars' })).toBeNull();
    expect(entryEndpoint('lmstudio', {})).toBeNull();
    expect(entryEndpoint('anthropic_bedrock', { awsRegion: 'eu-west-1' })).toBeNull();
  });
});

describe('stato delle strade', () => {
  const at = '2026-11-17 10:00:00+00';
  const toIso = (value: string | null) => (value === null ? null : 'ISO');

  it('una riga per strada, sconosciuta senza dichiarazione, endpoint noti e in ordine', () => {
    const rows = [
      { route: 'openai', configured: true, endpoints: ['global'], declaredAt: at },
      { route: 'openrouter', configured: true, endpoints: ['global', 'eu', 'mars'], declaredAt: at },
      { route: 'lmstudio', configured: false, endpoints: [], declaredAt: at },
      { route: 'sconosciuta', configured: true, endpoints: [], declaredAt: at },
    ];
    expect(routeConnections(rows, toIso)).toEqual([
      { route: 'anthropic_api', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
      { route: 'anthropic_bedrock', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
      { route: 'openai', configured: 'yes', endpoints: ['global'], reauthorizationRequired: false, declaredAt: 'ISO' },
      { route: 'openrouter', configured: 'yes', endpoints: ['eu', 'global'], reauthorizationRequired: false, declaredAt: 'ISO' },
      { route: 'lmstudio', configured: 'no', endpoints: [], reauthorizationRequired: false, declaredAt: 'ISO' },
      { route: 'openai_chatgpt', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
    ]);
  });

  it('«da riautorizzare» solo per ChatGPT con l’abbonamento e solo se configurata', () => {
    const chatgpt = (configured: boolean, reauthorizationRequired: boolean | null | undefined) =>
      routeConnections([{ route: 'openai_chatgpt', configured, endpoints: [], reauthorizationRequired, declaredAt: at }], toIso).find(
        (row) => row.route === 'openai_chatgpt',
      );
    expect(chatgpt(true, true)).toEqual({ route: 'openai_chatgpt', configured: 'yes', endpoints: [], reauthorizationRequired: true, declaredAt: 'ISO' });
    expect(chatgpt(true, false)?.reauthorizationRequired).toBe(false);
    expect(chatgpt(true, null)?.reauthorizationRequired).toBe(false);
    expect(chatgpt(true, undefined)?.reauthorizationRequired).toBe(false);
    // Una riga incoerente (non configurata ma segnata) non diventa mai «da riautorizzare».
    expect(chatgpt(false, true)?.reauthorizationRequired).toBe(false);
    // Su un'altra strada il segno non vale.
    const other = routeConnections([{ route: 'openai', configured: true, endpoints: ['global'], reauthorizationRequired: true, declaredAt: at }], toIso);
    expect(other.every((row) => row.reauthorizationRequired === false)).toBe(true);
  });
});

describe('rinnovo di una forzatura', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  const day = 86_400_000;
  const us = { id: 'us', route: 'anthropic_api', modelId: 'claude-x', routeConfig: {} };
  const eu = { id: 'eu', route: 'anthropic_bedrock', modelId: 'eu.anthropic.x', routeConfig: { awsRegion: 'eu-west-1' } };
  const base = {
    override: { id: 'o1', taskKey: 'cmo.drafting', entryId: 'us', expiresAt: new Date(now.getTime() - day), revokedAt: null },
    agentKey: 'cmo',
    current: { primary: us, fallback: null },
    siblings: [],
    now,
  };

  it('scaduta e ancora necessaria ⇒ ammesso', () => {
    expect(renewalBlock(base)).toBeNull();
  });

  it('attiva: solo negli ultimi 7 giorni', () => {
    expect(renewalBlock({ ...base, override: { ...base.override, expiresAt: new Date(now.getTime() + 8 * day) } })).toBe('TOO_EARLY');
    expect(renewalBlock({ ...base, override: { ...base.override, expiresAt: new Date(now.getTime() + 7 * day) } })).toBeNull();
  });

  it('revocata, voce non più assegnata, classe che ora ammette, forzatura più recente', () => {
    expect(renewalBlock({ ...base, override: { ...base.override, revokedAt: now } })).toBe('REVOKED');
    expect(renewalBlock({ ...base, current: { primary: eu, fallback: null } })).toBe('NOT_IN_ASSIGNMENT');
    expect(renewalBlock({ ...base, current: null })).toBe('NOT_IN_ASSIGNMENT');
    expect(renewalBlock({ ...base, override: { ...base.override, entryId: 'eu' }, current: { primary: eu, fallback: null } })).toBe('NOT_NEEDED');
    expect(renewalBlock({ ...base, siblings: [{ id: 'o2', expiresAt: new Date(now.getTime() + day), revokedAt: null }] })).toBe('NEWER_OVERRIDE');
    expect(renewalBlock({ ...base, siblings: [{ id: 'o2', expiresAt: new Date(now.getTime() + day), revokedAt: now }] })).toBeNull();
  });

  it('la riserva conta come voce dell\'assegnazione', () => {
    expect(renewalBlock({ ...base, current: { primary: eu, fallback: us } })).toBeNull();
  });
});
