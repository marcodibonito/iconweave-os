import { normalizeAddress } from './mail-rules.js';

// Indirizzi email di clienti e fornitori letti da Fatture in Cloud (puntata 102). Regola pura: si riempie solo un campo
// vuoto, una volta per indirizzo. Un indirizzo scritto dal proprietario non cambia mai e uno che ha tolto non torna da
// solo. Niente indovinelli: un testo che non è un indirizzo non si usa e tra più indirizzi sceglie il proprietario (puntata
// 103: si ricordano quelli validi e com'era il campo); la PEC non si usa mai per scrivere, si dice soltanto che c'è solo
// quella. Gli indirizzi sono dati personali: chi usa la regola ne conta gli esiti.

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

/** Com'era il campo email in Fatture in Cloud all'ultima lettura (CHECK della migrazione 0082). */
export const FIC_EMAIL_STATES = ['valid', 'multiple', 'invalid', 'only_certified', 'none'] as const;
export type FicEmailState = (typeof FIC_EMAIL_STATES)[number];

/** Al più questi indirizzi tra cui scegliere, i primi del campo. */
export const FIC_EMAIL_OPTIONS_MAX = 10;

export type FicEmailReading =
  | { kind: 'valid'; address: string }
  | { kind: 'multiple'; options: string[] }
  | { kind: 'invalid' | 'empty' };

/**
 * Un solo indirizzo, in minuscolo e senza spazi. `isEmail` è il criterio delle email dei contratti (`emailSchema`), che
 * core non può importare; in più deve essere un destinatario possibile (`normalizeAddress`). Lo stesso indirizzo ripetuto
 * vale come uno solo; se accanto c'è altro resta `multiple`, anche con una sola parte valida: non si indovina.
 */
export function readFicEmail(raw: string | null | undefined, isEmail: (value: string) => boolean): FicEmailReading {
  const parts = (raw ?? '').split(/[\s,;]+/u).filter((part) => part !== '');
  if (parts.length === 0) return { kind: 'empty' };
  const addressOf = (part: string | undefined) => {
    const address = normalizeAddress(part);
    return address !== null && isEmail(address) ? address : null;
  };
  if (parts.filter((part) => part.includes('@')).length > 1) {
    const read = parts.map(addressOf);
    const options = [...new Set(read.filter((address) => address !== null))];
    const [first] = options;
    if (first === undefined) return { kind: 'invalid' };
    if (options.length === 1 && !read.includes(null)) return { kind: 'valid', address: first };
    return { kind: 'multiple', options: options.slice(0, FIC_EMAIL_OPTIONS_MAX) };
  }
  const address = parts.length === 1 ? addressOf(parts[0]) : null;
  return address === null ? { kind: 'invalid' } : { kind: 'valid', address };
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
  /** Com'è il campo adesso, anche quando la nostra email c'è già. */
  state: FicEmailState;
  /** Indirizzi validi tra cui può scegliere il proprietario: solo con `multiple`, almeno uno. */
  options: string[] | null;
}

export function planFicContactEmail(input: FicContactEmailInput, isEmail: (value: string) => boolean): FicContactEmailPlan {
  const reading = readFicEmail(input.ficEmail, isEmail);
  if (reading.kind === 'empty') {
    const state = input.hasCertifiedEmail ? 'only_certified' : 'none';
    return { outcome: state, fill: null, ficEmail: null, state, options: null };
  }
  // Un testo inutilizzabile non è un indirizzo nuovo né un indirizzo tolto: resta l'ultimo valido.
  if (reading.kind !== 'valid') {
    const options = reading.kind === 'multiple' ? reading.options : null;
    return { outcome: reading.kind, fill: null, ficEmail: input.savedFicEmail, state: reading.kind, options };
  }
  const { address } = reading;
  const saved = { ficEmail: address, state: 'valid', options: null } as const;
  const own = (input.ownEmail ?? '').trim().toLowerCase();
  if (own !== '') return { outcome: own === address ? 'keep' : 'different', fill: null, ...saved };
  if (input.savedFicEmail === address) return { outcome: 'keep', fill: null, ...saved };
  return { outcome: 'fill', fill: address, ...saved };
}
