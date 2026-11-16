import type { JsonObject, JsonValue } from '@iconweave/core';

/** Ciò che il Gateway passa al fornitore: operazione tipizzata, payload validato e chiave di idempotenza. */
export interface ProviderRequest {
  organizationId: string;
  operationType: string;
  payload: JsonObject;
  /** Chiave assegnata dal Governor: il fornitore la propaga se il servizio remoto la supporta. Null per le letture. */
  idempotencyKey: string | null;
  /** Riga del ledger (solo per gli effetti). */
  ledgerId: string | null;
  /**
   * Solo nella verifica di un esito incerto: istante ISO della prenotazione nel ledger, prima del quale l'effetto non
   * può essere avvenuto (serve a limitare la ricerca presso il fornitore). Assente nelle esecuzioni.
   */
  reservedAt?: string | null;
}

export interface ProviderSuccess {
  /** Riferimento remoto dell'effetto, se il servizio lo restituisce. */
  remoteOperationId: string | null;
  result: JsonValue;
  /** Costo effettivo in centesimi di euro. */
  costCents: number;
}

/**
 * Errore del fornitore. `certain: true` solo se è certo che l'effetto remoto NON è avvenuto (per esempio una
 * richiesta rifiutata prima dell'invio): allora l'azione è FAILED. Qualsiasi altro errore lascia l'esito incerto.
 */
export class ProviderError extends Error {
  /** Attesa chiesta dal servizio prima di riprovare (per esempio `Retry-After`), in secondi; null se non indicata. */
  readonly retryAfterSeconds: number | null;

  constructor(
    readonly code: string,
    message: string,
    readonly certain: boolean,
    options: { retryAfterSeconds?: number | null } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
  }
}

/**
 * Verifica di un esito incerto presso il fornitore. Solo `found` e `absent` sono prove: `absent` va restituito
 * solo con un'evidenza affidabile di mancata esecuzione (una ricerca vuota non basta, sezione 14).
 */
export type VerificationResult =
  | { status: 'found'; remoteOperationId: string | null; result: JsonValue; evidence: JsonObject }
  | { status: 'absent'; evidence: JsonObject }
  | { status: 'inconclusive'; evidence: JsonObject };

/**
 * Fornitore di un servizio esterno. Dichiara le operazioni tipizzate che esegue (tutte nel registro, con il suo
 * nome come fornitore): nessun comando generico. Lo chiama solo il Tool Gateway.
 */
export interface ToolProvider {
  readonly name: string;
  readonly operations: readonly string[];
  execute(request: ProviderRequest): Promise<ProviderSuccess>;
  /** Facoltativo: se manca, un esito incerto resta bloccato finché non decide il proprietario. */
  verify?(request: ProviderRequest): Promise<VerificationResult>;
}
