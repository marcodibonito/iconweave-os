// Nomi e scelte da mostrare accanto ai dati del CRM, letti dall'API.
// L'elenco delle trattative riporta solo l'identificativo del cliente e dell'agente: il nome si legge per ogni
// identificativo distinto della pagina, una richiesta ciascuno o, con molte righe, dall'elenco intero (read-by-ids.ts).
import { type ClientResponse, type ListResponse, type SupplierResponse } from '@iconweave/contracts';
import { apiGet } from './api-data';
import { LOOKUP_LIMIT } from './list-params';
import { readByIds } from './read-by-ids';

const namesOf = (records: Map<string, { name: string }>): Map<string, string> =>
  new Map([...records].map(([id, record]) => [id, record.name]));

/** Nomi dei clienti per identificativo; un cliente non leggibile resta senza nome. */
export async function clientNames(ids: readonly string[]): Promise<Map<string, string>> {
  return namesOf(await readByIds<ClientResponse>(apiGet, ids, '/clients', (id) => `/clients/${id}`));
}

export async function supplierNames(ids: readonly string[]): Promise<Map<string, string>> {
  return namesOf(await readByIds<SupplierResponse>(apiGet, ids, '/suppliers', (id) => `/suppliers/${id}`));
}

export interface Choice {
  value: string;
  label: string;
}

export interface Choices {
  options: Choice[];
  /** Oltre il massimo dell'API (100 per stato): l'elenco mostrato è incompleto. */
  truncated: boolean;
  unreachable: boolean;
}

/** Clienti utilizzabili in una trattativa (potenziali e attivi; i disattivati l'API li rifiuta). */
export async function usableClientChoices(): Promise<Choices> {
  const [active, prospect] = await Promise.all([
    apiGet<ListResponse<ClientResponse>>(`/clients?status=active&limit=${LOOKUP_LIMIT}`),
    apiGet<ListResponse<ClientResponse>>(`/clients?status=prospect&limit=${LOOKUP_LIMIT}`),
  ]);
  if (active.kind !== 'ok' || prospect.kind !== 'ok') return { options: [], truncated: false, unreachable: true };
  const options = [...active.data.items, ...prospect.data.items]
    .map((client) => ({ value: client.id, label: client.status === 'prospect' ? `${client.name} (potenziale)` : client.name }))
    .sort((a, b) => a.label.localeCompare(b.label, 'it'));
  return { options, truncated: active.data.total > LOOKUP_LIMIT || prospect.data.total > LOOKUP_LIMIT, unreachable: false };
}

/** Agenti di vendita attivi (gli unici che l'API accetta su una trattativa). */
export async function salesAgentChoices(): Promise<Choices> {
  const result = await apiGet<ListResponse<SupplierResponse>>(`/suppliers?kind=sales_agent&status=active&limit=${LOOKUP_LIMIT}`);
  if (result.kind !== 'ok') return { options: [], truncated: false, unreachable: true };
  return {
    options: result.data.items.map((agent) => ({ value: agent.id, label: agent.name })),
    truncated: result.data.total > LOOKUP_LIMIT,
    unreachable: false,
  };
}
