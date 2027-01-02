import type { WorkerStatusResponse } from '@iconweave/contracts';
import { cache } from 'react';
import { apiGet } from './api-data';

/**
 * Stato del worker (puntata 113), letto una volta per richiesta (`cache` di React): la fascia della struttura, la riga di
 * «Da guardare», il riepilogo di Impostazioni e le note accanto ai pulsanti usano la stessa lettura. Se non si legge vale
 * null: niente fascia né note (le pagine restano in piedi; con l'API o il database spenti lo dice già «Servizio non
 * raggiungibile»), e il riepilogo di Impostazioni dice «Non disponibile».
 */
export const getWorkerStatus = cache(async (): Promise<WorkerStatusResponse | null> => {
  const result = await apiGet<WorkerStatusResponse>('/worker/status');
  return result.kind === 'ok' ? result.data : null;
});
