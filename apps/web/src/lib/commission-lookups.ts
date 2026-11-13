// Nomi e scelte da mostrare accanto alle provvigioni, letti dall'API. Righe e accordi portano solo gli
// identificativi di fattura, contratto, abbonamento e cliente: il nome si legge con una richiesta per ogni
// identificativo distinto della pagina (al massimo una pagina di righe), come in lookups.ts.
import {
  type CommissionAgreementResponse,
  type ContractResponse,
  type InvoiceResponse,
  type ListResponse,
  MAX_LIMIT,
  type SubscriptionResponse,
  type SupplierResponse,
} from '@iconweave/contracts';
import { openContracts } from './accounting-lookups';
import { type ApiRead, apiGet } from './api-data';
import { formatDate } from './format';
import { type Choices, clientNames } from './lookups';

const unreachable: Choices = { options: [], truncated: false, unreachable: true };

/** Tutti gli agenti di vendita, anche disattivati (filtri e pagamenti di chi non lavora più con l'azienda). */
export const salesAgents = (): Promise<ApiRead<ListResponse<SupplierResponse>>> =>
  apiGet<ListResponse<SupplierResponse>>(`/suppliers?kind=sales_agent&limit=${MAX_LIMIT}`);

/** Agenti come scelte, i disattivati segnati. */
export function agentOptions(agents: readonly SupplierResponse[]): Array<{ value: string; label: string }> {
  return agents
    .map((agent) => ({ value: agent.id, label: agent.status === 'inactive' ? `${agent.name} (disattivato)` : agent.name }))
    .sort((a, b) => a.label.localeCompare(b.label, 'it'));
}

async function readMany<T>(ids: readonly (string | null)[], path: (id: string) => string): Promise<Map<string, T>> {
  const unique = [...new Set(ids.filter((id): id is string => id !== null))];
  const results = await Promise.all(unique.map(async (id) => [id, await apiGet<T>(path(encodeURIComponent(id)))] as const));
  const found = new Map<string, T>();
  for (const [id, result] of results) if (result.kind === 'ok') found.set(id, result.data);
  return found;
}

/** Numero e tipo delle fatture d'origine. */
export async function invoiceLabels(ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const invoices = await readMany<InvoiceResponse>(ids, (id) => `/invoices/${id}`);
  const labels = new Map<string, string>();
  for (const [id, invoice] of invoices) labels.set(id, `${invoice.documentType === 'credit_note' ? 'Nota di credito' : 'Fattura'} ${invoice.number}`);
  return labels;
}

/** Codice e titolo dei contratti. */
export async function contractLabels(ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const contracts = await readMany<ContractResponse>(ids, (id) => `/contracts/${id}`);
  const labels = new Map<string, string>();
  for (const [id, contract] of contracts) labels.set(id, `${contract.code} — ${contract.title}`);
  return labels;
}

/** Servizio degli abbonamenti. */
export async function subscriptionLabels(ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const subscriptions = await readMany<SubscriptionResponse>(ids, (id) => `/subscriptions/${id}`);
  const labels = new Map<string, string>();
  for (const [id, subscription] of subscriptions) labels.set(id, subscription.serviceName);
  return labels;
}

export interface AgreementObject {
  label: string;
  href: string;
}

/** Oggetto di ogni accordo (contratto, abbonamento o cliente) con la sua scheda, per identificativo dell'accordo. */
export async function agreementObjects(agreements: readonly CommissionAgreementResponse[]): Promise<Map<string, AgreementObject>> {
  const [contracts, subscriptions, clients] = await Promise.all([
    contractLabels(agreements.map((a) => a.contractId)),
    subscriptionLabels(agreements.map((a) => a.subscriptionId)),
    clientNames(agreements.flatMap((a) => (a.clientId ? [a.clientId] : []))),
  ]);
  const objects = new Map<string, AgreementObject>();
  for (const agreement of agreements) {
    if (agreement.contractId) {
      objects.set(agreement.id, {
        label: contracts.get(agreement.contractId) ?? 'Contratto',
        href: `/contratti/${encodeURIComponent(agreement.contractId)}`,
      });
    } else if (agreement.subscriptionId) {
      objects.set(agreement.id, {
        label: subscriptions.get(agreement.subscriptionId) ?? 'Abbonamento',
        href: `/abbonamenti/${encodeURIComponent(agreement.subscriptionId)}`,
      });
    } else if (agreement.clientId) {
      objects.set(agreement.id, { label: clients.get(agreement.clientId) ?? 'Cliente', href: `/clienti/${encodeURIComponent(agreement.clientId)}` });
    }
  }
  return objects;
}

/** Contratti non chiusi, con il cliente nel nome: l'oggetto di un accordo sull'ambito contratto. */
export async function agreementContractChoices(): Promise<Choices> {
  const contracts = await openContracts();
  if (!contracts) return unreachable;
  const names = await clientNames(contracts.items.map((contract) => contract.clientId));
  return {
    options: contracts.items.map((contract) => ({
      value: contract.id,
      label: `${names.get(contract.clientId) ? `${names.get(contract.clientId)} · ` : ''}${contract.code} — ${contract.title}`,
    })),
    truncated: contracts.truncated,
    unreachable: false,
  };
}

/** Abbonamenti venduti non disdetti: gli unici su cui l'API accetta un accordo. */
export async function soldSubscriptionChoices(): Promise<Choices> {
  const statuses = ['active', 'suspended'] as const;
  const results = await Promise.all(
    statuses.map((status) => apiGet<ListResponse<SubscriptionResponse>>(`/subscriptions?direction=sold&status=${status}&limit=${MAX_LIMIT}`)),
  );
  const items: SubscriptionResponse[] = [];
  let truncated = false;
  for (const result of results) {
    if (result.kind !== 'ok') return unreachable;
    items.push(...result.data.items);
    truncated ||= result.data.total > MAX_LIMIT;
  }
  const names = await clientNames(items.flatMap((s) => (s.clientId ? [s.clientId] : [])));
  const options = items
    .map((s) => ({ value: s.id, label: `${s.clientId && names.get(s.clientId) ? `${names.get(s.clientId)} · ` : ''}${s.serviceName}` }))
    .sort((a, b) => a.label.localeCompare(b.label, 'it'));
  return { options, truncated, unreachable: false };
}

/** Fatture ricevute dall'agente: il suo documento, facoltativo, sul pagamento registrato. */
export async function agentInvoiceChoices(agentId: string): Promise<Choices> {
  const result = await apiGet<ListResponse<InvoiceResponse>>(
    `/invoices?direction=received&documentType=invoice&supplierId=${encodeURIComponent(agentId)}&limit=${MAX_LIMIT}`,
  );
  if (result.kind !== 'ok') return unreachable;
  return {
    options: result.data.items.map((invoice) => ({ value: invoice.id, label: `Fattura ${invoice.number} del ${formatDate(invoice.issueDate)}` })),
    truncated: result.data.total > MAX_LIMIT,
    unreachable: false,
  };
}
