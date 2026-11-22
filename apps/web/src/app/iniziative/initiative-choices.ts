// Scelte del modulo di un'iniziativa, lette dall'API: agenti attivi dell'azienda (il responsabile), lead e trattative da
// collegare (facoltativi). Elenchi di scelta a `LOOKUP_LIMIT`, come gli altri moduli.
import type { AgentResponse, LeadResponse, ListResponse, OpportunityResponse } from '@iconweave/contracts';
import { apiGet } from '../../lib/api-data';
import { LOOKUP_LIMIT } from '../../lib/list-params';
import type { Choice } from '../../lib/lookups';

export interface InitiativeChoices {
  agents: Choice[];
  leads: Choice[];
  opportunities: Choice[];
  /** Un elenco non letto o incompleto: il modulo lo dice. */
  partial: boolean;
}

export async function initiativeChoices(): Promise<InitiativeChoices> {
  const [agents, leads, opportunities] = await Promise.all([
    apiGet<ListResponse<AgentResponse>>('/agents'),
    apiGet<ListResponse<LeadResponse>>(`/leads?limit=${LOOKUP_LIMIT}`),
    apiGet<ListResponse<OpportunityResponse>>(`/opportunities?limit=${LOOKUP_LIMIT}`),
  ]);
  return {
    agents:
      agents.kind === 'ok'
        ? agents.data.items.filter((agent) => agent.active).map((agent) => ({ value: agent.key, label: `${agent.name} (${agent.key})` }))
        : [],
    leads:
      leads.kind === 'ok'
        ? leads.data.items.map((lead) => ({ value: lead.id, label: lead.companyName ?? lead.contactName ?? 'Lead senza nome' }))
        : [],
    opportunities: opportunities.kind === 'ok' ? opportunities.data.items.map((item) => ({ value: item.id, label: item.title })) : [],
    partial:
      agents.kind !== 'ok' ||
      leads.kind !== 'ok' ||
      opportunities.kind !== 'ok' ||
      leads.data.total > LOOKUP_LIMIT ||
      opportunities.data.total > LOOKUP_LIMIT,
  };
}
