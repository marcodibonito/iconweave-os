import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type AddressInfo, type Server, type Socket, connect } from 'node:net';
import { inspect } from 'node:util';
import type { INestApplication, LoggerService } from '@nestjs/common';
import { createDatabase, type Database, schema, seedOwner, sql } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { base32Encode } from '../auth/totp.js';

// Difetto del 15/11/2026: con PostgreSQL spento l'API rispondeva 500 e scriveva nel registro l'intero
// DrizzleQueryError, query e parametri compresi (l'email del proprietario). Ora: 503 DATABASE_UNAVAILABLE per ogni
// indirizzo, una riga di avviso senza query né valori, una riga alla ripresa; gli altri errori del database 500 con
// SQLSTATE e senza valori. Nessun database vero toccato: porta chiusa, database usa e getta dietro un inoltro TCP che
// la prova spegne e riaccende. Indirizzi e valori di fantasia.

const OWNER_EMAIL = 'proprietario.finto@example.test';
const NOW = '2026-11-15T08:00:00.000Z';
const ownerToken = randomBytes(32).toString('base64url');
const authEnv = { OWNER_API_TOKEN: ownerToken, OWNER_TOTP_SECRET: base32Encode(randomBytes(20)), OWNER_EMAIL };

/** Registro catturato: ogni chiamata come la stamperebbe la console (oggetti con `inspect`, proprietà comprese). */
function captureLogger(): { logger: LoggerService; lines: Array<{ level: string; text: string }> } {
  const lines: Array<{ level: string; text: string }> = [];
  const push = (level: string) => (message: unknown, ...rest: unknown[]) => {
    const text = [message, ...rest].map((part) => (typeof part === 'string' ? part : inspect(part, { depth: 10 }))).join(' ');
    lines.push({ level, text });
  };
  return {
    lines,
    logger: { log: push('log'), error: push('error'), warn: push('warn'), debug: push('debug'), verbose: push('verbose'), fatal: push('fatal') },
  };
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

async function startApp(databaseUrl: string) {
  const captured = captureLogger();
  const app: INestApplication = await createApp({
    databaseUrl,
    env: authEnv,
    clock: { now: () => new Date(NOW) },
    logger: captured.logger,
  });
  await app.listen(0, '127.0.0.1');
  const baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  const call = async (path: string, options: { method?: string; body?: unknown; session?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (options.session) headers.cookie = `iw_session=${options.session}`;
    const response = await fetch(`${baseUrl}/api/v1${path}`, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : {}) as Record<string, unknown>, setCookie: response.headers.getSetCookie() };
  };
  // le righe scritte all'avvio (moduli, indirizzi) non interessano
  captured.lines.length = 0;
  return { app, call, lines: captured.lines };
}

const UNAVAILABLE = {
  statusCode: 503,
  code: 'DATABASE_UNAVAILABLE',
  message: 'Servizio non disponibile: database non raggiungibile.',
};

/** Nessuna riga contiene l'email, il testo della query, i parametri, la traccia del driver. */
function expectClean(lines: Array<{ text: string }>, ...secrets: string[]) {
  const all = lines.map((line) => line.text).join('\n');
  for (const forbidden of [OWNER_EMAIL, 'select', 'from "', 'params', 'Failed query', 'DrizzleQueryError', 'node_modules', ...secrets]) {
    expect(all, forbidden).not.toContain(forbidden);
  }
}

describe('database non raggiungibile (porta chiusa)', () => {
  let api: Awaited<ReturnType<typeof startApp>>;
  const fakeSession = randomBytes(32).toString('base64url');

  beforeAll(async () => {
    api = await startApp(`postgres://prova:prova@127.0.0.1:${await freePort()}/prova`);
  });
  afterAll(async () => {
    await api.app.close();
  });

  it('accesso, sessione, indirizzo sotto guardia e scrittura ⇒ 503 DATABASE_UNAVAILABLE, una riga sola nel registro', async () => {
    const login = await api.call('/auth/login', { body: { token: ownerToken } });
    expect(login.status).toBe(503);
    expect(login.body).toEqual(UNAVAILABLE);
    expect(login.setCookie).toEqual([]);
    for (const reply of [
      await api.call('/auth/session', { session: fakeSession }),
      await api.call('/auth/verify', { body: { code: '123456' }, session: fakeSession }),
      await api.call('/me', { session: fakeSession }),
      await api.call('/clients?q=proprietario.finto', { session: fakeSession }),
      await api.call('/clients', { body: { name: 'Cliente finto Srl' }, session: fakeSession }),
      await api.call('/imports/fatture-in-cloud', { body: {}, session: fakeSession }),
      // flusso degli eventi in tempo reale (puntata 63): 503 come ogni altro indirizzo, nessun flusso aperto
      await api.call('/events/stream', { session: fakeSession }),
    ]) {
      expect(reply.status).toBe(503);
      expect(reply.body).toEqual(UNAVAILABLE);
    }
    expect(api.lines).toHaveLength(1);
    expect(api.lines[0]?.level).toBe('warn');
    expect(api.lines[0]?.text).toMatch(/^Database non raggiungibile \(causa ECONNREFUSED\): POST \/api\/v1\/auth\/login respinta con 503/);
    expectClean(api.lines, fakeSession, 'Cliente finto');
  });

  it('dieci richieste in fila non fanno dieci righe; la salute dice database down con 200', async () => {
    for (let i = 0; i < 10; i++) expect((await api.call('/auth/login', { body: { token: ownerToken } })).status).toBe(503);
    expect(api.lines).toHaveLength(1);
    const health = await api.call('/health');
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ status: 'ok', service: 'api', database: 'down' });
    expect(api.lines).toHaveLength(1);
    expectClean(api.lines);
  });
});

/** Inoltro TCP verso PostgreSQL che la prova spegne (connessioni chiuse, porta rifiutata) e riaccende. */
async function tcpRelay(target: URL) {
  const sockets = new Set<Socket>();
  const port = await freePort();
  let server: Server | null = null;
  const up = async () => {
    server = createServer((client) => {
      const upstream = connect(Number(target.port || 5432), target.hostname);
      sockets.add(client).add(upstream);
      client.pipe(upstream).pipe(client);
      const drop = () => {
        client.destroy();
        upstream.destroy();
        sockets.delete(client);
        sockets.delete(upstream);
      };
      client.on('error', drop).on('close', drop);
      upstream.on('error', drop).on('close', drop);
    });
    await new Promise<void>((resolve) => server?.listen(port, '127.0.0.1', resolve));
  };
  const down = async () => {
    const closing = server;
    server = null;
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    if (closing) await new Promise<void>((resolve) => closing.close(() => resolve()));
  };
  await up();
  return { port, up, down };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(25);
}

describe('caduta e ritorno del database (database usa e getta dietro un inoltro)', () => {
  let testDb: TestDatabase;
  let db: Database;
  let closeDb: () => Promise<void>;
  let relay: Awaited<ReturnType<typeof tcpRelay>>;
  let api: Awaited<ReturnType<typeof startApp>>;
  let session: string;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    ({ db, close: closeDb } = createDatabase(testDb.url, { max: 2 }));
    const owner = await seedOwner(db, { organizationName: 'Azienda finta', email: OWNER_EMAIL, fullName: 'Proprietario Finto' });
    session = randomBytes(32).toString('base64url');
    await db.insert(schema.ownerSessions).values({
      organizationId: owner.organizationId,
      userId: owner.userId,
      tokenHash: createHash('sha256').update(session).digest('hex'),
      status: 'active',
      verifiedAt: NOW,
      expiresAt: '2026-11-15T20:00:00.000Z',
      createdAt: NOW,
      updatedAt: NOW,
    });
    const target = new URL(testDb.url);
    relay = await tcpRelay(target);
    const viaRelay = new URL(testDb.url);
    viaRelay.hostname = '127.0.0.1';
    viaRelay.port = String(relay.port);
    api = await startApp(viaRelay.toString());
  });

  afterAll(async () => {
    await api?.app.close();
    await relay?.down();
    await closeDb?.();
    await testDb?.drop();
  });

  it('caduta ⇒ 503 senza uscire dalla sessione; ritorno ⇒ la richiesta successiva funziona e una riga di ripresa', async () => {
    const before = await api.call('/me', { session });
    expect(before.status).toBe(200);
    expect(before.body.email).toBe(OWNER_EMAIL);
    expect((await api.call('/health')).body).toMatchObject({ database: 'up' });
    api.lines.length = 0;

    await relay.down();
    for (let i = 0; i < 5; i++) {
      const reply = await api.call('/me', { session });
      expect(reply.status).toBe(503);
      expect(reply.body).toEqual(UNAVAILABLE);
      // nessun cookie cancellato: il proprietario non viene fatto uscire
      expect(reply.setCookie).toEqual([]);
    }
    expect(api.lines.filter((line) => line.level === 'warn')).toHaveLength(1);
    expect(api.lines[0]?.text).toMatch(/^Database non raggiungibile \(causa (CONNECTION_CLOSED|ECONNREFUSED|ECONNRESET)\): GET \/api\/v1\/me/);

    await relay.up();
    // attesa fra i tentativi di connessione dell'API: al più un secondo
    await sleep(1100);
    const after = await api.call('/me', { session });
    expect(after.status).toBe(200);
    expect(after.body.email).toBe(OWNER_EMAIL);
    await until(() => api.lines.some((line) => line.text.startsWith('Database di nuovo raggiungibile')));
    const recovery = api.lines.filter((line) => line.text.startsWith('Database di nuovo raggiungibile'));
    expect(recovery).toHaveLength(1);
    expect(recovery[0]?.text).toMatch(/: 5 richieste respinte con 503 in tutto\./);
    expect(api.lines).toHaveLength(2);
    expectClean(api.lines, session);
  });

  it('errore inatteso del database ⇒ 500 generico; nel registro SQLSTATE e tabella, mai i valori dei parametri', async () => {
    const marker = `valore-riconoscibile-${randomBytes(4).toString('hex')}`;
    // tabella tolta di mezzo nel solo database usa e getta: la query dell'elenco fallisce con 42P01
    await db.execute(sql`alter table clients rename to clients_nascosta`);
    try {
      api.lines.length = 0;
      const reply = await api.call(`/clients?q=${marker}`, { session });
      expect(reply.status).toBe(500);
      expect(reply.body).toEqual({ statusCode: 500, message: 'Internal server error' });
      const errors = api.lines.filter((line) => line.level === 'error');
      expect(errors).toHaveLength(1);
      const text = errors[0]?.text ?? '';
      expect(text).toMatch(/^Errore inatteso del database su GET \/api\/v1\/clients · SQLSTATE 42P01/);
      expect(text).toContain('parametri (valori non registrati)');
      expect(text).toMatch(/query: select .*\$1/);
      expect(text).toContain("Traccia dell'applicazione:");
      expect(text).not.toContain(marker);
      expect(text).not.toContain('params:');
      expect(text).not.toContain(OWNER_EMAIL);
      expect(api.lines.map((line) => line.text).join('\n')).not.toContain(marker);
    } finally {
      await db.execute(sql`alter table clients_nascosta rename to clients`);
    }
    // e il database è sempre lì: nessuna riga di «non raggiungibile»
    expect((await api.call('/clients', { session })).status).toBe(200);
    expect(api.lines.some((line) => line.text.includes('non raggiungibile'))).toBe(false);
  });

  it('gli errori di dominio restano quelli di sempre (404 sul record inesistente, nessuna riga)', async () => {
    api.lines.length = 0;
    const reply = await api.call(`/clients/${crypto.randomUUID()}`, { session });
    expect(reply.status).toBe(404);
    expect(reply.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
    expect(api.lines).toEqual([]);
  });
});
