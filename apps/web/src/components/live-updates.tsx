'use client';

// Aggiornamenti in tempo reale (puntata 63). La struttura delle pagine riservata monta `LiveUpdatesProvider`, che apre
// UN solo `EventSource('/eventi')` per scheda del browser. Le pagine dichiarano gli argomenti che le interessano con
// `<LiveTopics topics={[…]} />`; la struttura aggiunge quelli dei numeri sulle icone. All'arrivo di un evento pertinente
// la pagina si rilegge dall'API (`router.refresh()`) dopo un piccolo ritardo che raggruppa più eventi; se il
// proprietario sta scrivendo in un modulo l'aggiornamento aspetta che abbia finito (o che prema «Novità in attesa»).
// Con il collegamento interrotto la pagina si rilegge ogni 30 secondi (riserva, `AutoRefresh`) e il flusso si riapre.
// Le regole sono pure, in lib/live-updates.ts.
import type { DomainEventTopic } from '@iconweave/contracts';
import { useRouter } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  type ConnectionEvent,
  type ConnectionState,
  EVENT_STREAM_URL,
  eventTopic,
  FALLBACK_INTERVAL_MS,
  fallbackActive,
  heldByWriting,
  INDICATOR_TEXT,
  type IndicatorState,
  INITIAL_CONNECTION,
  indicatorState,
  isEditableField,
  isRelevant,
  nextConnection,
  refreshDelay,
  refreshOnReopen,
  SHELL_TOPICS,
  shouldHold,
  topicSet,
  type WritingState,
} from '../lib/live-updates';
import { AutoRefresh } from './auto-refresh';
import { LiveIcon, PauseIcon, UnpluggedIcon } from './icons';

interface Registry {
  register(topics: readonly DomainEventTopic[]): () => void;
}

interface Status {
  state: IndicatorState;
  refreshNow(): void;
}

const RegistryContext = createContext<Registry | null>(null);
const StatusContext = createContext<Status | null>(null);

/** Il modulo che contiene l'elemento, se è un campo in cui si scrive. */
function editableForm(target: EventTarget | null): HTMLFormElement | null {
  if (!(target instanceof HTMLElement)) return null;
  const form = target.closest('form');
  const field = target as HTMLElement & { type?: string };
  return isEditableField({
    tagName: target.tagName,
    type: typeof field.type === 'string' ? field.type : undefined,
    isContentEditable: target.isContentEditable,
    inForm: form !== null,
  })
    ? form
    : null;
}

export function LiveUpdatesProvider({ baseTopics = SHELL_TOPICS, children }: { baseTopics?: readonly DomainEventTopic[]; children: ReactNode }) {
  const router = useRouter();
  const registrations = useRef(new Map<number, readonly DomainEventTopic[]>([[0, baseTopics]]));
  const nextKey = useRef(1);
  const [connection, setConnection] = useState<ConnectionState>(INITIAL_CONNECTION);
  const connectionRef = useRef<ConnectionState>(INITIAL_CONNECTION);
  /** Novità arrivate e non ancora mostrate perché il proprietario scrive. */
  const [pending, setPending] = useState(false);
  /** C'è un aggiornamento dovuto. */
  const owed = useRef(false);
  const timer = useRef<number | null>(null);
  const lastRefreshAt = useRef<number | null>(null);
  const focusInForm = useRef(false);
  const dirtyForms = useRef(new Set<HTMLFormElement>());
  const openStream = useRef<() => void>(() => undefined);
  const source = useRef<EventSource | null>(null);

  const writingState = useCallback((): WritingState => {
    for (const form of dirtyForms.current) if (!form.isConnected) dirtyForms.current.delete(form);
    return {
      focusInForm: focusInForm.current,
      dirtyForms: dirtyForms.current.size,
      hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden',
    };
  }, []);

  const refresh = useCallback(() => {
    owed.current = false;
    setPending(false);
    lastRefreshAt.current = Date.now();
    router.refresh();
  }, [router]);

  const attempt = useCallback(() => {
    timer.current = null;
    if (!owed.current) return;
    const state = writingState();
    if (shouldHold(state)) {
      setPending(heldByWriting(state));
      return;
    }
    refresh();
  }, [refresh, writingState]);

  /** Un aggiornamento è dovuto: parte dopo il raggruppamento, se nessuno scrive. */
  const request = useCallback(() => {
    owed.current = true;
    if (timer.current !== null) return;
    timer.current = window.setTimeout(attempt, refreshDelay(Date.now(), lastRefreshAt.current));
  }, [attempt]);

  /** Clic su «Novità in attesa»: si aggiorna adesso; i moduli a metà restano com'erano nel browser. */
  const refreshNow = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    dirtyForms.current.clear();
    refresh();
  }, [refresh]);

  const apply = useCallback(
    (event: ConnectionEvent) => {
      const previous = connectionRef.current;
      const next = nextConnection(previous, event);
      connectionRef.current = next;
      setConnection(next);
      if (refreshOnReopen(previous, next)) request();
      if (fallbackActive(next) && source.current) {
        // il browser non riprova più (o ha riprovato troppe volte): lo riapre la riserva a ogni giro
        source.current.close();
        source.current = null;
      }
    },
    [request],
  );

  // Il flusso: uno per scheda, aperto finché la struttura resta montata.
  useEffect(() => {
    if (typeof EventSource === 'undefined') {
      apply({ kind: 'error', closed: true });
      return;
    }
    const open = () => {
      if (source.current) return;
      const stream = new EventSource(EVENT_STREAM_URL);
      source.current = stream;
      stream.addEventListener('open', () => apply({ kind: 'open' }));
      stream.addEventListener('error', () => {
        if (source.current !== stream) return;
        apply({ kind: 'error', closed: stream.readyState === EventSource.CLOSED });
      });
      stream.addEventListener('domain', (event) => {
        const topics = topicSet(registrations.current.values());
        if (isRelevant(eventTopic((event as MessageEvent<unknown>).data), topics)) request();
      });
      // eventi persi oltre la ripresa: si rilegge tutto
      stream.addEventListener('reset', () => request());
    };
    openStream.current = open;
    open();
    return () => {
      source.current?.close();
      source.current = null;
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
    };
  }, [apply, request]);

  // Chi scrive: fuoco nei campi dei moduli, moduli modificati e non inviati, scheda nascosta.
  useEffect(() => {
    const release = () => {
      if (owed.current) request();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (editableForm(event.target)) focusInForm.current = true;
    };
    const onFocusOut = (event: FocusEvent) => {
      focusInForm.current = editableForm(event.relatedTarget) !== null;
      const left = event.target instanceof HTMLElement ? event.target.closest('form') : null;
      const entered = event.relatedTarget instanceof HTMLElement ? event.relatedTarget.closest('form') : null;
      // si esce da un modulo modificato (non da un campo all'altro, né verso un pulsante dello stesso modulo):
      // l'aggiornamento in attesa può partire
      if (left && left !== entered) dirtyForms.current.delete(left);
      release();
    };
    const onInput = (event: Event) => {
      const form = editableForm(event.target);
      if (form) dirtyForms.current.add(form);
    };
    const onSubmitOrReset = (event: Event) => {
      if (event.target instanceof HTMLFormElement) dirtyForms.current.delete(event.target);
      release();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') release();
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('input', onInput, true);
    document.addEventListener('change', onInput, true);
    document.addEventListener('submit', onSubmitOrReset, true);
    document.addEventListener('reset', onSubmitOrReset, true);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('change', onInput, true);
      document.removeEventListener('submit', onSubmitOrReset, true);
      document.removeEventListener('reset', onSubmitOrReset, true);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [request]);

  // Riserva: a ogni giro la pagina si rilegge (con le stesse attese di chi scrive) e il flusso prova a riaprirsi.
  const fallbackTick = useCallback(() => {
    request();
    openStream.current();
  }, [request]);

  const registry = useMemo<Registry>(
    () => ({
      register(topics) {
        const key = nextKey.current++;
        registrations.current.set(key, topics);
        return () => {
          registrations.current.delete(key);
        };
      },
    }),
    [],
  );
  const state = indicatorState(connection.status, pending);
  const status = useMemo<Status>(() => ({ state, refreshNow }), [state, refreshNow]);

  return (
    <RegistryContext.Provider value={registry}>
      <StatusContext.Provider value={status}>
        <AutoRefresh active={fallbackActive(connection)} intervalMs={FALLBACK_INTERVAL_MS} onTick={fallbackTick} />
        {children}
      </StatusContext.Provider>
    </RegistryContext.Provider>
  );
}

/**
 * Argomenti che interessano alla pagina (o a una sua sezione): gli eventi di questi argomenti la fanno rileggere.
 * `active` falso ⇒ nessun argomento registrato. Fuori dalla struttura riservata (anteprima dello stile) non fa nulla.
 */
export function LiveTopics({ topics, active = true }: { topics: readonly DomainEventTopic[]; active?: boolean }) {
  const registry = useContext(RegistryContext);
  const key = [...topics].sort().join(',');
  useEffect(() => {
    if (!registry || !active || key === '') return;
    return registry.register(key.split(',') as DomainEventTopic[]);
  }, [registry, active, key]);
  return null;
}

const ICONS = { connecting: LiveIcon, live: LiveIcon, pending: PauseIcon, broken: UnpluggedIcon } as const;

/**
 * Indicatore dell'intestazione, solo presentazione (lo usa anche la demo). Testo visibile, icona diversa per stato
 * (non solo il colore), `role="status"` perché i lettori di schermo dicano i cambi senza interrompere. Con le novità in
 * attesa è un pulsante che aggiorna subito.
 */
export function LiveStatusView({ state, onRefresh }: { state: IndicatorState; onRefresh?: () => void }) {
  const text = INDICATOR_TEXT[state];
  const Icon = ICONS[state];
  const content = (
    <>
      <Icon size={17} />
      <span className="live-status-long">{text.label}</span>
      <span className="live-status-short" aria-hidden="true">
        {text.short}
      </span>
    </>
  );
  return (
    <div className={`live-status live-status-${state}`} role="status" aria-live="polite" title={text.title}>
      {state === 'pending' && onRefresh ? (
        <button type="button" className="live-status-button" onClick={onRefresh} title={text.title}>
          {content}
        </button>
      ) : (
        content
      )}
    </div>
  );
}

/** Indicatore collegato al flusso della scheda. */
export function LiveStatus() {
  const status = useContext(StatusContext);
  if (!status) return null;
  return <LiveStatusView state={status.state} onRefresh={status.refreshNow} />;
}
