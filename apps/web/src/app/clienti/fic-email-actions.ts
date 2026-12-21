'use server';

// Scelta di un indirizzo tra quelli trovati in Fatture in Cloud (puntata 103), per clienti e fornitori, dalla scheda o dai
// solleciti. L'indirizzo viaggia solo nel corpo della richiesta, mai nell'indirizzo della pagina. Un rifiuto (409, 422)
// ricarica la pagina di partenza e lo dice in parole.
import type { ClientResponse, SupplierResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { ficEmailChoiceSpec } from '../../lib/crm-forms';
import { FIC_EMAIL_REFUSALS, type FicEmailOrigin, type FicEmailSubject } from '../../lib/fic-email-labels';
import type { FormState } from '../../lib/form-state';
import { refreshPages, segment, submitForm } from '../../lib/submit';

export async function chooseFicEmail(subject: FicEmailSubject, id: string, origin: FicEmailOrigin, form: FormData): Promise<FormState> {
  const path = subject === 'fornitori' ? 'suppliers' : 'clients';
  const back = origin === 'solleciti' ? '/posta/solleciti' : `/${subject === 'fornitori' ? 'fornitori' : 'clienti'}/${segment(id)}`;
  const result = await submitForm<ClientResponse | SupplierResponse>(ficEmailChoiceSpec, form, `/${path}/${segment(id)}/fic-email`, 'POST');
  if (!result.ok) {
    const refusal = result.code !== undefined && Object.hasOwn(FIC_EMAIL_REFUSALS, result.code) ? FIC_EMAIL_REFUSALS[result.code] : undefined;
    if (!refusal) return result.state;
    refreshPages();
    redirect(`${back}?esito=${refusal}`);
  }
  refreshPages();
  redirect(`${back}?esito=indirizzo-scelto`);
}
