import type { ModelEffort, ModelRoute, RouteConfig } from '@iconweave/core';
import type { ZodType } from 'zod';

// Interfaccia neutra verso i modelli (scheda D03: il software non dipende dal modello). Ogni strada (`ModelRoute`) ha
// un adattatore che la implementa; la porta d'ingresso (`ModelGateway`) sceglie il modello, controlla la classe dei
// dati e registra la chiamata. Solo testo: niente strumenti, immagini o file. Il testo è un dato, mai un'istruzione per
// il nostro codice (regola 11): nessun adattatore e nessuna porta lo interpreta.

/** Messaggio della conversazione: solo testo. Il primo e l'ultimo sono dell'utente (niente risposte precompilate). */
export interface LLMMessage {
  role: 'user' | 'assistant';
  text: string;
}

/** Richiesta di chi usa un modello (un compito di un agente): il modello e il ragionamento li sceglie l'assegnazione. */
export interface ModelRequest<T = unknown> {
  system: string;
  messages: readonly LLMMessage[];
  maxTokens: number;
  /** Risposta strutturata: lo schema Zod la descrive al modello e la valida all'arrivo. */
  outputSchema?: ZodType<T>;
  /** Tetto della singola chiamata, in millisecondi. */
  timeoutMs: number;
  signal?: AbortSignal;
}

/** Richiesta che la porta d'ingresso passa all'adattatore: quella del compito più modello, configurazione e ragionamento. */
export interface LLMProviderRequest<T = unknown> extends ModelRequest<T> {
  modelId: string;
  routeConfig: RouteConfig;
  effort: ModelEffort;
}

export interface LLMUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * Errori tradotti. Mai il testo dell'errore del fornitore (potrebbe contenere il prompt).
 * - `RATE_LIMITED`, `OVERLOADED`, `TIMEOUT`, `NETWORK`: transitori; la porta d'ingresso prova la riserva;
 * - `CONTEXT_TOO_LONG`: richiesta troppo grande o contesto del modello superato;
 * - `AUTH`: credenziali, permessi o fatturazione del conto;
 * - `INVALID_REQUEST`: richiesta rifiutata dal fornitore (o malformata, controllata prima di partire);
 * - `OUTPUT_INVALID`: la risposta non rispetta lo schema chiesto;
 * - `UNKNOWN`: tutto il resto, compresi gli errori interni del fornitore e l'annullamento chiesto da chi chiama.
 */
export const LLM_ERROR_CODES = [
  'RATE_LIMITED',
  'OVERLOADED',
  'TIMEOUT',
  'CONTEXT_TOO_LONG',
  'AUTH',
  'INVALID_REQUEST',
  'NETWORK',
  'OUTPUT_INVALID',
  'UNKNOWN',
] as const;
export type LLMErrorCode = (typeof LLM_ERROR_CODES)[number];

export type LLMResult<T = unknown> =
  | {
      status: 'completed';
      text: string;
      /** Risposta già validata con lo schema; null se lo schema non c'era. */
      parsed: T | null;
      usage: LLMUsage;
      /** Identificativo restituito dal fornitore. */
      modelId: string;
      stopReason: string;
    }
  | {
      status: 'refused';
      /** Categoria del rifiuto dichiarata dal fornitore, oppure null. */
      category: string | null;
      usage: LLMUsage | null;
    }
  | {
      status: 'failed';
      code: LLMErrorCode;
      /** Attesa suggerita dal fornitore, se l'ha indicata. */
      retryAfterMs?: number;
      /** Token comunque consumati (per esempio con una risposta fuori schema). */
      usage?: LLMUsage | null;
    };

/** Adattatore di una strada. `complete` non lancia mai: ogni errore torna come esito `failed`. */
export interface LLMProvider {
  readonly route: ModelRoute;
  /**
   * La configurazione della voce è servibile da questo fornitore? Per esempio l'endpoint europeo di OpenAI vuole la
   * chiave del progetto europeo: senza, la porta d'ingresso registra `PROVIDER_NOT_CONFIGURED` e non chiama. Assente ⇒
   * ogni configurazione valida della strada è servibile.
   */
  supportsRouteConfig?(routeConfig: RouteConfig): boolean;
  complete<T>(request: LLMProviderRequest<T>): Promise<LLMResult<T>>;
}

/** Controlli comuni prima di partire (gli stessi per ogni adattatore). Restituisce il problema, oppure null. */
export function requestProblem(request: ModelRequest<unknown>): string | null {
  if (!Number.isSafeInteger(request.maxTokens) || request.maxTokens < 1) return 'maxTokens non valido';
  if (!Number.isFinite(request.timeoutMs) || request.timeoutMs <= 0) return 'timeoutMs non valido';
  if (request.messages.length === 0) return 'nessun messaggio';
  if (request.messages[0]?.role !== 'user') return 'il primo messaggio deve essere dell’utente';
  // Niente risposte precompilate: l'ultimo messaggio è sempre dell'utente.
  if (request.messages.at(-1)?.role !== 'user') return 'l’ultimo messaggio deve essere dell’utente';
  for (const message of request.messages) {
    if (message.role !== 'user' && message.role !== 'assistant') return 'ruolo non ammesso';
    if (typeof message.text !== 'string' || message.text.length === 0) return 'messaggio vuoto';
  }
  return null;
}
