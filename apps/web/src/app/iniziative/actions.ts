'use server';

// Server Actions delle iniziative: inoltrano all'API con il cookie del proprietario, dopo il controllo con gli schemi
// dei contratti. Transizioni, requisiti e tetti li decide l'API; qui solo il rimando con l'esito (valori noti) quando la
// pagina va ricaricata: tetto della ricerca raggiunto, versione cambiata, contenuto non più modificabile.
import { type InitiativeDetailResponse, INITIATIVE_STATUSES } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { text } from '../../lib/crm-forms';
import { type FormState, formError, success } from '../../lib/form-state';
import { initiativeCreateSpec, initiativeFieldOf, initiativeTransitionSpec, initiativeUpdateSpec } from '../../lib/initiative-forms';
import { INITIATIVE_STATUS, initiativeHref } from '../../lib/initiative-labels';
import { refreshPages, submitForm } from '../../lib/submit';

export async function createInitiative(form: FormData): Promise<FormState> {
  const result = await submitForm<InitiativeDetailResponse>(initiativeCreateSpec, form, '/initiatives', 'POST', initiativeFieldOf);
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`${initiativeHref(result.data.id)}?esito=creata`);
}

export async function updateInitiative(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<InitiativeDetailResponse>(initiativeUpdateSpec, form, `/initiatives/${encodeURIComponent(id)}`, 'PATCH', initiativeFieldOf);
  if (!result.ok) {
    if (result.code === 'INITIATIVE_VERSION_CONFLICT') {
      refreshPages();
      redirect(`${initiativeHref(id)}/modifica?esito=versione-cambiata`);
    }
    if (result.code === 'INITIATIVE_NOT_EDITABLE') {
      refreshPages();
      redirect(`${initiativeHref(id)}?esito=non-modificabile`);
    }
    return result.state;
  }
  refreshPages();
  redirect(`${initiativeHref(id)}?esito=salvata`);
}

/** Cambio di stato: lo stato di arrivo arriva dal campo nascosto del comando, la versione da quella mostrata. */
export async function transitionInitiative(id: string, form: FormData): Promise<FormState> {
  const to = text(form, 'to');
  if (!(INITIATIVE_STATUSES as readonly string[]).includes(to)) return formError('Stato non valido.');
  const result = await submitForm<InitiativeDetailResponse>(initiativeTransitionSpec, form, `/initiatives/${encodeURIComponent(id)}/transitions`, 'POST');
  if (!result.ok) {
    if (result.code === 'INITIATIVE_RESEARCH_CAP_REACHED') {
      refreshPages();
      redirect(`${initiativeHref(id)}?esito=tetto-ricerca`);
    }
    if (result.code === 'INITIATIVE_VERSION_CONFLICT') {
      refreshPages();
      redirect(`${initiativeHref(id)}?esito=versione-cambiata`);
    }
    return result.state;
  }
  refreshPages();
  return success(`Iniziativa ora «${INITIATIVE_STATUS[result.data.status].label}».`);
}
