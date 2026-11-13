/** Messaggio unico per ogni guasto verso l'API: rete, timeout, risposta che non viene dall'API. */
export const UNREACHABLE_MESSAGE = "Servizio non raggiungibile: l'API non risponde.";

/** Codice dell'errore lato interfaccia, distinto dai codici dell'API (AUTH_*). */
export const UNREACHABLE_CODE = 'SERVICE_UNREACHABLE';
