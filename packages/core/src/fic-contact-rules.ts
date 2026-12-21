import { normalizeAddress } from './mail-rules.js';

// Indirizzi email di clienti e fornitori letti da Fatture in Cloud (puntata 102). Regola pura: si riempie solo un campo
// vuoto, una volta per indirizzo. Un indirizzo scritto dal proprietario non cambia mai e uno che ha tolto non torna da
// solo. Niente indovinelli: più indirizzi o un testo che non è un indirizzo non si usano; la PEC non si usa mai per
// scrivere, si dice soltanto che c'è solo quella. Gli indirizzi sono dati personali: chi usa la regola ne conta gli esiti.

/**
 * - `fill`: il nostro campo è vuoto e l'indirizzo è nuovo ⇒ si scrive;
 * - `keep`: è già il nostro, oppure già letto uguale e poi tolto dal proprietario ⇒ non si tocca;
 * - `different`: il nostro c'è ed è un altro ⇒ non si tocca;
 * - `invalid`, `multiple`: testo inutilizzabile, o più indirizzi nello stesso campo;
 * - `only_certified`: niente email, ma c'è la PEC;
 * - `none`: niente.
 */
export const FIC_CONTACT_EMAIL_OUTCOMES = ['fill', 'keep', 'different', 'invalid', 'multiple', 'only_certified', 'none'] as const;
export type FicContactEmailOutcome = (typeof FIC_CONTACT_EMAIL_OUTCOMES)[number];

export type FicEmailReading = { kind: 'valid'; address: string } | { kind: 'invalid' | 'multiple' | 'empty' };

/**
 * Un solo indirizzo, in minuscolo e senza spazi. `isEmail` è il criterio delle email dei contratti (`emailSchema`), che
 * core non può importare; in più deve essere un destinatario possibile (`normalizeAddress`).
 */
export function readFicEmail(raw: string | null | undefined, isEmail: (value: string) => boolean): FicEmailReading {
  const parts = (raw ?? '').split(/[\s,;]+/u).filter((part) => part !== '');
  if (parts.length === 0) return { kind: 'empty' };
  if (parts.filter((part) => part.includes('@')).length > 1) return { kind: 'multiple' };
  const address = parts.length === 1 ? normalizeAddress(parts[0]) : null;
  return address !== null && isEmail(address) ? { kind: 'valid', address } : { kind: 'invalid' };
}

export interface FicContactEmailInput {
  /** Email della nostra anagrafica, com'è adesso. */
  ownEmail: string | null;
  /** Ultimo indirizzo valido letto da Fatture in Cloud e già salvato. */
  savedFicEmail: string | null;
  /** Testo del campo email in Fatture in Cloud. */
  ficEmail: string | null;
  /** In Fatture in Cloud c'è una PEC. */
  hasCertifiedEmail: boolean;
}

export interface FicContactEmailPlan {
  outcome: FicContactEmailOutcome;
  /** Indirizzo da scrivere nella nostra anagrafica, solo con `fill`. */
  fill: string | null;
  /** Nuovo valore di «ultimo indirizzo valido letto»: null se il campo in Fatture in Cloud è vuoto. */
  ficEmail: string | null;
}

export function planFicContactEmail(input: FicContactEmailInput, isEmail: (value: string) => boolean): FicContactEmailPlan {
  const reading = readFicEmail(input.ficEmail, isEmail);
  if (reading.kind === 'empty') return { outcome: input.hasCertifiedEmail ? 'only_certified' : 'none', fill: null, ficEmail: null };
  // Un testo inutilizzabile non è un indirizzo nuovo né un indirizzo tolto: resta l'ultimo valido.
  if (reading.kind !== 'valid') return { outcome: reading.kind, fill: null, ficEmail: input.savedFicEmail };
  const { address } = reading;
  const own = (input.ownEmail ?? '').trim().toLowerCase();
  if (own !== '') return { outcome: own === address ? 'keep' : 'different', fill: null, ficEmail: address };
  if (input.savedFicEmail === address) return { outcome: 'keep', fill: null, ficEmail: address };
  return { outcome: 'fill', fill: address, ficEmail: address };
}
