'use server';

// Server Actions della catena commerciale (puntata 82): avvio e annullamento. Inoltrano all'API con il cookie del
// proprietario dopo il controllo con gli schemi di @iconweave/contracts. La trattativa la lega la pagina (`bind`) e si
// ricontrolla qui; l'API la cerca nell'azienda della sessione. Nessuna di queste azioni chiama un modello né invia nulla
// al cliente: i passi li accoda e li esegue il worker, uno alla volta.
import type { CommercialChainResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../../lib/api-data';
import { CHAIN_START_FIELDS, chainCancelSpec, chainStartSpec } from '../../../lib/commercial-chain-forms';
import { CHAIN_ANCHOR } from '../../../lib/commercial-chain-labels';
import { prepare } from '../../../lib/crm-forms';
import { type FormState, formError } from '../../../lib/form-state';
import { refreshPages, segment } from '../../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const back = (opportunityId: string, outcome: string): string => `/crm/trattative/${segment(opportunityId)}?esito=${outcome}#${CHAIN_ANCHOR}`;

/**
 * Avvio: 202 ⇒ la scheda della trattativa con l'esito. Costo cambiato dall'anteprima ⇒ pagina ricaricata con la
 * spiegazione, senza ritentare (il proprietario rilegge e conferma di nuovo); catena già in corso ⇒ la si mostra.
 */
export async function startCommercialChain(opportunityId: string, form: FormData): Promise<FormState> {
  if (!UUID.test(opportunityId)) return formError('Trattativa non valida.');
  form.set('opportunityId', opportunityId);
  const prepared = prepare(chainStartSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<CommercialChainResponse>('/commercial-chains', 'POST', prepared.input, { fields: CHAIN_START_FIELDS });
  if (!result.ok) {
    if (result.code === 'COMMERCIAL_CHAIN_COST_CHANGED') {
      refreshPages();
      redirect(back(opportunityId, 'catena-costo-cambiato'));
    }
    if (result.code === 'COMMERCIAL_CHAIN_RUNNING') {
      refreshPages();
      redirect(back(opportunityId, 'catena-in-corso'));
    }
    if (result.code === 'COMMERCIAL_CHAIN_BLOCKED') {
      refreshPages();
      return formError('Qualcosa blocca la catena (modello, tetto di spesa, costo interno o listino cambiati altrove): ricarica la pagina per vedere che cosa.');
    }
    return result.state;
  }
  refreshPages();
  redirect(back(opportunityId, 'catena-avviata'));
}

/** Annullamento con il motivo: un passo già partito arriva in fondo, gli altri non partono. */
export async function cancelCommercialChain(opportunityId: string, chainId: string, form: FormData): Promise<FormState> {
  if (!UUID.test(opportunityId) || !UUID.test(chainId)) return formError('Catena non riconosciuta.');
  const prepared = prepare(chainCancelSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<CommercialChainResponse>(`/commercial-chains/${segment(chainId)}/cancel`, 'POST', prepared.input, {
    fields: chainCancelSpec.fields,
  });
  if (!result.ok) {
    if (result.code === 'COMMERCIAL_CHAIN_NOT_RUNNING') {
      refreshPages();
      redirect(back(opportunityId, 'catena-gia-finita'));
    }
    return result.state;
  }
  refreshPages();
  redirect(back(opportunityId, 'catena-annullata'));
}
