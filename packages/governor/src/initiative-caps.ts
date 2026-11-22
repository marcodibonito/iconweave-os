import type { InitiativeKind, InitiativeOrigin } from '@iconweave/core';
import type { PolicyDocument } from './policy.js';

// Tetti delle iniziative (regola 6 di CLAUDE.md; baseline v3.2 sezione 6, «Vincoli iniziali proposti»: «massimo tre nuove
// iniziative autonome al giorno; massimo due iniziative di Ricerca contemporanee»). I numeri sono parametri da approvare,
// non diritti dell'agente: valgono comunque come tetti. Oltre il tetto la richiesta è rifiutata, mai messa in coda né
// approvata da sola. Codice puro: il giorno (fuso Europe/Rome) e i conteggi li calcola chi chiama, sotto il lock consultivo
// `iconweave:initiative-caps:<azienda>`; lo stesso tetto lo fa rispettare il database (migrazione 0043).

/** Nuove iniziative autonome al giorno: proposto, non approvato (D11); vale finché la policy non indica un tetto suo. */
export const PROPOSED_DAILY_INITIATIVE_CAP = 3;
export const DAILY_INITIATIVE_CAP_MIN = 1;
export const DAILY_INITIATIVE_CAP_MAX = 20;

/** Iniziative di ricerca contemporanee (autorizzate e non concluse): proposto, non approvato. */
export const PROPOSED_CONCURRENT_RESEARCH_CAP = 2;
export const CONCURRENT_RESEARCH_CAP_MIN = 1;
export const CONCURRENT_RESEARCH_CAP_MAX = 10;

const integerBetween = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

export const isValidDailyInitiativeCap = (value: unknown): value is number =>
  integerBetween(value, DAILY_INITIATIVE_CAP_MIN, DAILY_INITIATIVE_CAP_MAX);
export const isValidConcurrentResearchCap = (value: unknown): value is number =>
  integerBetween(value, CONCURRENT_RESEARCH_CAP_MIN, CONCURRENT_RESEARCH_CAP_MAX);

type LimitsOf = { limits?: Record<string, unknown> } | null | undefined;
const limitOf = (document: PolicyDocument | null | undefined, key: string): unknown =>
  (document as LimitsOf)?.limits?.[key];

/** Tetto giornaliero in uso: quello della policy, se valido, altrimenti il valore proposto (`proposed: true`). */
export function dailyInitiativeCapOf(document: PolicyDocument | null | undefined): { cap: number; proposed: boolean } {
  const value = limitOf(document, 'dailyInitiativeCap');
  return isValidDailyInitiativeCap(value) ? { cap: value, proposed: false } : { cap: PROPOSED_DAILY_INITIATIVE_CAP, proposed: true };
}

/** Tetto della ricerca contemporanea in uso: quello della policy, se valido, altrimenti il valore proposto. */
export function concurrentResearchCapOf(document: PolicyDocument | null | undefined): { cap: number; proposed: boolean } {
  const value = limitOf(document, 'concurrentResearchCap');
  return isValidConcurrentResearchCap(value)
    ? { cap: value, proposed: false }
    : { cap: PROPOSED_CONCURRENT_RESEARCH_CAP, proposed: true };
}

export type InitiativeCapDecision = { kind: 'allowed' } | { kind: 'cap_reached'; cap: number; used: number };

const checkCount = (value: number, label: string) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} non valido: ${String(value)}`);
};

/**
 * Creazione di un'iniziativa. Quelle del proprietario non contano e passano sempre; quelle autonome (CEO, Ricerca)
 * passano finché le autonome create oggi (fuso Europe/Rome) sono meno del tetto.
 */
export function decideInitiativeCreation(input: {
  origin: InitiativeOrigin;
  autonomousToday: number;
  cap: number;
}): InitiativeCapDecision {
  if (input.origin === 'owner') return { kind: 'allowed' };
  if (!isValidDailyInitiativeCap(input.cap)) throw new Error(`Tetto delle iniziative non valido: ${String(input.cap)}`);
  checkCount(input.autonomousToday, 'Conteggio delle iniziative autonome');
  return input.autonomousToday < input.cap ? { kind: 'allowed' } : { kind: 'cap_reached', cap: input.cap, used: input.autonomousToday };
}

/**
 * Autorizzazione di un'iniziativa. Solo quelle di ricerca contano nel tetto: passano finché le altre di ricerca già
 * autorizzate e non concluse sono meno del tetto. Le strategiche passano sempre.
 */
export function decideInitiativeAuthorization(input: {
  kind: InitiativeKind;
  activeResearch: number;
  cap: number;
}): InitiativeCapDecision {
  if (input.kind !== 'research') return { kind: 'allowed' };
  if (!isValidConcurrentResearchCap(input.cap)) throw new Error(`Tetto della ricerca non valido: ${String(input.cap)}`);
  checkCount(input.activeResearch, 'Conteggio della ricerca in corso');
  return input.activeResearch < input.cap ? { kind: 'allowed' } : { kind: 'cap_reached', cap: input.cap, used: input.activeResearch };
}
