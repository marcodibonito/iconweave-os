import { describe, expect, it } from 'vitest';
import {
  ABORT_NETWORK_CODES,
  NETWORK_FAILURE_MAX_DEPTH,
  NOT_SENT_NETWORK_CODES,
  requestNeverSent,
  UNCERTAIN_NETWORK_CODES,
} from '../src/index.js';
import { aggregateOf, fetchFailed, systemError } from '../src/testing/index.js';

// Regola pura della richiesta mai partita (puntata 112): errori costruiti come quelli di Node e di undici, nessuna rete.

const abortError = (cause?: unknown): DOMException => {
  const error = new DOMException('This operation was aborted', 'AbortError');
  if (cause !== undefined) Object.defineProperty(error, 'cause', { value: cause });
  return error;
};

describe('requestNeverSent: elenchi dei codici', () => {
  it('ogni codice dichiarato sta in una sola lista, nessun doppione', () => {
    const all = [...NOT_SENT_NETWORK_CODES, ...UNCERTAIN_NETWORK_CODES, ...ABORT_NETWORK_CODES];
    expect(new Set(all).size).toBe(all.length);
  });

  it('elenco chiuso dei codici certi: quelli decisi, e solo quelli', () => {
    expect([...NOT_SENT_NETWORK_CODES].sort()).toEqual(
      ['EADDRNOTAVAIL', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT'].sort(),
    );
  });

  it('ogni codice certo, come causa di `fetch failed` ⇒ mai partita', () => {
    for (const code of NOT_SENT_NETWORK_CODES) {
      expect(requestNeverSent(fetchFailed(systemError(code))), code).toBe(true);
      // anche il codice direttamente sull'errore
      expect(requestNeverSent(systemError(code)), code).toBe(true);
    }
  });

  it('ogni codice incerto o d\'interruzione, da solo ⇒ incerto', () => {
    for (const code of [...UNCERTAIN_NETWORK_CODES, ...ABORT_NETWORK_CODES]) {
      expect(requestNeverSent(fetchFailed(systemError(code))), code).toBe(false);
    }
  });

  it('codice sconosciuto, senza codice o non un errore ⇒ incerto', () => {
    expect(requestNeverSent(fetchFailed(systemError('E_QUALCOSA_DI_NUOVO')))).toBe(false);
    expect(requestNeverSent(new TypeError('fetch failed'))).toBe(false);
    expect(requestNeverSent(fetchFailed(new Error('getaddrinfo ENOTFOUND api.telegram.org')))).toBe(false);
    expect(requestNeverSent(fetchFailed('ENOTFOUND'))).toBe(false);
    expect(requestNeverSent(null)).toBe(false);
    expect(requestNeverSent(undefined)).toBe(false);
    expect(requestNeverSent('ENOTFOUND')).toBe(false);
    expect(requestNeverSent({ code: 404 })).toBe(false);
  });
});

describe('requestNeverSent: catene e AggregateError', () => {
  it('forma vera di Node: TypeError(fetch failed) con causa getaddrinfo ENOTFOUND', () => {
    const error = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('getaddrinfo ENOTFOUND api.telegram.org'), { code: 'ENOTFOUND', syscall: 'getaddrinfo' }),
    });
    expect(requestNeverSent(error)).toBe(true);
  });

  it('catene annidate: certa solo se nessun anello è incerto', () => {
    expect(requestNeverSent(fetchFailed(fetchFailed(fetchFailed(systemError('ECONNREFUSED')))))).toBe(true);
    // un anello con un codice incerto rovina tutto, a qualunque altezza
    expect(requestNeverSent(fetchFailed(Object.assign(systemError('ECONNRESET'), { cause: systemError('ECONNREFUSED') })))).toBe(false);
    expect(requestNeverSent(Object.assign(systemError('ECONNREFUSED'), { cause: systemError('EPIPE') }))).toBe(false);
    // un anello senza codice è neutro
    expect(requestNeverSent(Object.assign(systemError('ENOTFOUND'), { cause: new Error('dettaglio') }))).toBe(true);
  });

  it('AggregateError IPv6 e IPv4 entrambi rifiutati ⇒ mai partita (con o senza codice proprio)', () => {
    expect(requestNeverSent(fetchFailed(aggregateOf(['ECONNREFUSED', 'ECONNREFUSED'])))).toBe(true);
    expect(requestNeverSent(fetchFailed(aggregateOf(['ECONNREFUSED', 'EHOSTUNREACH'], undefined)))).toBe(true);
  });

  it('AggregateError misto (rifiutata e chiusa a metà) ⇒ incerto', () => {
    expect(requestNeverSent(fetchFailed(aggregateOf(['ECONNREFUSED', 'ECONNRESET'])))).toBe(false);
    expect(requestNeverSent(fetchFailed(aggregateOf(['ECONNREFUSED', 'ECONNRESET'], undefined)))).toBe(false);
    // un elemento senza codice non è una prova
    const withPlain = new AggregateError([systemError('ECONNREFUSED'), new Error('altro')], '');
    expect(requestNeverSent(fetchFailed(withPlain))).toBe(false);
  });

  it('AggregateError vuoto ⇒ incerto, anche con un codice certo proprio', () => {
    expect(requestNeverSent(fetchFailed(Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' })))).toBe(false);
  });

  it('il nostro timeout: senza causa incerto; con una causa certa mai partita; con una causa incerta incerto', () => {
    expect(requestNeverSent(abortError())).toBe(false);
    expect(requestNeverSent(abortError(systemError('ENOTFOUND')))).toBe(true);
    expect(requestNeverSent(abortError(systemError('ECONNRESET')))).toBe(false);
    expect(requestNeverSent(Object.assign(new Error('aborted'), { code: 'ABORT_ERR' }))).toBe(false);
    expect(requestNeverSent(Object.assign(new Error('aborted'), { code: 'ABORT_ERR', cause: systemError('UND_ERR_CONNECT_TIMEOUT') }))).toBe(true);
  });

  it('cicli: nessun ciclo infinito, e un ciclo non aggiunge certezza', () => {
    const a = systemError('ENOTFOUND') as Error & { cause?: unknown };
    a.cause = a;
    expect(requestNeverSent(a)).toBe(true);
    const b = new TypeError('fetch failed') as TypeError & { cause?: unknown };
    const c = new Error('intermedio') as Error & { cause?: unknown };
    b.cause = c;
    c.cause = b;
    expect(requestNeverSent(b)).toBe(false);
    const aggregate = new AggregateError([], '') as AggregateError & { errors: unknown[] };
    aggregate.errors.push(aggregate);
    expect(requestNeverSent(aggregate)).toBe(false);
  });

  it('catena oltre la profondità massima ⇒ incerto', () => {
    let deep: unknown = systemError('ENOTFOUND');
    for (let i = 0; i < NETWORK_FAILURE_MAX_DEPTH; i++) deep = fetchFailed(deep);
    expect(requestNeverSent(deep)).toBe(true);
    expect(requestNeverSent(fetchFailed(deep))).toBe(false);
  });
});
