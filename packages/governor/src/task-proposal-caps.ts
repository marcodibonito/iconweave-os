import type { PolicyDocument } from './policy.js';

// Tetto delle proposte di compito del CEO (puntata 62, Prompt 2; regola 6 di CLAUDE.md, D11): il CEO propone compiti, il
// proprietario li accetta o li rifiuta. Il numero è un parametro proposto, non approvato, e vale comunque come tetto. Oltre
// il tetto la proposta si scarta col motivo, mai messa in coda. Codice puro: il giorno (fuso Europe/Rome) e il conteggio dei
// compiti con origine `ceo` creati oggi li calcola chi chiama, sotto il lock consultivo `iconweave:task-proposal-cap:<azienda>`;
// lo stesso tetto lo fa rispettare il database (migrazione 0060).

/** Compiti proposti dal CEO al giorno: proposto, non approvato; vale finché la policy non indica un tetto suo. */
export const PROPOSED_DAILY_TASK_PROPOSAL_CAP = 3;
export const DAILY_TASK_PROPOSAL_CAP_MIN = 1;
export const DAILY_TASK_PROPOSAL_CAP_MAX = 20;

export const isValidDailyTaskProposalCap = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= DAILY_TASK_PROPOSAL_CAP_MIN &&
  value <= DAILY_TASK_PROPOSAL_CAP_MAX;

/** Tetto in uso: quello della policy, se valido, altrimenti il valore proposto (`proposed: true`). */
export function dailyTaskProposalCapOf(document: PolicyDocument | null | undefined): { cap: number; proposed: boolean } {
  const value = (document as { limits?: Record<string, unknown> } | null | undefined)?.limits?.['dailyTaskProposalCap'];
  return isValidDailyTaskProposalCap(value)
    ? { cap: value, proposed: false }
    : { cap: PROPOSED_DAILY_TASK_PROPOSAL_CAP, proposed: true };
}

export type TaskProposalCapDecision = { kind: 'allowed' } | { kind: 'cap_reached'; cap: number; used: number };

/** Una proposta del CEO passa finché i compiti con origine `ceo` creati oggi sono meno del tetto. */
export function decideTaskProposal(input: { createdToday: number; cap: number }): TaskProposalCapDecision {
  if (!isValidDailyTaskProposalCap(input.cap)) throw new Error(`Tetto delle proposte non valido: ${String(input.cap)}`);
  if (!Number.isSafeInteger(input.createdToday) || input.createdToday < 0) {
    throw new Error(`Conteggio delle proposte non valido: ${String(input.createdToday)}`);
  }
  return input.createdToday < input.cap ? { kind: 'allowed' } : { kind: 'cap_reached', cap: input.cap, used: input.createdToday };
}
