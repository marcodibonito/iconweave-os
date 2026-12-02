'use server';

// Server Actions della conservazione dei dati: inoltrano all'API con il cookie del proprietario, dopo il controllo con gli
// schemi dei contratti. «Pulisci adesso» accoda soltanto: la pulizia la esegue il worker. Un rifiuto che dipende dallo
// stato di adesso (già in corso, impostazioni mancanti, versione cambiata) ricarica la pagina e lo dice in parole, senza
// ritentare.
import type { RetentionRunResponse, RetentionSettingsResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import type { FormState } from '../../../lib/form-state';
import { retentionRunSpec, retentionSettingsSpec } from '../../../lib/retention-forms';
import { RETENTION_HREF, retentionConflictOutcome } from '../../../lib/retention-labels';
import { refreshPages, submitForm } from '../../../lib/submit';

export async function requestRetentionRun(form: FormData): Promise<FormState> {
  const result = await submitForm<RetentionRunResponse>(retentionRunSpec, form, '/retention/runs', 'POST');
  if (!result.ok) {
    const outcome = retentionConflictOutcome(result.code);
    if (outcome === null) return result.state;
    refreshPages();
    redirect(`${RETENTION_HREF}?esito=${outcome}`);
  }
  refreshPages();
  redirect(`${RETENTION_HREF}?esito=pulizia-accodata`);
}

export async function saveRetentionSettings(form: FormData): Promise<FormState> {
  const result = await submitForm<RetentionSettingsResponse>(retentionSettingsSpec, form, '/retention/settings', 'PUT');
  if (!result.ok) {
    const outcome = retentionConflictOutcome(result.code);
    if (outcome === null) return result.state;
    refreshPages();
    redirect(`${RETENTION_HREF}?esito=${outcome}`);
  }
  refreshPages();
  redirect(`${RETENTION_HREF}?esito=impostazioni-salvate`);
}
