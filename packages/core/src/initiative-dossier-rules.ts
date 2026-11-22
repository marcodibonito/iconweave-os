import { type InitiativeStatus } from './initiative-rules.js';

// Dossier dell'iniziativa (`rnd.initiative_dossier`, 22/11/2026; baseline v3.2 sezione 19: «R&D produce un dossier con
// fonti, limiti e confronto di almeno tre alternative»; il dossier distingue fatti, inferenze e ipotesi). Regole pure del
// perimetro: per quali iniziative si chiede (non quelle in uno stato finale) e i riferimenti brevi con cui l'agente cita
// le fonti ricevute: «E1», «E2», … per le evidenze del proprietario, «F1», «F2», … per le voci del diario (risultati e
// note, dalla più recente). Nessun modello decide che cosa entra: lo dice questo codice.

/** Stati finali: l'iniziativa è conclusa, respinta o annullata e un dossier non serve più (`SUBJECT_CLOSED`). */
export const INITIATIVE_DOSSIER_CLOSED_STATUSES: readonly InitiativeStatus[] = ['COMPLETED', 'REJECTED', 'CANCELLED'];

/** Si può chiedere un dossier per un'iniziativa in questo stato? Sì, da DRAFT fino a UNDER_REVIEW e BLOCKED. */
export function initiativeDossierAllowed(status: InitiativeStatus): boolean {
  return !INITIATIVE_DOSSIER_CLOSED_STATUSES.includes(status);
}

const checkedIndex = (index: number): number => {
  if (!Number.isSafeInteger(index) || index < 0) throw new Error(`Posizione non valida: ${String(index)}`);
  return index + 1;
};

/** Riferimento dell'evidenza in posizione `index` (da 0) nell'elenco del proprietario: «E1», «E2», … */
export function dossierEvidenceRef(index: number): string {
  return `E${checkedIndex(index)}`;
}

/** Riferimento della voce del diario in posizione `index` (da 0, la più recente prima): «F1», «F2», … */
export function dossierJournalRef(index: number): string {
  return `F${checkedIndex(index)}`;
}

/** Riferimenti nei testi liberi: «E1», «F12» come parola a sé (maiuscola, come nei dati). */
export const DOSSIER_REF_IN_TEXT = /(?<![\p{L}\p{N}])[EF]\d{1,3}(?![\p{L}\p{N}])/gu;

/** Riferimenti citati in un testo, nell'ordine, senza ripetizioni. */
export function dossierRefsInText(text: string): string[] {
  return [...new Set([...text.matchAll(DOSSIER_REF_IN_TEXT)].map((match) => match[0]))];
}
