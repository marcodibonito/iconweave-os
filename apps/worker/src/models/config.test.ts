import { describe, expect, it } from 'vitest';
import { modelProvidersSetup, readModelConfig } from './config.js';

// Strade verso i modelli dalla configurazione del worker: registrate solo se configurate, mai i valori nel log.

const FAKE_KEY = 'chiave-finta-solo-per-le-prove';

describe('configurazione dei modelli', () => {
  it('niente variabili ⇒ nessuna strada', () => {
    const config = readModelConfig({});
    expect(config).toEqual({ anthropicApiKey: null, bedrock: false });
    const setup = modelProvidersSetup(config);
    expect(setup.providers).toEqual([]);
    expect(setup.routes).toEqual({ anthropic_api: false, anthropic_bedrock: false });
    expect(setup.status).toBe('modelli non configurati (ANTHROPIC_API_KEY e AWS_REGION mancanti)');
  });

  it('chiave dell’API diretta ⇒ solo anthropic_api; la chiave non compare nella riga di avvio', () => {
    const setup = modelProvidersSetup(readModelConfig({ ANTHROPIC_API_KEY: ` ${FAKE_KEY} ` }));
    expect(setup.providers.map((p) => p.route)).toEqual(['anthropic_api']);
    expect(setup.routes).toEqual({ anthropic_api: true, anthropic_bedrock: false });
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
