import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, schema, seedOwner } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { createApp } from '../app.js';
import type { EventStreamSettings } from '../events/event-stream-settings.js';
import { base32Encode } from '../auth/totp.js';

// Banco di prova delle anagrafiche e del CRM: PostgreSQL reale (database usa e getta), API via HTTP,
// due aziende con una sessione attiva ciascuna, inserita direttamente nel database.
// Escluso dalla compilazione (tsconfig.build.json): serve solo alle prove.

export interface Reply<T = Record<string, unknown>> {
  status: number;
  body: T;
}

export type Api = <T = Record<string, unknown>>(
  path: string,
  options?: { method?: string; body?: unknown; session?: string | null },
) => Promise<Reply<T>>;

export interface Harness {
  db: Database;
  /** Indirizzo dell'API in ascolto (per le richieste con un corpo che non è JSON, per esempio un file). */
  baseUrl: string;
  /** Indirizzo del database usa e getta (per una coda pg-boss che fa da worker nelle prove). */
  databaseUrl: string;
  /** Chiamata come proprietario dell'azienda A (predefinita) o con la sessione indicata (`null` = senza). */
  api: Api;
  /** Come `api`, ma restituisce la risposta grezza (per i file, per esempio il PDF di un'offerta). */
  raw: (path: string, options?: { method?: string; body?: unknown; session?: string | null }) => Promise<Response>;
  sessionA: string;
  sessionB: string;
  organizationA: string;
  organizationB: string;
  /** Proprietari delle due aziende (utenti). */
  userA: string;
  userB: string;
  /**
   * Sposta l'orologio dell'API (istante ISO) e la scadenza delle due sessioni, che restano valide;
   * `resetNow()` riporta tutto a `NOW`.
   */
  setNow(instant: string): Promise<void>;
  resetNow(): Promise<void>;
  close(): Promise<void>;
}

export const NOW = '2026-11-13T08:00:00.000Z';

export async function activeSession(db: Database, organizationId: string, userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.insert(schema.ownerSessions).values({
    organizationId,
    userId,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    status: 'active',
    verifiedAt: NOW,
    expiresAt: '2026-11-13T20:00:00.000Z',
    createdAt: NOW,
    updatedAt: NOW,
  });
  return token;
}

export interface HarnessOptions {
  /** Tempi e tetto del flusso degli eventi (le prove del flusso li accorciano). */
  eventStream?: Partial<EventStreamSettings>;
}

export async function startHarness(options: HarnessOptions = {}): Promise<Harness> {
  const testDb: TestDatabase = await createTestDatabase();
  const { db, close: closeDb } = createDatabase(testDb.url, { max: 2 });
  const a = await seedOwner(db, { organizationName: 'Azienda A', email: 'a@example.test', fullName: 'Proprietario A' });
  const b = await seedOwner(db, { organizationName: 'Azienda B', email: 'b@example.test', fullName: 'Proprietario B' });
  const sessionA = await activeSession(db, a.organizationId, a.userId);
  const sessionB = await activeSession(db, b.organizationId, b.userId);

  let now = new Date(NOW);
  const app: INestApplication = await createApp({
    databaseUrl: testDb.url,
    env: {
      OWNER_API_TOKEN: randomBytes(32).toString('base64url'),
      OWNER_TOTP_SECRET: base32Encode(randomBytes(20)),
      OWNER_EMAIL: 'a@example.test',
    },
    clock: { now: () => new Date(now) },
    logger: false,
    ...(options.eventStream === undefined ? {} : { eventStream: options.eventStream }),
  });
  await app.listen(0, '127.0.0.1');
  const baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');

  const moveClock = async (instant: string) => {
    now = new Date(instant);
    await db
      .update(schema.ownerSessions)
      .set({ expiresAt: new Date(now.getTime() + 12 * 3_600_000).toISOString() });
  };

  const raw: Harness['raw'] = (path, options = {}) => {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    const session = options.session === undefined ? sessionA : options.session;
    if (session !== null) headers.cookie = `iw_session=${session}`;
    return fetch(`${baseUrl}/api/v1${path}`, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  };
  const api: Api = async (path, options = {}) => {
    const response = await raw(path, options);
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : {}) as never };
  };

  return {
    db,
    baseUrl,
    databaseUrl: testDb.url,
    api,
    raw,
    sessionA,
    sessionB,
    organizationA: a.organizationId,
    organizationB: b.organizationId,
    userA: a.userId,
    userB: b.userId,
    setNow: (instant) => moveClock(instant),
    resetNow: () => moveClock(NOW),
    close: async () => {
      await app.close();
      await closeDb();
      await testDb.drop();
    },
  };
}

/** Identificativo valido che non esiste. */
export const missingId = () => crypto.randomUUID();
