// Scelte e nomi da mostrare nei moduli e negli elenchi di contratti, abbonamenti e scadenze, letti dall'API.
import {
  type ClientResponse,
  type ContractResponse,
  type ContractStatus,
  type DeadlineSummaryResponse,
  EDITABLE_CONTRACT_STATUSES,
  type ListResponse,
  type OpportunityDetailResponse,
  type OpportunityResponse,
  type SupplierResponse,
} from '@iconweave/contracts';
import { type ApiRead, apiGet } from './api-data';
import { soldContractValue } from './accounting-forms';
import { formatAmount } from './format';
import { isoDate, zonedParts } from './calendar';
import { type Choices, clientNames } from './lookups';
import { PROPOSAL_STATUS } from './crm-labels';
import { LOOKUP_LIMIT } from './list-params';

const unreachable: Choices = { options: [], truncated: false, unreachable: true };

/** Clienti attivi: gli unici a cui si intesta un contratto nuovo. */
export async function activeClientChoices(): Promise<Choices> {
  const result = await apiGet<ListResponse<ClientResponse>>(`/clients?status=active&limit=${LOOKUP_LIMIT}`);
  if (result.kind !== 'ok') return unreachable;
  return {
    options: result.data.items.map((client) => ({ value: client.id, label: client.name })),
    truncated: result.data.total > LOOKUP_LIMIT,
    unreachable: false,
  };
}

/** Fornitori attivi (non gli agenti di vendita) per gli abbonamenti acquistati. */
export async function supplierChoices(): Promise<Choices> {
  const result = await apiGet<ListResponse<SupplierResponse>>(`/suppliers?kind=supplier&status=active&limit=${LOOKUP_LIMIT}`);
  if (result.kind !== 'ok') return unreachable;
  return {
    options: result.data.items.map((supplier) => ({ value: supplier.id, label: supplier.name })),
    truncated: result.data.total > LOOKUP_LIMIT,
    unreachable: false,
  };
}

/** Contratti non chiusi (bozza, attivi, sospesi), facoltativamente di un cliente: l'API filtra uno stato alla volta. */
export async function openContracts(clientId?: string): Promise<{ items: ContractResponse[]; truncated: boolean } | null> {
  const client = clientId ? `&clientId=${encodeURIComponent(clientId)}` : '';
  const results = await Promise.all(
    EDITABLE_CONTRACT_STATUSES.map((status: ContractStatus) =>
      apiGet<ListResponse<ContractResponse>>(`/contracts?status=${status}&limit=${LOOKUP_LIMIT}${client}`),
    ),
  );
  const items: ContractResponse[] = [];
  let truncated = false;
  for (const result of results) {
    if (result.kind !== 'ok') return null;
    items.push(...result.data.items);
    truncated ||= result.data.total > LOOKUP_LIMIT;
  }
  items.sort((a, b) => a.code.localeCompare(b.code, 'it'));
  return { items, truncated };
}

/** Contratti per un abbonamento venduto: il valore porta cliente e contratto insieme. */
export async function soldContractChoices(clientId?: string): Promise<Choices> {
  const contracts = await openContracts(clientId);
  if (!contracts) return unreachable;
  const names = clientId ? new Map<string, string>() : await clientNamesOf(contracts.items);
  return {
    options: contracts.items.map((contract) => ({
      value: soldContractValue(contract.clientId, contract.id),
      label: `${names.get(contract.clientId) ? `${names.get(contract.clientId)} · ` : ''}${contract.code} — ${contract.title}`,
    })),
    truncated: contracts.truncated,
    unreachable: false,
  };
}

/** Contratti a cui collegare un abbonamento acquistato (facoltativo). */
export async function contractChoices(): Promise<Choices> {
  const contracts = await openContracts();
  if (!contracts) return unreachable;
  return {
    options: contracts.items.map((contract) => ({ value: contract.id, label: `${contract.code} — ${contract.title}` })),
    truncated: contracts.truncated,
    unreachable: false,
  };
}

const clientNamesOf = (contracts: readonly ContractResponse[]): Promise<Map<string, string>> =>
  clientNames(contracts.map((contract) => contract.clientId));

/** Offerte del cliente da collegare a un contratto: tutte le versioni delle sue trattative (al massimo 20). */
export async function proposalChoices(clientId: string): Promise<Choices> {
  const list = await apiGet<ListResponse<OpportunityResponse>>(`/opportunities?clientId=${encodeURIComponent(clientId)}&limit=20`);
  if (list.kind !== 'ok') return unreachable;
  const details = await Promise.all(
    list.data.items.map((o) => apiGet<OpportunityDetailResponse>(`/opportunities/${encodeURIComponent(o.id)}`)),
  );
  const options = details.flatMap((detail) =>
    detail.kind === 'ok'
      ? detail.data.proposals.map((proposal) => ({
          value: proposal.id,
          label: `${detail.data.title} · v${proposal.version} · ${formatAmount(proposal.amount, proposal.currency)} (${PROPOSAL_STATUS[proposal.status].label.toLowerCase()})`,
        }))
      : [],
  );
  return { options, truncated: list.data.total > list.data.items.length, unreachable: false };
}

/** Riepilogo dello scadenzario (conteggi e data di oggi secondo l'API), facoltativamente per un tipo. */
export const deadlineSummary = (kind?: string): Promise<ApiRead<DeadlineSummaryResponse>> =>
  apiGet<DeadlineSummaryResponse>(`/deadlines/summary${kind ? `?kind=${encodeURIComponent(kind)}` : ''}`);

/**
 * Data di oggi per i giorni mancanti: quella dell'API (la stessa con cui calcola gli stati); se l'API non la dà,
 * quella dell'interfaccia nello stesso fuso.
 */
export async function apiToday(): Promise<string> {
  const summary = await deadlineSummary();
  return summary.kind === 'ok' ? summary.data.today : isoDate(zonedParts(new Date()));
}
