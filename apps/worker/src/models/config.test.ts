import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeCredentialsFile } from '@iconweave/integrations';
import { createLocalJWKSet } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inspectChatGptRoute, modelProvidersSetup, readModelConfig } from './config.js';

// Strade verso i modelli dalla configurazione del worker: registrate solo se configurate, mai i valori nel log.

const FAKE_KEY = 'chiave-finta-solo-per-le-prove';
const FAKE_EU_KEY = 'chiave-finta-europea-solo-per-le-prove';

const NONE = {
  anthropic_api: false,
  anthropic_bedrock: false,
  openai: false,
  openrouter: false,
  lmstudio: false,
  openai_chatgpt: false,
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
      chatgptCredentialsFile: null,
    });
    const setup = modelProvidersSetup(config);
    expect(setup.providers).toEqual([]);
    expect(setup.routes).toEqual(NONE);
    expect(setup.declarations.openai).toEqual({ configured: false, endpoints: [], reauthorizationRequired: false });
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
    expect(setup.declarations.openai).toEqual({ configured: true, endpoints: ['global'], reauthorizationRequired: false });
    const [provider] = setup.providers;
    expect(provider?.supportsRouteConfig?.({ endpoint: 'global' })).toBe(true);
    expect(provider?.supportsRouteConfig?.({ endpoint: 'eu' })).toBe(false);
    expect(setup.status).toBe('modelli: strade configurate openai (solo global) (nessun lavoro li usa ancora)');
    expect(setup.status).not.toContain(FAKE_KEY);
  });

  it('solo OPENAI_EU_API_KEY ⇒ openai solo europeo; con entrambe ⇒ tutti e due', () => {
    const euOnly = modelProvidersSetup(readModelConfig({ OPENAI_EU_API_KEY: FAKE_EU_KEY }));
    expect(euOnly.declarations.openai).toEqual({ configured: true, endpoints: ['eu'], reauthorizationRequired: false });
    expect(euOnly.providers[0]?.supportsRouteConfig?.({ endpoint: 'global' })).toBe(false);
    expect(euOnly.status).toContain('openai (solo eu)');
    const both = modelProvidersSetup(readModelConfig({ OPENAI_API_KEY: FAKE_KEY, OPENAI_EU_API_KEY: FAKE_EU_KEY }));
    expect(both.declarations.openai).toEqual({ configured: true, endpoints: ['eu', 'global'], reauthorizationRequired: false });
    expect(both.status).toBe('modelli: strade configurate openai (nessun lavoro li usa ancora)');
    expect(JSON.stringify(both)).not.toContain(FAKE_KEY);
    expect(JSON.stringify(both)).not.toContain(FAKE_EU_KEY);
  });

  it('OPENROUTER_API_KEY ⇒ openrouter con entrambi gli endpoint', () => {
    const setup = modelProvidersSetup(readModelConfig({ OPENROUTER_API_KEY: FAKE_KEY }));
    expect(setup.routes).toEqual({ ...NONE, openrouter: true });
    expect(setup.declarations.openrouter).toEqual({ configured: true, endpoints: ['eu', 'global'], reauthorizationRequired: false });
    expect(setup.providers[0]?.supportsRouteConfig?.({ endpoint: 'eu' })).toBe(true);
    expect(setup.status).not.toContain(FAKE_KEY);
  });

  it('LMSTUDIO_BASE_URL loopback ⇒ lmstudio, chiave facoltativa', () => {
    for (const url of ['http://127.0.0.1:1234/v1', 'http://localhost:1234', 'https://[::1]:1234/v1']) {
      const setup = modelProvidersSetup(readModelConfig({ LMSTUDIO_BASE_URL: url }));
      expect(setup.routes).toEqual({ ...NONE, lmstudio: true });
      expect(setup.declarations.lmstudio).toEqual({ configured: true, endpoints: [], reauthorizationRequired: false });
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

describe('ChatGPT con l’abbonamento (openai_chatgpt)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'iconweave-worker-chatgpt-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const PROJECT_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
  const credentials = (fields: Record<string, unknown> = {}) => ({
    email: 'proprietario@example.test',
    issuer: 'https://auth.openai.com',
    subject: 'utente-opaco-1',
    client_id: 'oaiapp_finto_123',
    ext_agent_host_id: 'urn:uuid:3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b',
    id_token: 'id.token.finto',
    access_token: 'accesso-segreto-finto',
    refresh_token: 'rinnovo-segreto-finto',
    token_type: 'Bearer',
    expires_at: new Date(Date.now() + 3600_000).toISOString(),
    scopes: ['chatgpt.tokens.use.direct', 'email', 'offline_access', 'openid', 'profile', 'resource.invoke'],
    saved_at: new Date().toISOString(),
    reauthorization_required: false,
    ...fields,
  });
  const jwks = createLocalJWKSet({ keys: [] });
  const setupFor = async (env: Record<string, string>) => {
    const config = readModelConfig(env);
    const inspection = await inspectChatGptRoute(config, PROJECT_ROOT);
    return { inspection, setup: modelProvidersSetup(config, { chatgpt: { inspection, jwks } }) };
  };

  it('CHATGPT_CREDENTIALS_FILE letto così com’è; file mancante ⇒ non configurata, senza allarme', async () => {
    const file = join(dir, 'iconweave', 'chatgpt-credentials.json');
    expect(readModelConfig({ CHATGPT_CREDENTIALS_FILE: ` ${file} ` }).chatgptCredentialsFile).toBe(file);
    const { inspection, setup } = await setupFor({ CHATGPT_CREDENTIALS_FILE: file });
    expect(inspection).toEqual({ path: file, state: 'not_configured', reason: null });
    expect(setup.routes.openai_chatgpt).toBe(false);
    expect(setup.declarations.openai_chatgpt).toEqual({ configured: false, endpoints: [], reauthorizationRequired: false });
  });

  it('file valido ⇒ strada registrata e configurata; nessun token nella riga di avvio', async () => {
    const file = join(dir, 'iconweave', 'chatgpt-credentials.json');
    await writeCredentialsFile(file, credentials() as never);
    const { setup } = await setupFor({ CHATGPT_CREDENTIALS_FILE: file });
    expect(setup.providers.map((p) => p.route)).toEqual(['openai_chatgpt']);
    expect(setup.routes).toEqual({ ...NONE, openai_chatgpt: true });
    expect(setup.declarations.openai_chatgpt).toEqual({ configured: true, endpoints: [], reauthorizationRequired: false });
    expect(setup.status).toContain('strade configurate openai_chatgpt');
    expect(setup.status).not.toContain('segreto');
  });

  it('file da riautorizzare ⇒ registrata ma dichiarata «da riautorizzare»', async () => {
    const file = join(dir, 'iconweave', 'chatgpt-credentials.json');
    await writeCredentialsFile(
      file,
      credentials({ reauthorization_required: true, access_token: null, refresh_token: null, id_token: null, token_type: null, expires_at: null }) as never,
    );
    const { setup } = await setupFor({ CHATGPT_CREDENTIALS_FILE: file });
    expect(setup.routes.openai_chatgpt).toBe(true);
    expect(setup.declarations.openai_chatgpt).toEqual({ configured: true, endpoints: [], reauthorizationRequired: true });
    expect(setup.status).toContain('openai_chatgpt (da riautorizzare)');
    expect(setup.status).toContain('pnpm chatgpt:setup --riautorizza');
  });

  it('file leggibile da altri ⇒ strada rifiutata con il motivo', async () => {
    const file = join(dir, 'iconweave', 'chatgpt-credentials.json');
    await writeCredentialsFile(file, credentials() as never);
    await chmod(file, 0o644);
    const { setup } = await setupFor({ CHATGPT_CREDENTIALS_FILE: file });
    expect(setup.routes.openai_chatgpt).toBe(false);
    expect(setup.status).toContain('permessi 600');
    expect(setup.status).not.toContain('segreto');
  });

  it('percorso dentro il progetto ⇒ rifiutato prima di leggere', async () => {
    const { inspection, setup } = await setupFor({ CHATGPT_CREDENTIALS_FILE: join(PROJECT_ROOT, 'chatgpt-credentials.json') });
    expect(inspection.path).toBeNull();
    expect(setup.routes.openai_chatgpt).toBe(false);
    expect(setup.status).toContain('CHATGPT_CREDENTIALS_FILE rifiutato');
  });

  it('riga di avvio con ~ al posto della cartella dell’utente', async () => {
    const config = readModelConfig({});
    const setup = modelProvidersSetup(config, {
      chatgpt: {
        inspection: { path: join(homedir(), '.config', 'iconweave', 'chatgpt-credentials.json'), state: 'configured', reason: null },
        jwks,
      },
    });
    expect(setup.status).toContain('~/.config/iconweave/chatgpt-credentials.json');
    expect(setup.status).not.toContain(homedir());
  });
});
