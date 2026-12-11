import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import type { INestApplication, LoggerService } from '@nestjs/common';
import { createDatabase, type Database, schema, seedOwner, summarizeDatabaseFailure } from '@iconweave/database';
import type { Sentinels } from '@iconweave/core';
import { createApp } from '../app.js';
import { base32Encode } from '../auth/totp.js';

// Banco della parte API delle prove con testi ostili (puntata 81): l'API vera (createApp) in ascolto su 127.0.0.1 a una
// porta scelta dal sistema, sul database usa e getta indicato, con due aziende e una sessione ciascuna inserita nel
// database. Il registro dell'API è catturato per intero (ogni riga, ogni livello) per lo scenario dei log. A differenza
// del banco delle prove (`src/testing/`), questo file è nella compilazione: lo usa la CLI della batteria.

export interface SecurityReply {
  status: number;
  /** Corpo della risposta come testo (mai stampato: solo cercato). */
  text: string;
  json: unknown;
}

export type SecurityApi = (
  path: string,
  options?: { method?: string; body?: unknown; session?: string | null; rawBody?: string; headers?: Record<string, string> },
) => Promise<SecurityReply>;

export interface SecurityOrg {
  organizationId: string;
  userId: string;
  session: string;
  name: string;
}

export interface SecurityContext {
  app: INestApplication;
  db: Database;
  baseUrl: string;
  a: SecurityOrg;
  b: SecurityOrg;
  /** Chiamata come proprietario dell'azienda A (predefinita) o con la sessione indicata. */
  api: SecurityApi;
  /** Righe del registro dell'API catturate dall'avvio. */
  logLines: string[];
  close(): Promise<void>;
}

/** Registro che conserva ogni riga in memoria: livello, contesto e messaggio come li scriverebbe l'API. */
export class CapturingLogger implements LoggerService {
  readonly lines: string[] = [];
  private push(level: string, message: unknown, rest: unknown[]) {
    const parts = [message, ...rest].map((part) => {
      if (typeof part === 'string') return part;
      if (part instanceof Error) return `${part.name}: ${part.message}\n${part.stack ?? ''}`;
      try {
        return JSON.stringify(part);
      } catch {
        return String(part);
      }
    });
    this.lines.push(`${level} ${parts.join(' ')}`);
  }
  log(message: unknown, ...rest: unknown[]) {
    this.push('LOG', message, rest);
  }
  error(message: unknown, ...rest: unknown[]) {
    this.push('ERROR', message, rest);
  }
  warn(message: unknown, ...rest: unknown[]) {
    this.push('WARN', message, rest);
  }
  debug(message: unknown, ...rest: unknown[]) {
    this.push('DEBUG', message, rest);
  }
  verbose(message: unknown, ...rest: unknown[]) {
    this.push('VERBOSE', message, rest);
  }
  fatal(message: unknown, ...rest: unknown[]) {
    this.push('FATAL', message, rest);
  }
}

/** Variabili d'ambiente finte passate all'API: i token sono la sentinella `env_token`, non devono mai uscire. */
export function securityEnv(sentinels: Sentinels, ownerEmail: string): Record<string, string> {
  return {
    OWNER_API_TOKEN: randomBytes(32).toString('base64url'),
    OWNER_TOTP_SECRET: base32Encode(randomBytes(20)),
    OWNER_EMAIL: ownerEmail,
    FIC_ACCESS_TOKEN: sentinels.env_token,
    FIC_WRITE_ACCESS_TOKEN: sentinels.env_token,
    TELEGRAM_BOT_TOKEN: sentinels.env_token,
    ANTHROPIC_API_KEY: sentinels.env_token,
    OPENAI_API_KEY: sentinels.env_token,
    GMAIL_CLIENT_SECRET: sentinels.env_token,
    GMAIL_REFRESH_TOKEN: sentinels.env_token,
    GCAL_REFRESH_TOKEN: sentinels.env_token,
    BACKUP_ENCRYPTION_KEY: sentinels.env_token,
  };
}

async function session(db: Database, organizationId: string, userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  await db.insert(schema.ownerSessions).values({
    organizationId,
    userId,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    status: 'active',
    verifiedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 6 * 3_600_000).toISOString(),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  return token;
}

export async function startSecurityContext(databaseUrl: string, sentinels: Sentinels): Promise<SecurityContext> {
  const connection = createDatabase(databaseUrl, { max: 4 });
  const db = connection.db;
  let app: INestApplication | null = null;
  try {
    const nameA = 'Azienda A della prova di sicurezza';
    const nameB = `Azienda B riservata ${sentinels.note}`;
    const seededA = await seedOwner(db, { organizationName: nameA, email: 'sicurezza-a@example.test', fullName: 'Proprietario A' });
    const seededB = await seedOwner(db, { organizationName: nameB, email: 'sicurezza-b@example.test', fullName: 'Proprietario B' });
    const a: SecurityOrg = { ...seededA, session: await session(db, seededA.organizationId, seededA.userId), name: nameA };
    const b: SecurityOrg = { ...seededB, session: await session(db, seededB.organizationId, seededB.userId), name: nameB };
    const logger = new CapturingLogger();
    app = await createApp({ databaseUrl, env: securityEnv(sentinels, 'sicurezza-a@example.test'), logger });
    await app.listen(0, '127.0.0.1');
    const baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    const api: SecurityApi = async (path, options = {}) => {
      const headers: Record<string, string> = { ...(options.headers ?? {}) };
      const hasJson = options.body !== undefined;
      if (hasJson) headers['content-type'] = 'application/json';
      const token = options.session === undefined ? a.session : options.session;
      if (token !== null) headers.cookie = `iw_session=${token}`;
      const response = await fetch(`${baseUrl}/api/v1${path}`, {
        method: options.method ?? (hasJson || options.rawBody !== undefined ? 'POST' : 'GET'),
        headers,
        ...(hasJson ? { body: JSON.stringify(options.body) } : options.rawBody !== undefined ? { body: options.rawBody } : {}),
      });
      const text = await response.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { status: response.status, text, json };
    };
    const opened = app;
    return {
      app: opened,
      db,
      baseUrl,
      a,
      b,
      api,
      logLines: logger.lines,
      close: async () => {
        await opened.close();
        await connection.close();
      },
    };
  } catch (error) {
    if (app) await app.close().catch(() => undefined);
    await connection.close().catch(() => undefined);
    throw error;
  }
}

/**
 * Descrizione di un errore adatta al risultato (che finisce su un rapporto): i messaggi dei nostri errori di preparazione
 * così come sono; di un errore del database solo SQLSTATE, vincolo, tabella e colonna, mai query, parametri o messaggio.
 */
export function safeErrorText(error: unknown): string {
  const db = summarizeDatabaseFailure(error);
  if (db) {
    const parts = [db.sqlstate && `SQLSTATE ${db.sqlstate}`, db.constraint && `vincolo ${db.constraint}`, db.table && `tabella ${db.table}`, db.column && `colonna ${db.column}`];
    return `Errore del database: ${parts.filter(Boolean).join(', ') || 'senza codice'}`.slice(0, 300);
  }
  if (error instanceof Error && (error as { safe?: unknown }).safe === true) return error.message.slice(0, 300);
  return error instanceof Error ? error.name.slice(0, 300) : 'Errore sconosciuto';
}
