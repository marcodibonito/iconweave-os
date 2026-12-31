// Errori di rete costruiti come quelli di Node e di undici (`fetch` di Node), per le prove della richiesta mai partita
// (puntata 112). Nessuna rete: si lanciano da `fetch` finti. Mai in produzione.

/** Errore di sistema con il codice, come quelli di `net`/`dns` di Node (`getaddrinfo ENOTFOUND …`). */
export function systemError(code: string, message = `connect ${code}`): Error {
  return Object.assign(new Error(message), { code, syscall: code === 'ENOTFOUND' || code === 'EAI_AGAIN' ? 'getaddrinfo' : 'connect' });
}

/** L'eccezione di `fetch` di Node: `TypeError('fetch failed')` con la causa vera in `cause`. */
export function fetchFailed(cause: unknown): TypeError {
  return Object.assign(new TypeError('fetch failed'), { cause });
}

/** Tentativi IPv6 e IPv4 falliti insieme (`autoSelectFamily`): un `AggregateError` con un errore per indirizzo. */
export function aggregateOf(codes: readonly string[], code: string | undefined = codes[0]): AggregateError {
  const error = new AggregateError(codes.map((item) => systemError(item)), '');
  return code === undefined ? error : Object.assign(error, { code });
}

/** `fetch` che non apre mai la connessione: nome del server non trovato (la causa più comune a rete assente). */
export const neverSentError = (code = 'ENOTFOUND'): TypeError => fetchFailed(systemError(code, `getaddrinfo ${code} host.invalid`));
