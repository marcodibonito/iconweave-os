import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, count, eq, gt, inArray, schema, sql } from '@iconweave/database';
import { DatabaseService } from '../database/database.service.js';
import { AUTH_CONFIG, type AuthConfig, type AuthConfigState } from './auth.config.js';
import { AuthError } from './auth.errors.js';
import { CLOCK, type Clock } from './clock.js';
import { matchTotp } from './totp.js';

const { ownerLoginFailures, ownerSessions, ownerTotpState, organizations, users } = schema;

/** Durate e soglie dell'accesso (decisioni del proprietario). */
export const PENDING_SESSION_SECONDS = 10 * 60;
export const ACTIVE_SESSION_SECONDS = 12 * 60 * 60;
export const MAX_FAILURES_PER_SESSION = 5;
export const MAX_FAILURES_GLOBAL = 10;
export const GLOBAL_FAILURE_WINDOW_SECONDS = 15 * 60;

/** Un token di sessione valido: 32 byte casuali in base64url. */
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type SessionStatus = 'none' | 'pending' | 'active';

export interface OwnerContext {
  sessionId: string;
  userId: string;
  organizationId: string;
}

export interface IssuedSession {
  token: string;
  maxAgeSeconds: number;
}

export interface OwnerProfile {
  email: string;
  fullName: string;
  organization: string;
}

interface Owner {
  userId: string;
  organizationId: string;
}

const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');
const newSessionToken = () => randomBytes(32).toString('base64url');
const plusSeconds = (date: Date, seconds: number) => new Date(date.getTime() + seconds * 1000).toISOString();

/**
 * Accesso del proprietario in due fattori, con sessioni sul server.
 * Codice deterministico: nessuna decisione è affidata a un LLM.
 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(AUTH_CONFIG) private readonly configState: AuthConfigState,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Configurazione completa oppure accesso chiuso (503). */
  private config(): AuthConfig {
    if (!this.configState.ok) throw new AuthError('AUTH_NOT_CONFIGURED');
    return this.configState.config;
  }

  /** Il proprietario è l'unico utente con OWNER_EMAIL; se manca o è ambiguo l'accesso è chiuso. */
  private async owner(config: AuthConfig): Promise<Owner> {
    const rows = await this.db
      .select({ userId: users.id, organizationId: users.organizationId })
      .from(users)
      .where(eq(sql`lower(${users.email})`, config.ownerEmail))
      .limit(2);
    const [owner] = rows;
    if (!owner || rows.length > 1) throw new AuthError('AUTH_NOT_CONFIGURED');
    return owner;
  }

  /** Codici errati recenti su tutte le sessioni dell'azienda. */
  private async recentFailures(executor: Pick<typeof this.db, 'select'>, owner: Owner, now: Date): Promise<number> {
    const since = plusSeconds(now, -GLOBAL_FAILURE_WINDOW_SECONDS);
    const [row] = await executor
      .select({ n: count() })
      .from(ownerLoginFailures)
      .where(and(eq(ownerLoginFailures.organizationId, owner.organizationId), gt(ownerLoginFailures.occurredAt, since)));
    return row?.n ?? 0;
  }

  private async assertNotLockedGlobally(executor: Pick<typeof this.db, 'select'>, owner: Owner, now: Date) {
    if ((await this.recentFailures(executor, owner, now)) >= MAX_FAILURES_GLOBAL) {
      throw new AuthError('AUTH_TOO_MANY_FAILURES');
    }
  }

  /** Stato della sessione indicata dal cookie. */
  async status(cookieToken: string | undefined): Promise<SessionStatus> {
    this.config();
    if (!cookieToken || !SESSION_TOKEN_PATTERN.test(cookieToken)) return 'none';
    const now = this.clock.now().toISOString();
    const [row] = await this.db
      .select({ status: ownerSessions.status })
      .from(ownerSessions)
      .where(
        and(
          eq(ownerSessions.tokenHash, sha256Hex(cookieToken)),
          inArray(ownerSessions.status, ['pending', 'active']),
          gt(ownerSessions.expiresAt, now),
        ),
      )
      .limit(1);
    return row?.status === 'pending' || row?.status === 'active' ? row.status : 'none';
  }

  /** Primo fattore: il token giusto apre una sessione in attesa, che da sola non autorizza nulla. */
  async login(token: string, previousCookie: string | undefined): Promise<IssuedSession> {
    const config = this.config();
    const owner = await this.owner(config);
    const now = this.clock.now();
    await this.assertNotLockedGlobally(this.db, owner, now);
    const given = createHash('sha256').update(token).digest();
    if (!timingSafeEqual(given, config.ownerTokenDigest)) throw new AuthError('AUTH_DENIED');

    const sessionToken = newSessionToken();
    await this.db.transaction(async (tx) => {
      if (previousCookie && SESSION_TOKEN_PATTERN.test(previousCookie)) {
        await tx
          .update(ownerSessions)
          .set({ status: 'revoked', revokedAt: now.toISOString(), updatedAt: now.toISOString() })
          .where(
            and(
              eq(ownerSessions.tokenHash, sha256Hex(previousCookie)),
              inArray(ownerSessions.status, ['pending', 'active']),
            ),
          );
      }
      await tx.insert(ownerSessions).values({
        organizationId: owner.organizationId,
        userId: owner.userId,
        tokenHash: sha256Hex(sessionToken),
        status: 'pending',
        expiresAt: plusSeconds(now, PENDING_SESSION_SECONDS),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
    });
    return { token: sessionToken, maxAgeSeconds: PENDING_SESSION_SECONDS };
  }

  /**
   * Secondo fattore: il codice giusto porta la sessione in attesa ad attiva e ruota il token.
   * Ogni passo TOTP vale una volta sola; cinque errori bloccano la sessione; dieci errori in 15 minuti
   * fermano ogni accesso. Le verifiche dell'azienda sono serializzate da un lock consultivo.
   */
  async verify(cookieToken: string | undefined, code: string): Promise<IssuedSession> {
    const config = this.config();
    const owner = await this.owner(config);
    const now = this.clock.now();
    const nowIso = now.toISOString();
    await this.assertNotLockedGlobally(this.db, owner, now);
    if (!cookieToken || !SESSION_TOKEN_PATTERN.test(cookieToken)) throw new AuthError('AUTH_SESSION_REQUIRED');
    const tokenHash = sha256Hex(cookieToken);
    const newToken = newSessionToken();

    const outcome = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`iconweave:owner-auth:${owner.organizationId}`}))`);
      if ((await this.recentFailures(tx, owner, now)) >= MAX_FAILURES_GLOBAL) return 'locked-globally' as const;

      const [session] = await tx
        .select()
        .from(ownerSessions)
        .where(
          and(
            eq(ownerSessions.tokenHash, tokenHash),
            eq(ownerSessions.status, 'pending'),
            eq(ownerSessions.userId, owner.userId),
            gt(ownerSessions.expiresAt, nowIso),
          ),
        )
        .for('update');
      if (!session) return 'no-session' as const;

      const step = matchTotp(config.totpKey, code, now.getTime());
      if (step !== null) {
        // Il passo si consuma solo se supera l'ultimo usato: stesso codice o passo precedente ⇒ errore.
        const consumed = await tx
          .insert(ownerTotpState)
          .values({ userId: owner.userId, organizationId: owner.organizationId, lastUsedStep: step, updatedAt: nowIso })
          .onConflictDoUpdate({
            target: ownerTotpState.userId,
            set: { lastUsedStep: step, updatedAt: nowIso },
            setWhere: sql`${ownerTotpState.lastUsedStep} < ${step}`,
          })
          .returning({ userId: ownerTotpState.userId });
        if (consumed.length === 1) {
          await tx
            .update(ownerSessions)
            .set({
              status: 'active',
              tokenHash: sha256Hex(newToken),
              verifiedAt: nowIso,
              expiresAt: plusSeconds(now, ACTIVE_SESSION_SECONDS),
              updatedAt: nowIso,
            })
            .where(eq(ownerSessions.id, session.id));
          return 'verified' as const;
        }
      }

      const attempts = session.failedAttempts + 1;
      await tx
        .update(ownerSessions)
        .set({
          failedAttempts: attempts,
          status: attempts >= MAX_FAILURES_PER_SESSION ? 'locked' : 'pending',
          updatedAt: nowIso,
        })
        .where(eq(ownerSessions.id, session.id));
      await tx.insert(ownerLoginFailures).values({
        organizationId: owner.organizationId,
        userId: owner.userId,
        sessionId: session.id,
        occurredAt: nowIso,
      });
      return 'wrong-code' as const;
    });

    switch (outcome) {
      case 'verified':
        return { token: newToken, maxAgeSeconds: ACTIVE_SESSION_SECONDS };
      case 'locked-globally':
        throw new AuthError('AUTH_TOO_MANY_FAILURES');
      case 'no-session':
        throw new AuthError('AUTH_SESSION_REQUIRED');
      case 'wrong-code':
        throw new AuthError('AUTH_CODE_INVALID');
    }
  }

  /** Uscita: revoca sul server la sessione del cookie, in attesa o attiva. */
  async logout(cookieToken: string | undefined): Promise<void> {
    this.config();
    if (!cookieToken || !SESSION_TOKEN_PATTERN.test(cookieToken)) return;
    const now = this.clock.now().toISOString();
    await this.db
      .update(ownerSessions)
      .set({ status: 'revoked', revokedAt: now, updatedAt: now })
      .where(
        and(
          eq(ownerSessions.tokenHash, sha256Hex(cookieToken)),
          inArray(ownerSessions.status, ['pending', 'active', 'locked']),
        ),
      );
  }

  /** Sessione attiva e non scaduta, oppure errore 401. È la base della guardia. */
  async authenticate(cookieToken: string | undefined): Promise<OwnerContext> {
    this.config();
    if (!cookieToken || !SESSION_TOKEN_PATTERN.test(cookieToken)) throw new AuthError('AUTH_SESSION_REQUIRED');
    const now = this.clock.now().toISOString();
    const [row] = await this.db
      .select({
        sessionId: ownerSessions.id,
        userId: ownerSessions.userId,
        organizationId: ownerSessions.organizationId,
      })
      .from(ownerSessions)
      .where(
        and(
          eq(ownerSessions.tokenHash, sha256Hex(cookieToken)),
          eq(ownerSessions.status, 'active'),
          gt(ownerSessions.expiresAt, now),
        ),
      )
      .limit(1);
    if (!row) throw new AuthError('AUTH_SESSION_REQUIRED');
    return row;
  }

  /** Dati del proprietario entrato, per l'interfaccia. */
  async profile(owner: OwnerContext): Promise<OwnerProfile> {
    const [row] = await this.db
      .select({ email: users.email, fullName: users.fullName, organization: organizations.name })
      .from(users)
      .innerJoin(organizations, eq(organizations.id, users.organizationId))
      .where(eq(users.id, owner.userId))
      .limit(1);
    if (!row) throw new AuthError('AUTH_SESSION_REQUIRED');
    return row;
  }

  /** Il cookie va marcato Secure? (in produzione sì). Senza configurazione vale la scelta prudente. */
  get cookieSecure(): boolean {
    return this.configState.ok ? this.configState.config.cookieSecure : true;
  }
}
