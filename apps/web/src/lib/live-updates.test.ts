import { DOMAIN_EVENT_TOPICS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  eventTopic,
  FALLBACK_INTERVAL_MS,
  fallbackActive,
  heldByWriting,
  HOME_TOPICS,
  INDICATOR_TEXT,
  indicatorState,
  INITIAL_CONNECTION,
  isEditableField,
  isRelevant,
  MAX_ERRORS_BEFORE_FALLBACK,
  nextConnection,
  REFRESH_DEBOUNCE_MS,
  REFRESH_MIN_GAP_MS,
  refreshDelay,
  refreshOnReopen,
  SHELL_TOPICS,
  shouldHold,
  topicSet,
} from './live-updates';

// Regole pure degli aggiornamenti in tempo reale (puntata 63).

describe('argomenti', () => {
  it('struttura e Home usano solo argomenti ammessi, senza doppioni', () => {
    for (const topic of [...SHELL_TOPICS, ...HOME_TOPICS]) expect(DOMAIN_EVENT_TOPICS).toContain(topic);
    expect(new Set([...SHELL_TOPICS, ...HOME_TOPICS]).size).toBe(SHELL_TOPICS.length + HOME_TOPICS.length);
    // i numeri sulle icone: consensi, posta, compiti, azioni incerte, arresto
    expect(SHELL_TOPICS).toEqual(expect.arrayContaining(['approvals', 'mail', 'tasks', 'ledger', 'company']));
  });

  it('unione delle registrazioni, scartati gli sconosciuti', () => {
    const set = topicSet([['approvals', 'mail'], ['mail', 'reports'], ['inventato']]);
    expect([...set].sort()).toEqual(['approvals', 'mail', 'reports']);
  });

  it('argomento dell’evento: JSON con topic ammesso, altrimenti null', () => {
    expect(eventTopic(JSON.stringify({ id: 1, topic: 'reports', entityType: 'agent_report' }))).toBe('reports');
    expect(eventTopic(JSON.stringify({ topic: 'altro' }))).toBeNull();
    expect(eventTopic('non json')).toBeNull();
    expect(eventTopic('null')).toBeNull();
    expect(eventTopic(42)).toBeNull();
    expect(eventTopic(`{"topic":"reports","x":"${'a'.repeat(3000)}"}`)).toBeNull();
    expect(isRelevant('reports', new Set(['reports']))).toBe(true);
    expect(isRelevant('mail', new Set(['reports']))).toBe(false);
    expect(isRelevant(null, new Set(['reports']))).toBe(false);
  });
});

describe('raggruppamento', () => {
  it('primo aggiornamento dopo il raggruppamento; poi non prima dell’intervallo minimo', () => {
    expect(refreshDelay(10_000, null)).toBe(REFRESH_DEBOUNCE_MS);
    expect(refreshDelay(10_000, 9_900)).toBe(REFRESH_MIN_GAP_MS - 100);
    expect(refreshDelay(10_000, 1_000)).toBe(REFRESH_DEBOUNCE_MS);
    expect(REFRESH_DEBOUNCE_MS).toBeLessThan(REFRESH_MIN_GAP_MS);
  });
});

describe('chi scrive', () => {
  it('fuoco in un campo, modulo a metà o scheda nascosta ⇒ in attesa; le novità si dicono solo per la scrittura', () => {
    const idle = { focusInForm: false, dirtyForms: 0, hidden: false };
    expect(shouldHold(idle)).toBe(false);
    expect(shouldHold({ ...idle, focusInForm: true })).toBe(true);
    expect(shouldHold({ ...idle, dirtyForms: 1 })).toBe(true);
    expect(shouldHold({ ...idle, hidden: true })).toBe(true);
    expect(heldByWriting({ ...idle, hidden: true })).toBe(false);
    expect(heldByWriting({ ...idle, dirtyForms: 2 })).toBe(true);
  });

  it('campi che contano: testo, scelte, aree modificabili dentro un modulo; mai i pulsanti né fuori da un modulo', () => {
    expect(isEditableField({ tagName: 'INPUT', inForm: true })).toBe(true);
    expect(isEditableField({ tagName: 'INPUT', type: 'email', inForm: true })).toBe(true);
    expect(isEditableField({ tagName: 'TEXTAREA', inForm: true })).toBe(true);
    expect(isEditableField({ tagName: 'SELECT', inForm: true })).toBe(true);
    expect(isEditableField({ tagName: 'DIV', isContentEditable: true, inForm: true })).toBe(true);
    for (const type of ['submit', 'button', 'reset', 'hidden', 'image']) expect(isEditableField({ tagName: 'INPUT', type, inForm: true })).toBe(false);
    expect(isEditableField({ tagName: 'BUTTON', inForm: true })).toBe(false);
    expect(isEditableField({ tagName: 'INPUT', inForm: false })).toBe(false);
  });
});

describe('collegamento', () => {
  it('aperto ⇒ in tempo reale; errori con il browser che riprova ⇒ ancora in corso, poi interrotto', () => {
    let state = nextConnection(INITIAL_CONNECTION, { kind: 'open' });
    expect(state).toEqual({ status: 'live', errors: 0 });
    for (let i = 1; i < MAX_ERRORS_BEFORE_FALLBACK; i++) {
      state = nextConnection(state, { kind: 'error', closed: false });
      expect(state.status).toBe('connecting');
      expect(fallbackActive(state)).toBe(false);
    }
    state = nextConnection(state, { kind: 'error', closed: false });
    expect(state.status).toBe('broken');
    expect(fallbackActive(state)).toBe(true);
  });

  it('flusso chiuso dal server (401, 429, 503) ⇒ interrotto subito; riaperto ⇒ una rilettura', () => {
    const broken = nextConnection(INITIAL_CONNECTION, { kind: 'error', closed: true });
    expect(broken.status).toBe('broken');
    expect(nextConnection(broken, { kind: 'error', closed: false }).status).toBe('broken');
    const reopened = nextConnection(broken, { kind: 'open' });
    expect(reopened.status).toBe('live');
    expect(refreshOnReopen(broken, reopened)).toBe(true);
    expect(refreshOnReopen(INITIAL_CONNECTION, nextConnection(INITIAL_CONNECTION, { kind: 'open' }))).toBe(false);
    expect(FALLBACK_INTERVAL_MS).toBe(30_000);
  });
});

describe('indicatore', () => {
  it('interrotto vince sulle novità, le novità sul collegamento', () => {
    expect(indicatorState('broken', true)).toBe('broken');
    expect(indicatorState('live', true)).toBe('pending');
    expect(indicatorState('live', false)).toBe('live');
    expect(indicatorState('connecting', false)).toBe('connecting');
  });

  it('testi in parole, con la riserva detta', () => {
    expect(INDICATOR_TEXT.live.label).toBe('In tempo reale');
    expect(INDICATOR_TEXT.pending.label).toBe('Novità in attesa');
    expect(INDICATOR_TEXT.broken.label).toBe('Collegamento interrotto: aggiorno ogni 30 secondi');
    for (const text of Object.values(INDICATOR_TEXT)) expect(text.short.length).toBeLessThanOrEqual(12);
  });
});
