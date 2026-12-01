import { MODEL_ROUTES, type ModelRoute } from './model-rules.js';

// Tempi di una chiamata a un modello e durata della presa in carico di un rapporto, per strada (puntata 65). Un modello
// locale (LM Studio, sul Mac del worker) risponde molto più lentamente delle API in rete: con lo stesso tetto di 120 s
// il rapporto andava in `TIMEOUT` o restava appeso. Regole pure, usate dal worker (timeout della richiesta e lease del
// rapporto) e dalla verifica preliminare dell'API (che li dice al proprietario).
//
// Regola: la porta d'ingresso può provare la principale e poi la riserva, ognuna fino al proprio timeout; il lease del
// rapporto copre sempre `MODEL_CALL_ATTEMPTS_MAX` chiamate al timeout più lungo più il margine per le scritture. Così un
// rapporto vivo non si chiude mai `LEASE_EXPIRED` mentre la chiamata è ancora nel suo tempo.

/** Tetto di una chiamata sulle strade in rete (API di Anthropic, Bedrock, OpenAI, OpenRouter, ChatGPT con l'abbonamento). */
export const NETWORK_MODEL_TIMEOUT_SECONDS = 120;
/** Tetto di una chiamata a un modello locale (LM Studio): più lento, nessuna rete di mezzo. */
export const LOCAL_MODEL_TIMEOUT_SECONDS = 600;
/** Chiamate al più per rapporto: la principale e la riserva. */
export const MODEL_CALL_ATTEMPTS_MAX = 2;
/** Margine del lease oltre le chiamate: lettura dei dati, scritture dell'esito. */
export const MODEL_LEASE_MARGIN_SECONDS = 120;

/** Timeout della chiamata per strada; una strada sconosciuta vale come una strada in rete. */
export const MODEL_ROUTE_TIMEOUT_SECONDS: Readonly<Record<ModelRoute, number>> = Object.freeze({
  anthropic_api: NETWORK_MODEL_TIMEOUT_SECONDS,
  anthropic_bedrock: NETWORK_MODEL_TIMEOUT_SECONDS,
  openai: NETWORK_MODEL_TIMEOUT_SECONDS,
  openrouter: NETWORK_MODEL_TIMEOUT_SECONDS,
  openai_chatgpt: NETWORK_MODEL_TIMEOUT_SECONDS,
  lmstudio: LOCAL_MODEL_TIMEOUT_SECONDS,
});

export interface ModelTiming {
  /** Tetto di ogni chiamata del rapporto. */
  timeoutSeconds: number;
  /** Durata della presa in carico del rapporto. */
  leaseSeconds: number;
}

/** Lease che copre `MODEL_CALL_ATTEMPTS_MAX` chiamate al timeout indicato più il margine. */
export const leaseForTimeout = (timeoutSeconds: number): number => timeoutSeconds * MODEL_CALL_ATTEMPTS_MAX + MODEL_LEASE_MARGIN_SECONDS;

const isModelRoute = (route: string): route is ModelRoute => (MODEL_ROUTES as readonly string[]).includes(route);

/** Timeout di una strada (sconosciuta ⇒ quello delle strade in rete). */
export const routeTimeoutSeconds = (route: string): number =>
  isModelRoute(route) ? MODEL_ROUTE_TIMEOUT_SECONDS[route] : NETWORK_MODEL_TIMEOUT_SECONDS;

/** Tempi di una strada sola. */
export const routeTiming = (route: string): ModelTiming => {
  const timeoutSeconds = routeTimeoutSeconds(route);
  return { timeoutSeconds, leaseSeconds: leaseForTimeout(timeoutSeconds) };
};

/**
 * Tempi di un rapporto dalle strade delle voci che la porta d'ingresso userà (principale ed eventuale riserva): il
 * timeout più lungo vale per ogni chiamata, il lease lo copre per tutte le chiamate possibili. Nessuna strada
 * (nessun modello assegnato) ⇒ i tempi delle strade in rete: il rapporto sarà negato senza chiamata.
 */
export function reportModelTiming(routes: readonly string[]): ModelTiming {
  const timeoutSeconds = routes.length === 0 ? NETWORK_MODEL_TIMEOUT_SECONDS : Math.max(...routes.map(routeTimeoutSeconds));
  return { timeoutSeconds, leaseSeconds: leaseForTimeout(timeoutSeconds) };
}
