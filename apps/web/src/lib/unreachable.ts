import { DATABASE_UNAVAILABLE_CODE } from '@iconweave/contracts';

/** Messaggio unico per ogni guasto verso l'API: rete, timeout, risposta che non viene dall'API. */
export const UNREACHABLE_MESSAGE = "Servizio non raggiungibile: l'API non risponde.";

/** Codice dell'errore lato interfaccia, distinto dai codici dell'API (AUTH_*). */
export const UNREACHABLE_CODE = 'SERVICE_UNREACHABLE';

/**
 * L'API risponde ma non raggiunge i dati (503 `DATABASE_UNAVAILABLE`): stesso «Servizio non raggiungibile», senza
 * dettagli tecnici né codici a schermo. La sessione non si tocca: si riprova.
 */
export const DATABASE_UNAVAILABLE_MESSAGE = 'Servizio non raggiungibile: i dati non sono disponibili in questo momento.';
export const DATABASE_RETRY_HINT = 'La sessione resta aperta: riprova tra qualche istante.';
/** In testa a un modulo: ciò che è stato scritto resta nel modulo. */
export const DATABASE_UNAVAILABLE_FORM_MESSAGE = `${DATABASE_UNAVAILABLE_MESSAGE} Quello che hai scritto resta qui: riprova tra qualche istante.`;
/** Nella pagina di accesso. */
export const DATABASE_UNAVAILABLE_LOGIN_MESSAGE = `${DATABASE_UNAVAILABLE_MESSAGE} Riprova tra qualche istante.`;

export { DATABASE_UNAVAILABLE_CODE };

/** Risposta 503 dell'API con il codice del database non raggiungibile (il corpo letto senza fidarsi della forma). */
export function isDatabaseUnavailable(status: number, body: unknown): boolean {
  return (
    status === 503 &&
    typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    (body as { code?: unknown }).code === DATABASE_UNAVAILABLE_CODE
  );
}
