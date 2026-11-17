import { describe, expect, it } from 'vitest';
import { modelProvidersSetup, readModelConfig } from './config.js';

// Strade verso i modelli dalla configurazione del worker: registrate solo se configurate, mai i valori nel log.

const FAKE_KEY = 'chiave-finta-solo-per-le-prove';
const FAKE_EU_KEY = 'chiave-finta-europea-solo-per-le-prove';

const NONE = {
  anthropic_api: false,
  anthropic_bedrock: false,
  openai: false,
  openrouter: false,
  lmstudio: false,
};

describe('configurazione dei modelli', () => {
  it('niente variabili ⇒ nessuna strada', () => {
    const config = readModelConfig({});
    expect(config).toEqual({
      anthropicApiKey: null,
      bedrock: false,
      openaiApiKeys: {},
      openrouterApiKey: null,
      lmstudioBaseUrl: null,
      lmstudioApiKey: null,
      lmstudioRejected: null,
    });
    const setup = modelProvidersSetup(config);
    expect(setup.providers).toEqual([]);
    expect(setup.routes).toEqual(NONE);
    expect(setup.declarations.openai).toEqual({ configured: false, endpoints: [] });
    expect(setup.status).toBe('modelli non configurati (nessuna chiave o strada impostata)');
  });

  it('chiave dell’API diretta ⇒ solo anthropic_api; la chiave non compare nella riga di avvio', () => {
    const setup = modelProvidersSetup(readModelConfig({ ANTHROPIC_API_KEY: ` ${FAKE_KEY} ` }));
    expect(setup.providers.map((p) => p.route)).toEqual(['anthropic_api']);
    expect(setup.routes).toEqual({ ...NONE, anthropic_api: true });
    expect(setup.status).toBe('modelli: strade configurate anthropic_api (nessun lavoro li usa ancora)');
    expect(setup.status).not.toContain(FAKE_KEY);
    expect(JSON.stringify(setup.providers)).not.toContain(FAKE_KEY);
  });

  it('AWS_REGION ben formata ⇒ anche Bedrock; malformata o vuota ⇒ no', () => {
    expect(readModelConfig({ AWS_REGION: 'eu-central-1' }).bedrock).toBe(true);
    expect(readModelConfig({ AWS_REGION: 'europa' }).bedrock).toBe(false);
    expect(readModelConfig({ AWS_REGION: '  ' }).bedrock).toBe(false);
    const setup = modelProvidersSetup(readModelConfig({ ANTHROPIC_API_KEY: FAKE_KEY, AWS_REGION: 'eu-west-1' }));
    expect(setup.providers.map((p) => p.route)).toEqual(['anthropic_api', 'anthropic_bedrock']);
    expect(setup.status).toBe('modelli: strade configurate anthropic_api, anthropic_bedrock (nessun lavoro li usa ancora)');
    expect(setup.status).not.toContain('eu-west-1');
  });
});

describe('strade compatibili OpenAI', () => {
  it('OPENAI_API_KEY ⇒ openai solo globale: l’endpoint europeo non è servibile', () => {
    const setup = modelProvidersSetup(readModelConfig({ OPENAI_API_KEY: FAKE_KEY }));
    expect(setup.routes).toEqual({ ...NONE, openai: true });
    expect(setup.declarations.openai).toEqual({ configured: true, endpoints: ['global'] });
    const [provider] = setup.providers;
    expect(provider?.supportsRouteConfig?.({ endpoint: 'global' })).toBe(true);
    expect(provider?.supportsRouteConfig?.({ endpoint: 'eu' })).toBe(false);
    expect(setup.status).toBe('modelli: strade configurate openai (solo global) (nessun lavoro li usa ancora)');
    expect(setup.status).not.toContain(FAKE_KEY);
  });

  it('solo OPENAI_EU_API_KEY ⇒ openai solo europeo; con entrambe ⇒ tutti e due', () => {
    const euOnly = modelProvidersSetup(readModelConfig({ OPENAI_EU_API_KEY: FAKE_EU_KEY }));
    expect(euOnly.declarations.openai).toEqual({ configured: true, endpoints: ['eu'] });
    expect(euOnly.providers[0]?.supportsRouteConfig?.({ endpoint: 'global' })).toBe(false);
    expect(euOnly.status).toContain('openai (solo eu)');
    const both = modelProvidersSetup(readModelConfig({ OPENAI_API_KEY: FAKE_KEY, OPENAI_EU_API_KEY: FAKE_EU_KEY }));
    expect(both.declarations.openai).toEqual({ configured: true, endpoints: ['eu', 'global'] });
    expect(both.status).toBe('modelli: strade configurate openai (nessun lavoro li usa ancora)');
    expect(JSON.stringify(both)).not.toContain(FAKE_KEY);
    expect(JSON.stringify(both)).not.toContain(FAKE_EU_KEY);
  });

  it('OPENROUTER_API_KEY ⇒ openrouter con entrambi gli endpoint', () => {
    const setup = modelProvidersSetup(readModelConfig({ OPENROUTER_API_KEY: FAKE_KEY }));
    expect(setup.routes).toEqual({ ...NONE, openrouter: true });
    expect(setup.declarations.openrouter).toEqual({ configured: true, endpoints: ['eu', 'global'] });
    expect(setup.providers[0]?.supportsRouteConfig?.({ endpoint: 'eu' })).toBe(true);
    expect(setup.status).not.toContain(FAKE_KEY);
  });

  it('LMSTUDIO_BASE_URL loopback ⇒ lmstudio, chiave facoltativa', () => {
    for (const url of ['http://127.0.0.1:1234/v1', 'http://localhost:1234', 'https://[::1]:1234/v1']) {
      const setup = modelProvidersSetup(readModelConfig({ LMSTUDIO_BASE_URL: url }));
      expect(setup.routes).toEqual({ ...NONE, lmstudio: true });
      expect(setup.declarations.lmstudio).toEqual({ configured: true, endpoints: [] });
    }
    const withKey = modelProvidersSetup(readModelConfig({ LMSTUDIO_BASE_URL: 'http://127.0.0.1:1234/v1', LMSTUDIO_API_KEY: FAKE_KEY }));
    expect(withKey.routes.lmstudio).toBe(true);
    expect(withKey.status).not.toContain(FAKE_KEY);
  });

  it('LMSTUDIO_BASE_URL non locale ⇒ strada rifiutata, riga di log senza il valore', () => {
    for (const url of ['http://192.168.1.20:1234/v1', 'http://localhost.esempio.test/v1', 'ftp://127.0.0.1/v1', 'http://10.0.0.5', 'non un indirizzo']) {
      const config = readModelConfig({ LMSTUDIO_BASE_URL: url });
      expect(config.lmstudioBaseUrl).toBeNull();
      expect(config.lmstudioRejected).not.toBeNull();
      const setup = modelProvidersSetup(config);
      expect(setup.routes.lmstudio).toBe(false);
      expect(setup.status).toContain('LMSTUDIO_BASE_URL rifiutato');
      expect(setup.status).not.toContain(url);
    }
  });

  it('tutte insieme, nell’ordine delle strade', () => {
    const setup = modelProvidersSetup(
      readModelConfig({
        ANTHROPIC_API_KEY: FAKE_KEY,
        OPENAI_API_KEY: FAKE_KEY,
        OPENAI_EU_API_KEY: FAKE_EU_KEY,
        OPENROUTER_API_KEY: FAKE_KEY,
        LMSTUDIO_BASE_URL: 'http://127.0.0.1:1234/v1',
      }),
    );
    expect(setup.providers.map((p) => p.route)).toEqual(['anthropic_api', 'openai', 'openrouter', 'lmstudio']);
    expect(setup.status).toBe('modelli: strade configurate anthropic_api, openai, openrouter, lmstudio (nessun lavoro li usa ancora)');
  });
});
