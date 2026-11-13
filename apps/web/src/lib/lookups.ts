// Nomi e scelte da mostrare accanto ai dati del CRM, letti dall'API.
// L'elenco delle trattative riporta solo l'identificativo del cliente e dell'agente: il nome si legge con una
// richiesta per ogni identificativo distinto della pagina (al massimo una pagina di righe).
import { MAX_LIMIT, type ClientResponse, type ListResponse, type SupplierResponse } from '@iconweave/contracts';
import { apiGet } from './api-data';

/** Nomi dei clienti per identificativo; un cliente non leggibile resta senza nome. */
export async function clientNames(ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  const results = await Promise.all(
    unique.map(async (id) => [id, await apiGet<ClientResponse>(`/clients/${encodeURIComponent(id)}`)] as const),
  );
  const names = new Map<string, string>();
  for (const [id, result] of results) if (result.kind === 'ok') names.set(id, result.data.name);
  return names;
}

export async function supplierNames(ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  const results = await Promise.all(
    unique.map(async (id) => [id, await apiGet<SupplierResponse>(`/suppliers/${encodeURIComponent(id)}`)] as const),
  );
  const names = new Map<string, string>();
  for (const [id, result] of results) if (result.kind === 'ok') names.set(id, result.data.name);
  return names;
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
    apiGet<ListResponse<ClientResponse>>(`/clients?status=active&limit=${MAX_LIMIT}`),
    apiGet<ListResponse<ClientResponse>>(`/clients?status=prospect&limit=${MAX_LIMIT}`),
  ]);
  if (active.kind !== 'ok' || prospect.kind !== 'ok') return { options: [], truncated: false, unreachable: true };
  const options = [...active.data.items, ...prospect.data.items]
    .map((client) => ({ value: client.id, label: client.status === 'prospect' ? `${client.name} (potenziale)` : client.name }))
    .sort((a, b) => a.label.localeCompare(b.label, 'it'));
  return { options, truncated: active.data.total > MAX_LIMIT || prospect.data.total > MAX_LIMIT, unreachable: false };
}

/** Agenti di vendita attivi (gli unici che l'API accetta su una trattativa). */
export async function salesAgentChoices(): Promise<Choices> {
  const result = await apiGet<ListResponse<SupplierResponse>>(`/suppliers?kind=sales_agent&status=active&limit=${MAX_LIMIT}`);
  if (result.kind !== 'ok') return { options: [], truncated: false, unreachable: true };
  return {
    options: result.data.items.map((agent) => ({ value: agent.id, label: agent.name })),
    truncated: result.data.total > MAX_LIMIT,
    unreachable: false,
  };
}
