// Scelte del modulo dell'accordo, lette dall'API: agenti di vendita attivi e oggetti per ambito (contratti non
// chiusi, abbonamenti venduti non disdetti, clienti utilizzabili). Un oggetto già scelto che non è più tra le scelte
// (per esempio un contratto cessato) resta nell'elenco, segnato.
import type { CommissionAgreementResponse, CommissionScope } from '@iconweave/contracts';
import { agreementContractChoices, agreementObjects, soldSubscriptionChoices } from '../../../lib/commission-lookups';
import { type Choices, salesAgentChoices, usableClientChoices } from '../../../lib/lookups';
import type { ChoiceList } from './agreement-form';

const hintOf = (choices: Choices, empty: string, normal: string): string =>
  choices.unreachable
    ? 'Elenco non disponibile: servizio non raggiungibile.'
    : choices.truncated
      ? 'Elenco limitato ai primi 100.'
      : choices.options.length === 0
        ? empty
        : normal;

export interface AgreementChoices {
  agents: ChoiceList;
  objects: Record<CommissionScope, ChoiceList>;
  /** Nessun agente di vendita attivo (l'elenco è stato letto). */
  noAgents: boolean;
}

export async function agreementChoices(agreement?: CommissionAgreementResponse): Promise<AgreementChoices> {
  const [agents, contracts, subscriptions, clients, current] = await Promise.all([
    salesAgentChoices(),
    agreementContractChoices(),
    soldSubscriptionChoices(),
    usableClientChoices(),
    agreement ? agreementObjects([agreement]) : Promise.resolve(new Map<string, { label: string; href: string }>()),
  ]);
  const keep = (choices: Choices, id: string | null | undefined): Choices => {
    if (!id || choices.options.some((option) => option.value === id)) return choices;
    const label = agreement ? (current.get(agreement.id)?.label ?? 'Oggetto attuale') : 'Oggetto attuale';
    return { ...choices, options: [{ value: id, label: `${label} (attuale)` }, ...choices.options] };
  };
  // agente dell'accordo non più attivo: resta scelto, segnato
  const agentOptions =
    agreement && !agents.options.some((option) => option.value === agreement.supplierId)
      ? [{ value: agreement.supplierId, label: `${agreement.supplierName} (attuale)` }, ...agents.options]
      : agents.options;
  return {
    agents: {
      options: agentOptions,
      hint: hintOf(agents, 'Nessun agente di vendita attivo: inseriscilo prima tra i fornitori.', 'Solo i fornitori di tipo agente di vendita, attivi.'),
    },
    objects: {
      contract: {
        options: keep(contracts, agreement?.contractId).options,
        hint: hintOf(contracts, 'Nessun contratto in bozza, attivo o sospeso.', 'Contratti in bozza, attivi o sospesi.'),
      },
      subscription: {
        options: keep(subscriptions, agreement?.subscriptionId).options,
        hint: hintOf(subscriptions, 'Nessun abbonamento venduto attivo o sospeso.', 'Abbonamenti venduti, attivi o sospesi.'),
      },
      client_invoices: {
        options: keep(clients, agreement?.clientId).options,
        hint: hintOf(clients, 'Nessun cliente attivo o potenziale.', 'Clienti attivi e potenziali.'),
      },
    },
    noAgents: !agents.unreachable && agents.options.length === 0,
  };
}
