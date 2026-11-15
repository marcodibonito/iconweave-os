// Invio di un modulo dalla Server Action: controllo con lo schema dei contratti, poi la richiesta all'API.
import { revalidatePath } from 'next/cache';
import { type ApiWrite, apiSend } from './api-data';
import { type FormSpec, prepare } from './crm-forms';

/** Segmento di indirizzo sicuro per un identificativo ricevuto dal browser. */
export const segment = (id: string): string => encodeURIComponent(id);

export async function submitForm<T>(
  spec: FormSpec<unknown>,
  form: FormData,
  path: string,
  method: 'POST' | 'PATCH' | 'PUT',
  mapField?: (field: string) => string,
): Promise<ApiWrite<T>> {
  const prepared = prepare(spec, form);
  if (!prepared.ok) return { ok: false, state: prepared.state };
  return apiSend<T>(path, method, prepared.input, mapField ? { fields: spec.fields, mapField } : { fields: spec.fields });
}

/** Dopo una scrittura riuscita: le pagine mostrano i dati nuovi (anche quella aperta). */
export function refreshPages(): void {
  revalidatePath('/', 'layout');
}
