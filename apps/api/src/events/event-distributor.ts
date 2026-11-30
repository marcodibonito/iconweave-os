import { Inject, Injectable, Logger, type BeforeApplicationShutdown } from '@nestjs/common';
import {
  type DomainEventListener,
  type DomainEventRow,
  listenDomainEvents,
  readDomainEventById,
  readDomainEventsAfter,
  readLastDomainEventId,
  safeErrorLabel,
} from '@iconweave/database';
import { API_CONNECT_TIMEOUT_SECONDS, apiBackoff, DATABASE_URL, DatabaseService } from '../database/database.service.js';

/** Un flusso aperto: riceve gli eventi della sua azienda, o la richiesta di rileggere tutto. */
export interface EventSubscriber {
  organizationId: string;
  sessionId: string;
  deliver(row: DomainEventRow): void;
  /** Eventi persi che il distributore non sa più recuperare: il browser rilegge la pagina intera. */
  reset(): void;
  /** Chiusura dall'API (arresto). */
  close(): void;
}

/**
 * Al ritorno dell'ascolto il recupero riparte un po' prima dell'ultimo identificativo visto: gli identificativi nascono
 * all'inserimento, i commit possono arrivare in un altro ordine. I doppioni li scarta l'elenco degli ultimi visti.
 */
export const RECOVERY_MARGIN = 100;
/** Eventi recuperati al più dopo un'interruzione dell'ascolto; oltre, ogni flusso riceve `reset`. */
export const RECOVERY_MAX = 2000;
/** Identificativi ricordati per scartare i doppioni (notifica e recupero dello stesso evento). */
const RECENT_IDS = 5000;

/**
 * Distributore degli eventi di dominio: UN solo `LISTEN iconweave_domain_events` per processo dell'API, aperto al primo
 * flusso e tenuto finché l'API resta accesa. All'arrivo di un identificativo legge l'evento da `domain_events` e lo
 * inoltra ai soli flussi della stessa azienda. Quando l'ascolto torna dopo un'interruzione del database recupera gli
 * eventi persi dall'ultimo identificativo visto. Le notifiche si trattano una alla volta, in ordine d'arrivo.
 * Nel registro mai identificativi di aziende, sessioni o entità: solo il codice dell'errore.
 */
@Injectable()
export class EventDistributor implements BeforeApplicationShutdown {
  private readonly logger = new Logger('Eventi');
  private readonly subscribers = new Set<EventSubscriber>();
  private listener: DomainEventListener | null = null;
  private starting: Promise<void> | null = null;
  private listenedOnce = false;
  private lastSeenId = 0;
  private readonly recent = new Set<number>();
  private chain: Promise<void> = Promise.resolve();
  private closed = false;
  /** Un solo avviso finché la lettura degli eventi non torna a riuscire. */
  private failing = false;

  constructor(
    @Inject(DATABASE_URL) private readonly url: string,
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  /** Flussi aperti dalla sessione (per il tetto per sessione). */
  sessionStreams(sessionId: string): number {
    let count = 0;
    for (const subscriber of this.subscribers) if (subscriber.sessionId === sessionId) count++;
    return count;
  }

  /** Flussi aperti in tutto (prove). */
  get streams(): number {
    return this.subscribers.size;
  }

  subscribe(subscriber: EventSubscriber): () => void {
    this.subscribers.add(subscriber);
    return () => {
      this.subscribers.delete(subscriber);
    };
  }

  /**
   * Apre l'ascolto se non è già aperto. Rifiuta se il database non è raggiungibile (il controller risponde 503 come per
   * ogni altro indirizzo); il flusso successivo riprova.
   */
  async ensureListening(): Promise<void> {
    if (this.listener) return;
    if (this.closed) throw new Error('API in chiusura');
    this.starting ??= this.start().finally(() => {
      this.starting = null;
    });
    await this.starting;
  }

  /** Attende che le notifiche già arrivate siano state smistate (prove). */
  async settled(): Promise<void> {
    await this.chain;
  }

  private async start(): Promise<void> {
    const listener = await listenDomainEvents(this.url, {
      onEventId: (id) => this.enqueue(() => this.handleId(id)),
      onListen: () => this.enqueue(() => this.onListen()),
      connectTimeoutSeconds: API_CONNECT_TIMEOUT_SECONDS,
      backoff: apiBackoff,
    });
    if (this.closed) {
      await listener.close();
      return;
    }
    this.listener = listener;
  }

  private enqueue(task: () => Promise<void>): void {
    this.chain = this.chain.then(task).then(
      () => {
        if (this.failing) {
          this.failing = false;
          this.logger.log('Eventi in tempo reale di nuovo letti dal database');
        }
      },
      (error: unknown) => {
        if (!this.failing) {
          this.failing = true;
          this.logger.warn(`Eventi in tempo reale non letti (${safeErrorLabel(error)}): recupero al ritorno dell'ascolto`);
        }
      },
    );
  }

  private async onListen(): Promise<void> {
    if (!this.listenedOnce) {
      // primo ascolto: si parte da adesso (la ripresa di ogni flusso la fa il controller con `Last-Event-ID`)
      this.lastSeenId = Math.max(this.lastSeenId, await readLastDomainEventId(this.database.db));
      this.listenedOnce = true;
      return;
    }
    const rows = await readDomainEventsAfter(this.database.db, {
      afterId: Math.max(0, this.lastSeenId - RECOVERY_MARGIN),
      limit: RECOVERY_MAX + 1,
    });
    if (rows.length > RECOVERY_MAX) {
      this.lastSeenId = Math.max(this.lastSeenId, await readLastDomainEventId(this.database.db));
      for (const subscriber of [...this.subscribers]) subscriber.reset();
      return;
    }
    for (const row of rows) this.dispatch(row);
  }

  private async handleId(id: number): Promise<void> {
    if (this.recent.has(id)) return;
    const row = await readDomainEventById(this.database.db, id);
    if (row) this.dispatch(row);
  }

  private dispatch(row: DomainEventRow): void {
    if (this.recent.has(row.id)) return;
    this.remember(row.id);
    if (row.id > this.lastSeenId) this.lastSeenId = row.id;
    for (const subscriber of [...this.subscribers]) {
      if (subscriber.organizationId === row.organizationId) subscriber.deliver(row);
    }
  }

  private remember(id: number): void {
    this.recent.add(id);
    if (this.recent.size > RECENT_IDS) {
      // il più vecchio inserito esce per primo (un Set conserva l'ordine d'inserimento)
      const oldest = this.recent.values().next().value;
      if (oldest !== undefined) this.recent.delete(oldest);
    }
  }

  /** Prima che il server HTTP si chiuda: i flussi aperti terminano (altrimenti la chiusura li aspetterebbe). */
  async beforeApplicationShutdown(): Promise<void> {
    this.closed = true;
    for (const subscriber of [...this.subscribers]) subscriber.close();
    this.subscribers.clear();
    await this.starting?.catch(() => undefined);
    await this.listener?.close().catch(() => undefined);
    this.listener = null;
    await this.chain;
  }
}
