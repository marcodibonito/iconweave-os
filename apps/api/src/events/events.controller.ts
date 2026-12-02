import { Controller, Get, Inject, Req, Res, UseGuards } from '@nestjs/common';
import {
  EVENT_STREAM_REPLAY_MAX,
  parseLastEventId,
} from '@iconweave/contracts';
import { retentionResetNeeded } from '@iconweave/core';
import { type DomainEventRow, maxDeletedDomainEventId, readDomainEventsAfter, readLastDomainEventId } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { AuthService } from '../auth/auth.service.js';
import { AuthError } from '../auth/auth.errors.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { readCookie, SESSION_COOKIE } from '../auth/session-cookie.js';
import { DomainError } from '../common/domain-error.js';
import { DatabaseService } from '../database/database.service.js';
import { EventDistributor, type EventSubscriber } from './event-distributor.js';
import { EVENT_STREAM_SETTINGS, type EventStreamSettings } from './event-stream-settings.js';
import { SSE_KEEPALIVE, sseDomainEvent, sseReady, sseReset, sseRetry } from './sse.js';

/** Parte della richiesta Express usata dal flusso. */
interface StreamRequest {
  headers: Record<string, string | string[] | undefined>;
  url?: string;
  on(event: 'close', listener: () => void): unknown;
}

/** Parte della risposta Express usata dal flusso. */
interface StreamResponse {
  status(code: number): unknown;
  setHeader(name: string, value: string): unknown;
  flushHeaders(): void;
  write(chunk: string): boolean;
  end(): unknown;
  readonly writableEnded: boolean;
}

const firstHeader = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

/**
 * Flusso degli eventi in tempo reale (Server-Sent Events). Si usa `@Res()` con la risposta grezza di Express e non
 * `@Sse()` di NestJS: serve leggere l'intestazione `Last-Event-ID` prima di scrivere, mandare la ripresa e `reset` con il
 * loro identificativo, il commento di mantenimento e chiudere il flusso quando la sessione scade, cose che l'Observable
 * di `@Sse()` non lascia controllare. Fino alla prima scrittura gli errori (sessione 401 dalla guardia, tetto 429,
 * database 503) passano dai filtri di sempre; dopo, la risposta è nostra e si chiude e basta.
 */
@Controller('events')
@UseGuards(OwnerSessionGuard)
export class EventsController {
  constructor(
    @Inject(EventDistributor) private readonly distributor: EventDistributor,
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(EVENT_STREAM_SETTINGS) private readonly settings: EventStreamSettings,
  ) {}

  @Get('stream')
  async stream(@CurrentOwner() owner: OwnerContext, @Req() request: StreamRequest, @Res() response: StreamResponse): Promise<void> {
    if (this.distributor.sessionStreams(owner.sessionId) >= this.settings.maxPerSession) {
      throw new DomainError(
        'EVENT_STREAM_LIMIT',
        `Troppi aggiornamenti in tempo reale aperti per questa sessione (al più ${this.settings.maxPerSession}): chiudi qualche scheda.`,
      );
    }
    const header = firstHeader(request.headers['last-event-id']);
    const query = new URL(request.url ?? '/', 'http://localhost').searchParams.get('lastEventId');
    const resumeFrom = parseLastEventId(header ?? query);

    // Database non raggiungibile ⇒ l'errore arriva ai filtri prima di scrivere: 503 come ogni altro indirizzo.
    await this.distributor.ensureListening();

    // Iscrizione prima della ripresa: gli eventi che arrivano nel frattempo aspettano in fila e poi si scartano i doppioni.
    let replaying = true;
    const pending: DomainEventRow[] = [];
    const sent = new Set<number>();
    let closed = false;
    const timers: NodeJS.Timeout[] = [];
    const write = (chunk: string) => {
      if (!closed && !response.writableEnded) response.write(chunk);
    };
    const send = (row: DomainEventRow) => {
      if (sent.has(row.id)) return;
      sent.add(row.id);
      write(sseDomainEvent(row));
    };
    const close = () => {
      if (closed) return;
      closed = true;
      for (const timer of timers) clearInterval(timer);
      unsubscribe();
      if (!response.writableEnded) response.end();
    };
    const subscriber: EventSubscriber = {
      organizationId: owner.organizationId,
      sessionId: owner.sessionId,
      deliver: (row) => (replaying ? pending.push(row) : send(row)),
      reset: () => {
        void readLastDomainEventId(this.database.db, owner.organizationId).then(
          (last) => write(sseReset(last)),
          () => write(sseReset(0)),
        );
      },
      close,
    };
    const unsubscribe = this.distributor.subscribe(subscriber);
    request.on('close', close);

    let replay: DomainEventRow[] = [];
    let reset = false;
    let orgLast: number;
    try {
      orgLast = await readLastDomainEventId(this.database.db, owner.organizationId);
      if (resumeFrom === 'invalid') {
        reset = true;
      } else if (resumeFrom !== null) {
        const overallLast = await readLastDomainEventId(this.database.db);
        if (resumeFrom > overallLast) {
          // identificativo che il database non ha mai dato (database ricreato, valore inventato)
          reset = true;
        } else {
          replay = await readDomainEventsAfter(this.database.db, {
            afterId: resumeFrom,
            organizationId: owner.organizationId,
            limit: EVENT_STREAM_REPLAY_MAX + 1,
          });
          if (replay.length > EVENT_STREAM_REPLAY_MAX) {
            reset = true;
            replay = [];
          } else if (retentionResetNeeded(resumeFrom, await maxDeletedDomainEventId(this.database.db, owner.organizationId))) {
            // la pulizia della conservazione ha tolto eventi dell'azienda successivi a quello visto: la ripresa sarebbe
            // incompleta. Letto DOPO la ripresa: una pulizia in corsa al più provoca un `reset` in più, mai un buco.
            reset = true;
            replay = [];
          }
        }
      }
    } catch (error) {
      close();
      throw error;
    }
    if (closed) return;

    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();

    write(sseRetry(this.settings.retryMs));
    if (reset) {
      write(sseReset(orgLast));
    } else {
      for (const row of replay) send(row);
    }
    replaying = false;
    for (const row of pending.splice(0).sort((a, b) => a.id - b.id)) send(row);
    // da dove riprende una riconnessione: l'ultimo evento dell'azienda al momento dell'iscrizione, o l'ultimo mandato
    const highestSent = Math.max(0, ...sent);
    if (!reset) write(sseReady(Math.max(orgLast, highestSent, typeof resumeFrom === 'number' ? resumeFrom : 0)));

    timers.push(setInterval(() => write(SSE_KEEPALIVE), this.settings.keepaliveMs));
    const token = readCookie(firstHeader(request.headers.cookie), SESSION_COOKIE);
    timers.push(
      setInterval(() => {
        this.auth.authenticate(token).then(
          (current) => {
            if (current.sessionId !== owner.sessionId) close();
          },
          (error: unknown) => {
            // sessione scaduta o chiusa con «Esci» ⇒ il flusso finisce; con il database spento si riprova al giro dopo
            if (error instanceof AuthError) close();
          },
        );
      }, this.settings.sessionCheckMs),
    );
    for (const timer of timers) timer.unref();
  }
}
