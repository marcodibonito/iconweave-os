'use server';

// Server Actions delle fatture: inoltrano all'API con il cookie del proprietario.
// L'importazione la esegue il worker: qui si chiede soltanto di accodarla. Sulla fattura l'unica modifica ammessa è
// il collegamento a un contratto o a un abbonamento.
import type { ImportEnqueueResponse, InvoiceDetailResponse } from '@iconweave/contracts';
import { apiSend } from '../../lib/api-data';
import { type FormState, success } from '../../lib/form-state';
import { invoiceLinkSpec } from '../../lib/invoice-forms';
import { refreshPages, segment, submitForm } from '../../lib/submit';

export async function startImport(): Promise<FormState> {
  const result = await apiSend<ImportEnqueueResponse>('/imports/fatture-in-cloud', 'POST', {}, { fields: [] });
  if (!result.ok) return result.state;
  refreshPages();
  return success(
    result.data.alreadyActive
      ? "Un'importazione era già in coda o in corso: non ne è stata aggiunta un'altra. Lo stato si aggiorna da sé."
      : "Importazione in coda: la esegue il worker. Lo stato si aggiorna da sé; se il worker non è avviato, resta in coda.",
  );
}

export async function linkInvoice(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<InvoiceDetailResponse>(invoiceLinkSpec, form, `/invoices/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  return success('Collegamento salvato.');
}
