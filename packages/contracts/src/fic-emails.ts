import { z } from 'zod';
import { emailSchema } from './common.js';

// Indirizzi letti da Fatture in Cloud (puntate 102 e 103): com'era il campo, tra quali indirizzi si può scegliere e la
// scelta del proprietario. Gli indirizzi sono dati personali: nessun messaggio d'errore li ripete.

/** Com'era il campo email all'ultima lettura. Copia di `FIC_EMAIL_STATES` di `@iconweave/core` (controllata da una prova). */
export const FIC_EMAIL_STATES = ['valid', 'multiple', 'invalid', 'only_certified', 'none'] as const;
export type FicEmailState = (typeof FIC_EMAIL_STATES)[number];

/** Campi in sola lettura di clienti e fornitori: li scrive soltanto l'importazione. */
export interface FicEmailReadingResponse {
  /** Ultimo indirizzo valido letto da Fatture in Cloud. */
  ficEmail: string | null;
  /** Null: mai letto. */
  ficEmailState: FicEmailState | null;
  /** Indirizzi validi trovati quando il campo ne aveva più d'uno (`multiple`); altrimenti vuoto. */
  ficEmailOptions: string[];
}

export const FIC_EMAIL_ERROR_CODES = [
  // l'indirizzo non è tra quelli trovati all'ultima lettura
  'FIC_EMAIL_NOT_AN_OPTION',
  // nel frattempo l'anagrafica ha già un'email: non si sovrascrive
  'FIC_EMAIL_ALREADY_SET',
] as const;
export type FicEmailErrorCode = (typeof FIC_EMAIL_ERROR_CODES)[number];

/** `POST /clients/{id}/fic-email` e `POST /suppliers/{id}/fic-email`. */
export const ficEmailChoiceSchema = z.strictObject({ address: emailSchema });
export type FicEmailChoice = z.output<typeof ficEmailChoiceSchema>;
export type FicEmailChoiceInput = z.input<typeof ficEmailChoiceSchema>;

/** Filtro degli elenchi di clienti e fornitori: solo chi non ha un'email sua. */
export const emailFilterSchema = z.enum(['missing'], "Filtro dell'email non valido: missing").optional();
