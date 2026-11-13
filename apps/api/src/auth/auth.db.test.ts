import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createDatabase, seedOwner, sql as q, type Database } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import type { AuthConfigInput } from './auth.config.js';
import { base32Encode, totp, totpStep } from './totp.js';

// Flusso di accesso completo via HTTP, su PostgreSQL reale (database usa e getta).
// Si sostituisce solo l'orologio; i segreti sono generati qui e non vengono mai stampati.

const ownerEmail = 'proprietario@example.test';
const ownerToken = randomBytes(32).toString('base64url');
const totpKey = randomBytes(20);
const authConfig: AuthConfigInput = {
  OWNER_API_TOKEN: ownerToken,
  OWNER_TOTP_SECRET: base32Encode(totpKey),
  OWNER_EMAIL: ownerEmail,
};

let testDb: TestDatabase;
let db: Database;
let closeDb: () => Promise<void>;
let nowMs = Date.parse('2026-11-13T08:00:00.000Z');
const clock = { now: () => new Date(nowMs) };
let app: INestApplication;
let baseUrl: string;

interface Reply {
  status: number;
  body: Record<string, unknown>;
  /** Valore del cookie iw_session impostato dalla risposta, se c'è. */
  cookie: string | undefined;
  setCookie: string[];
}

async function call(
  url: string,
  path: string,
  options: { method?: string; body?: unknown; cookie?: string | undefined } = {},
): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.cookie !== undefined) headers.cookie = `iw_session=${options.cookie}`;
  const response = await fetch(`${url}/api/v1${path}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  const setCookie = response.headers.getSetCookie();
  const session = setCookie.find((c) => c.startsWith('iw_session='));
  return {
    status: response.status,
    body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    cookie: session ? session.slice('iw_session='.length).split(';')[0] : undefined,
    setCookie,
  };
}

const api = (path: string, options: Parameters<typeof call>[2] = {}) => call(baseUrl, path, options);
const currentCode = () => totp(totpKey, totpStep(nowMs));
const wrongCode = () => (currentCode() === '000000' ? '111111' : '000000');

async function login(): Promise<string> {
  const reply = await api('/auth/login', { body: { token: ownerToken } });
  expect(reply.status).toBe(200);
  expect(reply.cookie).toBeTruthy();
  return reply.cookie ?? '';
}

async function loginAndVerify(): Promise<string> {
  const pending = await login();
  const reply = await api('/auth/verify', { body: { code: currentCode() }, cookie: pending });
  expect(reply.status).toBe(200);
  return reply.cookie ?? '';
}

async function startApp(config: AuthConfigInput): Promise<{ app: INestApplication; url: string }> {
  const instance = await createApp({ databaseUrl: testDb.url, env: config, clock, logger: false });
  await instance.listen(0, '127.0.0.1');
  return { app: instance, url: (await instance.getUrl()).replace('[::1]', '127.0.0.1') };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  ({ db, close: closeDb } = createDatabase(testDb.url, { max: 1 }));
  await seedOwner(db, { organizationName: 'Azienda di prova', email: ownerEmail, fullName: 'Proprietario di prova' });
  ({ app, url: baseUrl } = await startApp(authConfig));
});

afterAll(async () => {
  await app?.close();
  await closeDb?.();
  await testDb?.drop();
});

// Ogni prova parte un'ora dopo la precedente: il blocco globale (15 minuti) non si trascina.
beforeEach(() => {
  nowMs += 60 * 60 * 1000;
});

describe('senza sessione', () => {
  it('senza cookie /me è negato e lo stato è "nessuna"', async () => {
    expect((await api('/me')).status).toBe(401);
    expect((await api('/auth/session')).body).toEqual({ status: 'none' });
  });

  it('un cookie falso non apre nulla', async () => {
    const fake = randomBytes(32).toString('base64url');
    expect((await api('/me', { cookie: fake })).status).toBe(401);
    expect((await api('/auth/session', { cookie: fake })).body).toEqual({ status: 'none' });
    expect((await api('/me', { cookie: 'non-un-token' })).status).toBe(401);
  });

  it('la verifica senza sessione in attesa è negata', async () => {
    expect((await api('/auth/verify', { body: { code: currentCode() } })).status).toBe(401);
  });
});

describe('primo fattore', () => {
  it('un token errato non apre sessioni e non dice quale fattore è sbagliato', async () => {
    const reply = await api('/auth/login', { body: { token: randomBytes(32).toString('base64url') } });
    expect(reply.status).toBe(401);
    expect(reply.cookie).toBeUndefined();
    expect(JSON.stringify(reply.body)).not.toMatch(/token|codice/i);
  });

  it('un corpo non valido è rifiutato con 400', async () => {
    expect((await api('/auth/login', { body: { token: 42 } })).status).toBe(400);
    expect((await api('/auth/login', { body: {} })).status).toBe(400);
  });

  it('il token giusto apre una sessione in attesa che non autorizza nulla', async () => {
    const reply = await api('/auth/login', { body: { token: ownerToken } });
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({ status: 'pending' });
    const header = reply.setCookie.find((c) => c.startsWith('iw_session=')) ?? '';
    expect(header).toMatch(/HttpOnly/);
    expect(header).toMatch(/SameSite=Lax/);
    expect(header).toMatch(/Path=\//);
    expect(header).toMatch(/Max-Age=600/);
    expect(header).not.toMatch(/Secure/);
    expect((await api('/auth/session', { cookie: reply.cookie })).body).toEqual({ status: 'pending' });
    expect((await api('/me', { cookie: reply.cookie })).status).toBe(401);
  });

  it('nel database c\'è solo l\'hash del token del cookie', async () => {
    const cookie = await login();
    const digest = createHash('sha256').update(cookie).digest('hex');
    const hashed = await db.execute(q`select 1 from owner_sessions where token_hash = ${digest}`);
    const plain = await db.execute(q`select 1 from owner_sessions where token_hash = ${cookie}`);
    expect([hashed.length, plain.length]).toEqual([1, 0]);
  });
});

describe('secondo fattore', () => {
  it('il codice giusto attiva la sessione e ruota il token del cookie', async () => {
    const pending = await login();
    const reply = await api('/auth/verify', { body: { code: currentCode() }, cookie: pending });
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({ status: 'active' });
    expect(reply.cookie).toBeTruthy();
    expect(reply.cookie).not.toBe(pending);
    expect(reply.setCookie.find((c) => c.startsWith('iw_session='))).toMatch(/Max-Age=43200/);
    const me = await api('/me', { cookie: reply.cookie });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ email: ownerEmail, fullName: 'Proprietario di prova', organization: 'Azienda di prova' });
    // il vecchio token non vale più
    expect((await api('/auth/session', { cookie: pending })).body).toEqual({ status: 'none' });
    expect((await api('/me', { cookie: pending })).status).toBe(401);
  });

  it('un codice errato è rifiutato e la sessione resta in attesa', async () => {
    const pending = await login();
    const reply = await api('/auth/verify', { body: { code: wrongCode() }, cookie: pending });
    expect(reply.status).toBe(401);
    expect((await api('/auth/session', { cookie: pending })).body).toEqual({ status: 'pending' });
  });

  it('un codice malformato è rifiutato con 400', async () => {
    const pending = await login();
    expect((await api('/auth/verify', { body: { code: '12ab56' }, cookie: pending })).status).toBe(400);
  });

  it('il quinto errore blocca la sessione: dopo nemmeno il codice giusto passa', async () => {
    const pending = await login();
    for (let i = 0; i < 4; i++) {
      expect((await api('/auth/verify', { body: { code: wrongCode() }, cookie: pending })).status).toBe(401);
    }
    expect((await api('/auth/session', { cookie: pending })).body).toEqual({ status: 'pending' });
    expect((await api('/auth/verify', { body: { code: wrongCode() }, cookie: pending })).status).toBe(401);
    expect((await api('/auth/verify', { body: { code: currentCode() }, cookie: pending })).status).toBe(401);
    expect((await api('/auth/session', { cookie: pending })).body).toEqual({ status: 'none' });
  });

  it('lo stesso codice non vale due volte, anche su un\'altra sessione', async () => {
    const code = currentCode();
    const first = await login();
    expect((await api('/auth/verify', { body: { code }, cookie: first })).status).toBe(200);
    const second = await login();
    expect((await api('/auth/verify', { body: { code }, cookie: second })).status).toBe(401);
    // un passo precedente, pur dentro la finestra, è già superato
    const previous = totp(totpKey, totpStep(nowMs) - 1);
    expect((await api('/auth/verify', { body: { code: previous }, cookie: second })).status).toBe(401);
    nowMs += 30_000;
    expect((await api('/auth/verify', { body: { code: currentCode() }, cookie: second })).status).toBe(200);
  });
});

describe('scadenze', () => {
  it('la sessione in attesa scade dopo 10 minuti', async () => {
    const pending = await login();
    nowMs += 10 * 60 * 1000 + 1000;
    expect((await api('/auth/session', { cookie: pending })).body).toEqual({ status: 'none' });
    expect((await api('/auth/verify', { body: { code: currentCode() }, cookie: pending })).status).toBe(401);
  });

  it('la sessione attiva scade dopo 12 ore', async () => {
    const active = await loginAndVerify();
    nowMs += 12 * 60 * 60 * 1000 - 1000;
    expect((await api('/me', { cookie: active })).status).toBe(200);
    nowMs += 2000;
    expect((await api('/me', { cookie: active })).status).toBe(401);
    expect((await api('/auth/session', { cookie: active })).body).toEqual({ status: 'none' });
  });
});

describe('uscita', () => {
  it('l\'uscita revoca la sessione sul server e cancella il cookie', async () => {
    const active = await loginAndVerify();
    const reply = await api('/auth/logout', { method: 'POST', cookie: active });
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({ status: 'none' });
    expect(reply.setCookie.find((c) => c.startsWith('iw_session='))).toMatch(/Max-Age=0/);
    // anche chi conserva il vecchio cookie resta fuori
    expect((await api('/me', { cookie: active })).status).toBe(401);
    const digest = createHash('sha256').update(active).digest('hex');
    const [row] = await db.execute(q`select status from owner_sessions where token_hash = ${digest}`);
    expect(row?.status).toBe('revoked');
  });

  it('l\'uscita senza sessione risponde comunque', async () => {
    expect((await api('/auth/logout', { method: 'POST' })).status).toBe(200);
  });
});

describe('blocco globale', () => {
  it('dieci errori in 15 minuti fermano ogni accesso, primo fattore compreso', async () => {
    const waiting = await login();
    for (let s = 0; s < 2; s++) {
      const pending = await login();
      for (let i = 0; i < 5; i++) {
        expect((await api('/auth/verify', { body: { code: wrongCode() }, cookie: pending })).status).toBe(401);
      }
    }
    const blocked = await api('/auth/login', { body: { token: ownerToken } });
    expect(blocked.status).toBe(429);
    expect(blocked.cookie).toBeUndefined();
    expect((await api('/auth/verify', { body: { code: currentCode() }, cookie: waiting })).status).toBe(429);
    nowMs += 15 * 60 * 1000 + 1000;
    expect((await api('/auth/login', { body: { token: ownerToken } })).status).toBe(200);
  });

  it('nove errori non bastano', async () => {
    for (let s = 0; s < 2; s++) {
      const pending = await login();
      for (let i = 0; i < (s === 0 ? 5 : 4); i++) {
        await api('/auth/verify', { body: { code: wrongCode() }, cookie: pending });
      }
    }
    expect((await api('/auth/login', { body: { token: ownerToken } })).status).toBe(200);
  });
});

describe('configurazione mancante', () => {
  it.each([
    ['senza token', { ...authConfig, OWNER_API_TOKEN: undefined }],
    ['senza segreto TOTP', { ...authConfig, OWNER_TOTP_SECRET: '' }],
    ['con segreto TOTP non valido', { ...authConfig, OWNER_TOTP_SECRET: 'non-base32!' }],
    ['senza email del proprietario', { ...authConfig, OWNER_EMAIL: undefined }],
  ])('%s l\'accesso è chiuso (503)', async (_name, config) => {
    const closed = await startApp(config);
    try {
      expect((await call(closed.url, '/auth/login', { body: { token: ownerToken } })).status).toBe(503);
      expect((await call(closed.url, '/auth/verify', { body: { code: currentCode() } })).status).toBe(503);
      expect((await call(closed.url, '/auth/session')).status).toBe(503);
      expect((await call(closed.url, '/me')).status).toBe(503);
      expect((await call(closed.url, '/health')).status).toBe(200);
    } finally {
      await closed.app.close();
    }
  });

  it('un proprietario assente dal database chiude l\'accesso (503)', async () => {
    const closed = await startApp({ ...authConfig, OWNER_EMAIL: 'nessuno@example.test' });
    try {
      expect((await call(closed.url, '/auth/login', { body: { token: ownerToken } })).status).toBe(503);
    } finally {
      await closed.app.close();
    }
  });
});
