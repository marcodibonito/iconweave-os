import { chmod, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type ChatGptCredentials,
  ChatGptSession,
  type ChatGptSessionState,
  CHATGPT_TERMINAL_REFRESH_ERRORS,
  readCredentialsFile,
  unregisteredCredentials,
  writeCredentialsFile,
} from '../../../src/index.js';
import { type Captured, CLIENT_ID, delay, fakeFetch, HOST_ID, json, type Keys, makeKeys, SUBJECT, tempDir, usableRecord } from './helpers.js';

// Sessione con rinnovo del token: niente rete se il token è lontano dalla scadenza, rinnovo rotante sotto 5 minuti,
// uno solo anche con richieste concorrenti (stesso processo e due «processi» sullo stesso file), rinnovo terminale ⇒
// da riautorizzare, errori di rete ⇒ nessuna cancellazione.

let dir: string;
let cleanup: () => Promise<void>;
let keys: Keys;
let path: string;
beforeEach(async () => {
  ({ dir, cleanup } = await tempDir());
  keys = await makeKeys();
  path = join(dir, 'iconweave', 'chatgpt-credentials.json');
});
afterEach(async () => {
  await cleanup();
});

const NOW = Date.now();
const clock = { now: () => new Date(NOW) };

const record = (fields: Partial<ChatGptCredentials> = {}) =>
  usableRecord({ expires_at: new Date(NOW + 3600_000).toISOString(), saved_at: new Date(NOW - 60_000).toISOString(), ...fields });

const nearExpiry = (fields: Partial<ChatGptCredentials> = {}) => record({ expires_at: new Date(NOW + 2 * 60_000).toISOString(), ...fields });

function tokenServer(respond?: (captured: Captured, n: number) => Response | Promise<Response>) {
  let n = 0;
  return fakeFetch(async (captured) => {
    n += 1;
    if (respond) return respond(captured, n);
    await delay(20);
    return json(200, {
      access_token: `accesso-${n + 1}`,
      refresh_token: `rinnovo-${n + 1}`,
      id_token: await keys.sign({ sub: SUBJECT, email: 'proprietario@example.test' }),
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke',
    });
  });
}

const session = (service: { fetch: typeof fetch }, states: ChatGptSessionState[] = []) =>
  new ChatGptSession({
    credentialsPath: path,
    jwks: keys.jwks,
    fetch: service.fetch,
    now: clock.now,
    onStateChange: (state) => states.push(state),
    lock: { pollMs: 5 },
  });

const saved = async () => {
  const read = await readCredentialsFile(path);
  if (!read.ok) throw new Error(`file non leggibile: ${read.failure}`);
  return read.record;
};

describe('token valido', () => {
  it('più di 5 minuti alla scadenza: nessuna rete', async () => {
    await writeCredentialsFile(path, record());
    const service = tokenServer();
    const states: ChatGptSessionState[] = [];
    expect(await session(service, states).accessToken()).toEqual({ ok: true, accessToken: 'accesso-1' });
    expect(service.calls).toHaveLength(0);
    expect(states).toEqual(['configured']);
  });
});

describe('rinnovo', () => {
  it('sotto i 5 minuti: rinnovo rotante, file riscritto in modo atomico con token, scadenza e scope insieme', async () => {
    await writeCredentialsFile(path, nearExpiry({ scopes: ['chatgpt.tokens.use.direct', 'openid'] }));
    const service = tokenServer();
    expect(await session(service).accessToken()).toEqual({ ok: true, accessToken: 'accesso-2' });
    expect(service.calls).toHaveLength(1);
    expect(service.calls[0]?.form?.get('refresh_token')).toBe('rinnovo-1');
    const after = await saved();
    expect(after).toMatchObject({
      access_token: 'accesso-2',
      refresh_token: 'rinnovo-2',
      expires_at: new Date(NOW + 3600_000).toISOString(),
      saved_at: new Date(NOW).toISOString(),
      scopes: ['chatgpt.tokens.use.direct', 'email', 'offline_access', 'openid', 'profile', 'resource.invoke'],
      client_id: CLIENT_ID,
      ext_agent_host_id: HOST_ID,
      reauthorization_required: false,
    });
    expect((await lstat(path)).mode & 0o777).toBe(0o600);
  });

  it('richieste concorrenti nello stesso processo: un solo rinnovo', async () => {
    await writeCredentialsFile(path, nearExpiry());
    const service = tokenServer();
    const s = session(service);
    const results = await Promise.all(Array.from({ length: 6 }, () => s.accessToken()));
    expect(service.calls).toHaveLength(1);
    expect(new Set(results.map((r) => (r.ok ? r.accessToken : r.code)))).toEqual(new Set(['accesso-2']));
  });

  it('due sessioni sullo stesso file (due processi): un solo rinnovo, il secondo usa quello già fatto', async () => {
    await writeCredentialsFile(path, nearExpiry());
    const service = tokenServer();
    const [a, b] = await Promise.all([session(service).accessToken(), session(service).accessToken()]);
    expect(service.calls).toHaveLength(1);
    expect(a).toEqual({ ok: true, accessToken: 'accesso-2' });
    expect(b).toEqual({ ok: true, accessToken: 'accesso-2' });
    expect((await saved()).refresh_token).toBe('rinnovo-2');
  });

  it('rinnovo senza token d’aggiornamento nuovo né scope: si tengono quelli di prima', async () => {
    await writeCredentialsFile(path, nearExpiry());
    const service = tokenServer(() => json(200, { access_token: 'accesso-x', token_type: 'Bearer', expires_in: 3600 }));
    expect(await session(service).accessToken()).toEqual({ ok: true, accessToken: 'accesso-x' });
    expect(await saved()).toMatchObject({ refresh_token: 'rinnovo-1', id_token: 'id.token.finto' });
  });

  it('dopo un 401 si rinnova anche se il token non è in scadenza', async () => {
    await writeCredentialsFile(path, record());
    const service = tokenServer();
    const s = session(service);
    expect(await s.accessToken()).toEqual({ ok: true, accessToken: 'accesso-1' });
    s.markRejected();
    expect(await s.accessToken()).toEqual({ ok: true, accessToken: 'accesso-2' });
    expect(service.calls).toHaveLength(1);
    // poi nessun altro rinnovo
    expect(await s.accessToken()).toEqual({ ok: true, accessToken: 'accesso-2' });
    expect(service.calls).toHaveLength(1);
  });
});

describe('rinnovo terminale', () => {
  it.each([...CHATGPT_TERMINAL_REFRESH_ERRORS])('%s ⇒ token cancellati, da riautorizzare, poi AUTH senza rete', async (error) => {
    await writeCredentialsFile(path, nearExpiry());
    const service = tokenServer(() => json(400, { error }));
    const states: ChatGptSessionState[] = [];
    const s = session(service, states);
    expect(await s.accessToken()).toEqual({ ok: false, code: 'AUTH' });
    const after = await saved();
    expect(after).toMatchObject({
      reauthorization_required: true,
      access_token: null,
      refresh_token: null,
      id_token: null,
      client_id: CLIENT_ID,
      ext_agent_host_id: HOST_ID,
      email: 'proprietario@example.test',
    });
    expect(states).toEqual(['reauthorization_required']);
    // le chiamate seguenti non contattano più il servizio
    expect(await s.accessToken()).toEqual({ ok: false, code: 'AUTH' });
    expect(await session(service).accessToken()).toEqual({ ok: false, code: 'AUTH' });
    expect(service.calls).toHaveLength(1);
  });

  it('dopo un 401, rinnovo terminale: disconnessione confermata', async () => {
    await writeCredentialsFile(path, record());
    const service = tokenServer(() => json(400, { error: 'refresh_token_invalidated' }));
    const s = session(service);
    await s.accessToken();
    s.markRejected();
    expect(await s.accessToken()).toEqual({ ok: false, code: 'AUTH' });
    expect((await saved()).reauthorization_required).toBe(true);
  });

  it('token d’identità di un altro account al rinnovo: mai mescolare, da riautorizzare', async () => {
    await writeCredentialsFile(path, nearExpiry());
    const service = tokenServer(async () =>
      json(200, {
        access_token: 'accesso-estraneo',
        refresh_token: 'rinnovo-estraneo',
        id_token: await keys.sign({ sub: 'un-altro-utente' }),
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'chatgpt.tokens.use.direct openid',
      }),
    );
    expect(await session(service).accessToken()).toEqual({ ok: false, code: 'AUTH' });
    const after = await saved();
    expect(after.reauthorization_required).toBe(true);
    expect(JSON.stringify(after)).not.toContain('estraneo');
  });

  it('rinnovo che toglie il permesso del piano: token salvati, chiamate AUTH', async () => {
    await writeCredentialsFile(path, nearExpiry());
    const service = tokenServer(async () =>
      json(200, { access_token: 'accesso-2', refresh_token: 'rinnovo-2', token_type: 'Bearer', expires_in: 3600, scope: 'openid email' }),
    );
    const states: ChatGptSessionState[] = [];
    expect(await session(service, states).accessToken()).toEqual({ ok: false, code: 'AUTH' });
    expect(await saved()).toMatchObject({ refresh_token: 'rinnovo-2', scopes: ['email', 'openid'] });
    expect(states).toEqual(['reauthorization_required']);
  });
});

describe('errori transitori: nessuna cancellazione', () => {
  it('rete o 5xx con il token ancora valido: si usa il token, file invariato', async () => {
    for (const responder of [
      () => {
        throw new TypeError('fetch failed');
      },
      () => json(503, {}),
    ]) {
      const before = nearExpiry();
      await writeCredentialsFile(path, before);
      const service = tokenServer(responder);
      expect(await session(service).accessToken()).toEqual({ ok: true, accessToken: 'accesso-1' });
      expect(await saved()).toEqual(before);
    }
  });

  it('token già scaduto e rete giù: NETWORK, credenziali intatte', async () => {
    const before = record({ expires_at: new Date(NOW - 1000).toISOString() });
    await writeCredentialsFile(path, before);
    const service = tokenServer(() => {
      throw new TypeError('fetch failed');
    });
    expect(await session(service).accessToken()).toEqual({ ok: false, code: 'NETWORK' });
    expect(await saved()).toEqual(before);
    const server = tokenServer(() => json(502, {}));
    expect(await session(server).accessToken()).toEqual({ ok: false, code: 'OVERLOADED' });
    expect(await saved()).toEqual(before);
  });

  it('invalid_client: AUTH ma nessuna cancellazione', async () => {
    const before = record({ expires_at: new Date(NOW - 1000).toISOString() });
    await writeCredentialsFile(path, before);
    const service = tokenServer(() => json(401, { error: 'invalid_client' }));
    expect(await session(service).accessToken()).toEqual({ ok: false, code: 'AUTH' });
    expect(await saved()).toEqual(before);
  });
});

describe('file', () => {
  it('mancante, non registrato, da riautorizzare: AUTH senza rete e stato dichiarato', async () => {
    const service = tokenServer();
    const states: ChatGptSessionState[] = [];
    const s = session(service, states);
    expect(await s.accessToken()).toEqual({ ok: false, code: 'AUTH' });
    await writeCredentialsFile(path, unregisteredCredentials(HOST_ID));
    expect(await s.accessToken()).toEqual({ ok: false, code: 'AUTH' });
    expect(await s.state()).toBe('not_configured');
    await writeCredentialsFile(path, { ...unregisteredCredentials(HOST_ID), client_id: CLIENT_ID, reauthorization_required: true });
    expect(await s.accessToken()).toEqual({ ok: false, code: 'AUTH' });
    expect(service.calls).toHaveLength(0);
    expect(states).toEqual(['not_configured', 'reauthorization_required']);
    // nuovo accesso fatto dal comando: vale subito, senza riavvio
    await writeCredentialsFile(path, record());
    expect(await s.accessToken()).toEqual({ ok: true, accessToken: 'accesso-1' });
    expect(states).toEqual(['not_configured', 'reauthorization_required', 'configured']);
  });

  it('file diventato leggibile da altri: le chiamate si fermano', async () => {
    await writeCredentialsFile(path, record());
    await chmod(path, 0o644);
    const service = tokenServer();
    expect(await session(service).accessToken()).toEqual({ ok: false, code: 'AUTH' });
    expect(service.calls).toHaveLength(0);
  });
});
