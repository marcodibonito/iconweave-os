// Richiesta mai partita (30/12/2026, Prompt 1 della puntata 112; baseline sezioni 13, 15 e 24, regole 3, 4, 5 e 10).
//
// Regola pura unica: dall'eccezione di `fetch` (catena delle `cause` e `AggregateError.errors`, come
// `databaseUnavailableCode` del pacchetto database) dice se la richiesta di sicuro NON ha lasciato il computer. Solo in
// quel caso un fornitore che scrive può dire «effetto non avvenuto» (`ProviderError('NOT_SENT', …, certain: true)`).
// Tutto il resto resta incerto: una richiesta partita senza risposta non si reinvia mai (regola 4). Non si deduce mai
// nulla dai tempi: il nostro timeout (abort del controller) resta incerto, salvo che la causa reale sia certa.

/**
 * Codici che dicono che la connessione non si è mai aperta, quindi nessun byte della richiesta è partito: nome del server
 * non risolto (`ENOTFOUND`, `EAI_AGAIN`), connessione rifiutata o irraggiungibile (`ECONNREFUSED`, `EHOSTUNREACH`,
 * `ENETUNREACH`, `EADDRNOTAVAIL`), connessione non stabilita in tempo (`UND_ERR_CONNECT_TIMEOUT` di undici).
 */
export const NOT_SENT_NETWORK_CODES = [
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EADDRNOTAVAIL',
  'UND_ERR_CONNECT_TIMEOUT',
] as const;

/**
 * Codici noti che lasciano l'esito incerto: la connessione c'era (o non si sa) e la richiesta può essere partita
 * (connessione chiusa, scrittura interrotta, attesa delle intestazioni o del corpo scaduta). Ogni codice non elencato in
 * nessuna lista vale come questi.
 */
export const UNCERTAIN_NETWORK_CODES = [
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'ECONNABORTED',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CLOSED',
  'UND_ERR_DESTROYED',
  'UND_ERR_INFO',
  'UND_ERR_RES_CONTENT_LENGTH_MISMATCH',
  'UND_ERR_REQ_CONTENT_LENGTH_MISMATCH',
] as const;

/**
 * Codici dell'interruzione (il nostro timeout o un abort): da soli non dicono nulla, quindi incerti; decide la causa che
 * portano, se c'è (un abort con una causa certa ⇒ certo). Il `DOMException` `AbortError` di `fetch` non ha un codice
 * testuale (il suo `code` è un numero): non si guarda il nome, vale come un errore senza codice, cioè incerto se non porta
 * una causa certa.
 */
export const ABORT_NETWORK_CODES = ['ABORT_ERR', 'UND_ERR_ABORTED'] as const;

/** Oltre questa profondità non si scende: la catena è considerata incerta. */
export const NETWORK_FAILURE_MAX_DEPTH = 8;

const NOT_SENT: ReadonlySet<string> = new Set(NOT_SENT_NETWORK_CODES);
const ABORT: ReadonlySet<string> = new Set(ABORT_NETWORK_CODES);

type Verdict = 'not_sent' | 'uncertain' | 'none';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function combine(verdicts: readonly Verdict[]): Verdict {
  if (verdicts.includes('uncertain')) return 'uncertain';
  return verdicts.includes('not_sent') ? 'not_sent' : 'none';
}

function verdictOf(value: unknown, depth: number, path: Set<unknown>): Verdict {
  if (!isObject(value)) return 'none';
  if (depth > NETWORK_FAILURE_MAX_DEPTH) return 'uncertain';
  // Un ciclo non aggiunge prove: ciò che c'era da dire l'ha già detto il ramo che lo contiene.
  if (path.has(value)) return 'none';
  path.add(value);
  try {
    const verdicts: Verdict[] = [];
    const code = value.code;
    if (typeof code === 'string' && !ABORT.has(code)) verdicts.push(NOT_SENT.has(code) ? 'not_sent' : 'uncertain');
    if ('cause' in value) verdicts.push(verdictOf(value.cause, depth + 1, path));
    if (Array.isArray(value.errors)) {
      // `AggregateError` (per esempio IPv6 e IPv4 tentati entrambi): certo solo se ogni tentativo lo è, e ce n'è almeno uno.
      const inner = value.errors.map((item) => verdictOf(item, depth + 1, path));
      verdicts.push(inner.length > 0 && inner.every((item) => item === 'not_sent') ? 'not_sent' : 'uncertain');
    }
    return combine(verdicts);
  } finally {
    path.delete(value);
  }
}

/**
 * True solo se l'errore (anche annidato in `cause` e in `AggregateError.errors`) dice con certezza che la richiesta non è
 * mai partita: almeno un codice di `NOT_SENT_NETWORK_CODES`, nessun codice incerto o sconosciuto in tutta la catena,
 * ogni elemento di un `AggregateError` certo. Ogni altro errore, il nostro timeout senza causa compreso, ⇒ false.
 */
export function requestNeverSent(error: unknown): boolean {
  return verdictOf(error, 0, new Set()) === 'not_sent';
}
