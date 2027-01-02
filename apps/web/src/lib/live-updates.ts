// Regole degli aggiornamenti in tempo reale dell'interfaccia (puntata 63), pure e senza browser: quando un evento
// riguarda la pagina, quanto aspettare per raggruppare più eventi, quando l'aggiornamento resta in attesa perché il
// proprietario sta scrivendo, che cosa dice l'indicatore dell'intestazione e quando si passa alla riserva a intervalli.
// Il componente `components/live-updates.tsx` le applica; gli eventi sono solo segnali, i dati la pagina li rilegge
// dall'API con `router.refresh()`.
import { type DomainEventTopic, isDomainEventTopic } from '@iconweave/contracts';

/** Ritardo che raggruppa più eventi in un solo aggiornamento. */
export const REFRESH_DEBOUNCE_MS = 600;
/** Al più un aggiornamento ogni tanto, anche con molti eventi di fila (per esempio una lettura della posta). */
export const REFRESH_MIN_GAP_MS = 2000;
/** Riserva a intervalli quando il collegamento è interrotto. */
export const FALLBACK_INTERVAL_MS = 30_000;
/** Errori di fila del collegamento (con il browser che riprova da solo) prima di passare alla riserva. */
export const MAX_ERRORS_BEFORE_FALLBACK = 3;
/** Indirizzo del flusso nell'interfaccia (route di solo inoltro `app/eventi/route.ts`). */
export const EVENT_STREAM_URL = '/eventi';

/**
 * Argomenti dei numeri sulle icone e della fascia dell'arresto, che ogni pagina riservata mostra: richieste di consenso,
 * candidati della posta e bozze F24 (dalla lettura della posta), compiti proposti, azioni incerte, arresto di emergenza.
 * Le notifiche servono alla riga «Notifiche Telegram» di «Da guardare»; `worker` (avvio e arresto, puntata 113) alla fascia
 * del worker fermo.
 */
export const SHELL_TOPICS: readonly DomainEventTopic[] = ['approvals', 'mail', 'tasks', 'ledger', 'notifications', 'company', 'worker'];

/** Argomenti in più della Home: briefing e rapporti, importazioni (fatture), calendario, iniziative, backup; confronti non servono. */
export const HOME_TOPICS: readonly DomainEventTopic[] = ['reports', 'imports', 'calendar', 'initiatives', 'backups', 'retention'];

/** Unione degli argomenti registrati (struttura e pagina), senza doppioni. */
export function topicSet(registrations: Iterable<readonly string[]>): ReadonlySet<DomainEventTopic> {
  const set = new Set<DomainEventTopic>();
  for (const topics of registrations) for (const topic of topics) if (isDomainEventTopic(topic)) set.add(topic);
  return set;
}

/** Legge il campo `data` di un evento `domain`: solo l'argomento serve all'interfaccia; illeggibile ⇒ null. */
export function eventTopic(data: unknown): DomainEventTopic | null {
  if (typeof data !== 'string' || data.length > 2000) return null;
  try {
    const parsed: unknown = JSON.parse(data);
    const topic = typeof parsed === 'object' && parsed !== null ? (parsed as { topic?: unknown }).topic : undefined;
    return isDomainEventTopic(topic) ? topic : null;
  } catch {
    return null;
  }
}

/** L'evento interessa alla pagina? */
export function isRelevant(topic: DomainEventTopic | null, topics: ReadonlySet<DomainEventTopic>): boolean {
  return topic !== null && topics.has(topic);
}

/** Attesa prima del prossimo aggiornamento: almeno il raggruppamento, e non prima dell'intervallo minimo dall'ultimo. */
export function refreshDelay(now: number, lastRefreshAt: number | null): number {
  if (lastRefreshAt === null) return REFRESH_DEBOUNCE_MS;
  return Math.max(REFRESH_DEBOUNCE_MS, lastRefreshAt + REFRESH_MIN_GAP_MS - now);
}

/** Che cosa sa l'interfaccia di ciò che il proprietario sta facendo. */
export interface WritingState {
  /** Un campo di un modulo ha il fuoco. */
  focusInForm: boolean;
  /** Moduli modificati e non ancora inviati (né lasciati). */
  dirtyForms: number;
  /** Scheda nascosta: l'aggiornamento aspetta che torni visibile. */
  hidden: boolean;
}

/** L'aggiornamento resta in attesa: il proprietario scrive, ha un modulo a metà o la scheda è nascosta. */
export function shouldHold(state: WritingState): boolean {
  return state.focusInForm || state.dirtyForms > 0 || state.hidden;
}

/** Novità in attesa *per colpa della scrittura* (la scheda nascosta non si vede, non serve dirlo). */
export function heldByWriting(state: WritingState): boolean {
  return state.focusInForm || state.dirtyForms > 0;
}

/** Elemento che conta come «sta scrivendo»: campi di testo, scelte e aree modificabili dentro un modulo. */
export function isEditableField(element: { tagName: string; type?: string; isContentEditable?: boolean; inForm: boolean }): boolean {
  if (!element.inForm) return false;
  if (element.isContentEditable) return true;
  const tag = element.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag !== 'input') return false;
  const type = (element.type ?? 'text').toLowerCase();
  return !['button', 'submit', 'reset', 'image', 'hidden'].includes(type);
}

// ---------------------------------------------------------------------------------------------------------------
// Collegamento
// ---------------------------------------------------------------------------------------------------------------

export type ConnectionStatus = 'connecting' | 'live' | 'broken';

export interface ConnectionState {
  status: ConnectionStatus;
  /** Errori di fila dall'ultima apertura riuscita. */
  errors: number;
}

export const INITIAL_CONNECTION: ConnectionState = { status: 'connecting', errors: 0 };

export type ConnectionEvent =
  /** Il flusso è aperto (intestazioni 200 arrivate). */
  | { kind: 'open' }
  /**
   * Errore del flusso. `closed`: il browser non riprova da solo (risposta 401, 429, 503 o tipo sbagliato); altrimenti
   * il browser si sta riconnettendo.
   */
  | { kind: 'error'; closed: boolean };

/** Stato del collegamento dopo un evento del flusso. */
export function nextConnection(state: ConnectionState, event: ConnectionEvent): ConnectionState {
  if (event.kind === 'open') return { status: 'live', errors: 0 };
  const errors = state.errors + 1;
  if (event.closed || errors >= MAX_ERRORS_BEFORE_FALLBACK) return { status: 'broken', errors };
  return { status: state.status === 'broken' ? 'broken' : 'connecting', errors };
}

/** La riserva a intervalli è attiva (e il flusso va riaperto a ogni giro). */
export const fallbackActive = (state: ConnectionState): boolean => state.status === 'broken';

/** Dopo un errore il flusso è tornato: la pagina si rilegge una volta (eventi forse persi nel frattempo). */
export const refreshOnReopen = (previous: ConnectionState, next: ConnectionState): boolean =>
  next.status === 'live' && previous.errors > 0;

// ---------------------------------------------------------------------------------------------------------------
// Indicatore
// ---------------------------------------------------------------------------------------------------------------

export type IndicatorState = 'connecting' | 'live' | 'pending' | 'broken';

/** Stato dell'indicatore: il collegamento interrotto vince, poi le novità in attesa, poi il collegamento. */
export function indicatorState(connection: ConnectionStatus, pending: boolean): IndicatorState {
  if (connection === 'broken') return 'broken';
  if (pending) return 'pending';
  return connection;
}

export interface IndicatorText {
  /** Testo intero, sempre letto dai lettori di schermo e mostrato sugli schermi larghi. */
  label: string;
  /** Testo breve per il telefono (l'intestazione è stretta). */
  short: string;
  /** Spiegazione al passaggio del puntatore. */
  title: string;
}

export const INDICATOR_TEXT: Record<IndicatorState, IndicatorText> = {
  connecting: {
    label: 'Collegamento in corso',
    short: 'Collego…',
    title: 'Sto aprendo il collegamento per gli aggiornamenti in tempo reale.',
  },
  live: {
    label: 'In tempo reale',
    short: 'Tempo reale',
    title: 'La pagina e i numeri sulle icone si aggiornano da soli quando qualcosa cambia.',
  },
  pending: {
    label: 'Novità in attesa',
    short: 'Novità',
    title: 'Ci sono novità: la pagina si aggiorna quando finisci di scrivere. Premi per aggiornarla adesso.',
  },
  broken: {
    label: 'Collegamento interrotto: aggiorno ogni 30 secondi',
    short: 'Ogni 30 s',
    title: 'Il collegamento in tempo reale non risponde: la pagina si rilegge ogni 30 secondi finché non torna.',
  },
};
