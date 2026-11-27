// Tetto giornaliero dei compiti proposti dal CEO (`limits.dailyTaskProposalCap` della policy, Prompt 2 della puntata 62)
// in parole: valore proposto (3) finché la policy non lo fissa, applicato comunque dal codice e dal database. Logica pura.
import type { PolicyLimitsResponse } from '@iconweave/contracts';

/** Che cosa conta il tetto e che cosa succede oltre. */
export const TASK_PROPOSAL_CAP_NOTE =
  'Contano i compiti nati da una proposta del CEO nel giorno, fuso Europe/Rome, anche se poi li rifiuti; quelli che scrivi tu non contano. Oltre il tetto la proposta è scartata col motivo: non va in coda.';

/** Tetto dalla policy, in parole. */
export function taskProposalCapText(limits: Pick<PolicyLimitsResponse, 'dailyTaskProposalCap' | 'dailyTaskProposalCapIsProposed'>): string {
  const cap = limits.dailyTaskProposalCap;
  const value = `${cap} ${cap === 1 ? 'compito proposto' : 'compiti proposti'} dal CEO al giorno`;
  return limits.dailyTaskProposalCapIsProposed ? `${value} (proposto, non approvato: la policy non lo fissa)` : `${value} (fissato nella policy)`;
}
