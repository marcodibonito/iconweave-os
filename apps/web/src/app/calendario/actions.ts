'use server';

// Server Action del calendario: inoltra all'API con il cookie del proprietario. La sincronizzazione la esegue il
// worker, tramite il Governor e il Tool Gateway, con i permessi concessi all'agente: qui si chiede soltanto di accodarla.
import type { CalendarSyncEnqueueResponse } from '@iconweave/contracts';
import { apiSend } from '../../lib/api-data';
import { type FormState, success } from '../../lib/form-state';
import { refreshPages } from '../../lib/submit';

/** «Sincronizza ora»: una sola sincronizzazione alla volta; se ce n'è già una attiva, l'API restituisce quella. */
export async function startCalendarSync(): Promise<FormState> {
  const result = await apiSend<CalendarSyncEnqueueResponse>('/calendar/sync', 'POST', {}, { fields: [] });
  if (!result.ok) return result.state;
  refreshPages();
  return success(
    result.data.alreadyActive
      ? 'Una sincronizzazione era già in coda o in corso: non ne è stata aggiunta un’altra. Lo stato si aggiorna da sé.'
      : 'Sincronizzazione in coda: la esegue il worker. Lo stato si aggiorna da sé; se il worker non è avviato, resta in coda.',
  );
}
