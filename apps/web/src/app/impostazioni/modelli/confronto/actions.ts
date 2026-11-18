'use server';

// Server Actions del confronto tra modelli (D03): partenza, voto, scoperta dei nomi e annullamento. Inoltrano all'API
// con il cookie del proprietario dopo il controllo con gli schemi di @iconweave/contracts. Nessuna di queste azioni
// chiama un modello: le chiamate le fa il worker, una alla volta, dopo la partenza.
import { isBenchmarkCaseKey, type ModelComparisonResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../../../lib/api-data';
import { prepare } from '../../../../lib/crm-forms';
import { type FormState, formError } from '../../../../lib/form-state';
import { COMPARISONS_HREF } from '../../../../lib/model-comparison-labels';
import { COMPARISON_CREATE_FIELDS, comparisonCreateSpec, isUuid, revealSpec, voteSpec } from '../../../../lib/model-comparison-forms';
import { refreshPages, segment } from '../../../../lib/submit';

const NOT_FOUND = formError('Confronto non riconosciuto.');

/** Partenza: 202 ⇒ la scheda nuova; costo cambiato, tetto sotto il massimo o blocchi ⇒ il motivo nel modulo. */
export async function startComparison(form: FormData): Promise<FormState> {
  const prepared = prepare(comparisonCreateSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<ModelComparisonResponse>('/models/comparisons', 'POST', prepared.input, { fields: COMPARISON_CREATE_FIELDS });
  if (!result.ok) {
    if (result.code === 'MODEL_COMPARISON_COST_CHANGED' || result.code === 'MODEL_COMPARISON_BLOCKED') {
      return formError(
        result.code === 'MODEL_COMPARISON_COST_CHANGED'
          ? 'Il costo massimo è cambiato dall’anteprima (prezzi, cambio o tetto di spesa modificati altrove): ricarica la pagina, ricontrolla e riparti.'
          : 'Qualcosa blocca il confronto (voce, strada o tetto di spesa cambiati altrove): ricarica la pagina per vedere che cosa.',
      );
    }
    return result.state;
  }
  refreshPages();
  redirect(`${COMPARISONS_HREF}/${segment(result.data.id)}?esito=avviato`);
}

/** Voto di una risposta. Caso e riga arrivano legati dalla pagina (bind) e si ricontrollano qui. */
export async function voteComparisonItem(comparisonId: string, itemId: string, caseKey: string, form: FormData): Promise<FormState> {
  if (!isUuid(comparisonId) || !isUuid(itemId) || !isBenchmarkCaseKey(caseKey)) return NOT_FOUND;
  const spec = voteSpec(caseKey);
  const prepared = prepare(spec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<ModelComparisonResponse>(
    `/models/comparisons/${segment(comparisonId)}/items/${segment(itemId)}/vote`,
    'PUT',
    prepared.input,
    { fields: spec.fields },
  );
  const back = `${COMPARISONS_HREF}/${segment(comparisonId)}`;
  if (!result.ok) {
    if (result.code !== 'MODEL_COMPARISON_VOTE_VERSION_CONFLICT') return result.state;
    refreshPages();
    redirect(`${back}?esito=voto-in-conflitto#riga-${itemId}`);
  }
  refreshPages();
  redirect(`${back}?esito=voto-salvato#riga-${itemId}`);
}

/** Scoperta dei nomi (anticipata solo con la conferma, che arriva dal modulo come `confirmEarly`). */
export async function revealComparison(comparisonId: string, form: FormData): Promise<FormState> {
  if (!isUuid(comparisonId)) return NOT_FOUND;
  const prepared = prepare(revealSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<ModelComparisonResponse>(`/models/comparisons/${segment(comparisonId)}/reveal`, 'POST', prepared.input, {
    fields: revealSpec.fields,
  });
  const back = `${COMPARISONS_HREF}/${segment(comparisonId)}`;
  if (!result.ok) {
    if (result.code === 'MODEL_COMPARISON_ALREADY_REVEALED') {
      refreshPages();
      redirect(`${back}?esito=gia-scoperti`);
    }
    // Senza conferma, ma la scoperta sarebbe anticipata (voti arrivati o tolti nel frattempo): la scheda lo ridice.
    if (result.code === 'MODEL_COMPARISON_REVEAL_NOT_CONFIRMED') {
      refreshPages();
      return formError('Nel frattempo la scoperta è diventata anticipata (mancano voti o il confronto non è finito): ricarica la pagina e conferma di nuovo.');
    }
    return result.state;
  }
  refreshPages();
  redirect(`${back}?esito=nomi-scoperti`);
}

/** Annulla le chiamate non ancora partite. */
export async function cancelComparison(comparisonId: string): Promise<FormState> {
  if (!isUuid(comparisonId)) return NOT_FOUND;
  const result = await apiSend<ModelComparisonResponse>(`/models/comparisons/${segment(comparisonId)}/cancel`, 'POST', {}, { fields: [] });
  const back = `${COMPARISONS_HREF}/${segment(comparisonId)}`;
  if (!result.ok) {
    if (result.code !== 'MODEL_COMPARISON_NOT_CANCELLABLE') return result.state;
    refreshPages();
    redirect(`${back}?esito=non-annullabile`);
  }
  refreshPages();
  redirect(`${back}?esito=annullato`);
}
