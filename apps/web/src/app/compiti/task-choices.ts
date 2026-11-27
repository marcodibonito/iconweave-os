// Scelte del modulo di un compito, lette dall'API: agenti attivi dell'azienda (fra i cinque che ricevono compiti) e le
// cose a cui collegarlo (facoltative: iniziative, trattative, lead, clienti), in un solo elenco «tipo:id». Elenchi di
// scelta a `LOOKUP_LIMIT`, come gli altri moduli.
import {
  AGENT_TASK_AGENT_KEYS,
  type AgentResponse,
  type ClientResponse,
  type InitiativeResponse,
  type LeadResponse,
  type ListResponse,
  type OpportunityResponse,
} from '@iconweave/contracts';
import { AGENT_TASK_AGENT, LINK_KIND } from '../../lib/agent-task-labels';
import { apiGet } from '../../lib/api-data';
import { LOOKUP_LIMIT } from '../../lib/list-params';
import type { Choice } from '../../lib/lookups';

export interface AgentTaskChoices {
  agents: Choice[];
  links: Choice[];
  /** Un elenco non letto o incompleto: il modulo lo dice. */
  partial: boolean;
}

export async function agentTaskChoices(): Promise<AgentTaskChoices> {
  const [agents, initiatives, opportunities, leads, clients] = await Promise.all([
    apiGet<ListResponse<AgentResponse>>('/agents'),
    apiGet<ListResponse<InitiativeResponse>>(`/initiatives?limit=${LOOKUP_LIMIT}`),
    apiGet<ListResponse<OpportunityResponse>>(`/opportunities?limit=${LOOKUP_LIMIT}`),
    apiGet<ListResponse<LeadResponse>>(`/leads?limit=${LOOKUP_LIMIT}`),
    apiGet<ListResponse<ClientResponse>>(`/clients?limit=${LOOKUP_LIMIT}`),
  ]);
  const keys = AGENT_TASK_AGENT_KEYS as readonly string[];
  const links: Choice[] = [
    ...(initiatives.kind === 'ok' ? initiatives.data.items.map((item) => ({ value: `initiative:${item.id}`, label: `${LINK_KIND.initiative.label}: ${item.title}` })) : []),
    ...(opportunities.kind === 'ok' ? opportunities.data.items.map((item) => ({ value: `opportunity:${item.id}`, label: `${LINK_KIND.opportunity.label}: ${item.title}` })) : []),
    ...(leads.kind === 'ok'
      ? leads.data.items.map((item) => ({ value: `lead:${item.id}`, label: `${LINK_KIND.lead.label}: ${item.companyName ?? item.contactName ?? 'senza nome'}` }))
      : []),
    ...(clients.kind === 'ok' ? clients.data.items.map((item) => ({ value: `client:${item.id}`, label: `${LINK_KIND.client.label}: ${item.name}` })) : []),
  ];
  const reads = [initiatives, opportunities, leads, clients];
  return {
    agents:
      agents.kind === 'ok'
        ? agents.data.items
            .filter((agent) => agent.active && keys.includes(agent.key))
            .map((agent) => ({ value: agent.key, label: AGENT_TASK_AGENT[agent.key as keyof typeof AGENT_TASK_AGENT] }))
        : [],
    links,
    partial: agents.kind !== 'ok' || reads.some((read) => read.kind !== 'ok' || read.data.total > LOOKUP_LIMIT),
  };
}
