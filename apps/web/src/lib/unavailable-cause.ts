// Perché, in questa richiesta, una pagina mostra «Servizio non raggiungibile»: l'API non risponde, oppure risponde
// ma non raggiunge i dati (503 `DATABASE_UNAVAILABLE`). Annotato dalle letture (sessione, profilo, dati della pagina)
// e letto da `ServiceUnavailable`, senza passarlo a mano in ogni pagina. `cache` di React vale una richiesta sola.
import { cache } from 'react';

export type UnavailableCause = 'api' | 'database';

const requestFlags = cache((): { database: boolean } => ({ database: false }));

export function noteDatabaseUnavailable(): void {
  requestFlags().database = true;
}

export function unavailableCause(): UnavailableCause {
  return requestFlags().database ? 'database' : 'api';
}
