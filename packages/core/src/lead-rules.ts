// Regole pure della qualificazione dei lead (compito `cmo.lead_qualification`): che cosa del lead può uscire verso un
// modello e i controlli che fa il codice prima di chiederlo. Minimizzazione: dell'indirizzo email esce solo il dominio
// (con l'indicazione se è una casella di posta generica), il telefono e la partita IVA mai. I doppioni si contano
// confrontando indirizzi, domini e ragioni sociali in forma normalizzata, senza far uscire i nomi degli altri record.
// Nessuna dipendenza da framework, database o rete.

import { normalizeAddress } from './mail-rules.js';

/**
 * Domini di posta generica (caselle personali gratuite o dei grandi fornitori): lì il dominio non dice nulla
 * dell'azienda, quindi non conta come «stesso dominio» nei doppioni. Elenco dichiarato, in minuscolo.
 */
export const GENERIC_MAIL_DOMAINS = [
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'outlook.it',
  'hotmail.com',
  'hotmail.it',
  'live.com',
  'live.it',
  'msn.com',
  'yahoo.com',
  'yahoo.it',
  'ymail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'gmx.com',
  'gmx.it',
  'gmx.net',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'libero.it',
  'virgilio.it',
  'alice.it',
  'tin.it',
  'tim.it',
  'tiscali.it',
  'fastwebnet.it',
  'email.it',
  'inwind.it',
  'iol.it',
  'katamail.com',
  'yandex.com',
  'mail.com',
] as const;

const GENERIC = new Set<string>(GENERIC_MAIL_DOMAINS);

/** Dominio dell'indirizzo, in minuscolo; null se l'indirizzo non è valido. */
export function emailDomain(address: string | null | undefined): string | null {
  const normalized = normalizeAddress(address);
  if (normalized === null) return null;
  const domain = normalized.slice(normalized.lastIndexOf('@') + 1);
  return domain === '' ? null : domain;
}

/** Il dominio è di una casella di posta generica (anche un sottodominio, per esempio `mail.libero.it`)? */
export function isGenericMailDomain(domain: string): boolean {
  const value = domain.trim().toLowerCase();
  for (const generic of GENERIC) if (value === generic || value.endsWith(`.${generic}`)) return true;
  return false;
}

/**
 * Riferimento della fonte che contiene un indirizzo email (o un numero di telefono): non esce verso il modello.
 * Gli altri riferimenti (un identificativo, «fiera di Napoli») escono come sono.
 */
export function sourceRefIsAddress(value: string): boolean {
  if (value.includes('@')) return true;
  // una sequenza di almeno sette cifre, anche separate da spazi, punti, trattini o col prefisso «+»: un telefono
  return /(?:\+?\d[\s.-]?){7,}/.test(value);
}

/** Forme giuridiche tolte dalla ragione sociale prima del confronto (già senza punti e spazi). */
const LEGAL_FORMS = new Set([
  'srl',
  'srls',
  'spa',
  'sas',
  'snc',
  'sapa',
  'scarl',
  'scrl',
  'scpa',
  'soc',
  'coop',
  'societa',
  'cooperativa',
  'ditta',
  'individuale',
  'semplificata',
  'responsabilita',
  'limitata',
  'per',
  'azioni',
  'a',
  'r',
  'l',
  'ltd',
  'llc',
  'inc',
  'gmbh',
  'sarl',
  'sl',
  'bv',
  'ag',
]);

/**
 * Ragione sociale in forma di confronto: minuscole, senza accenti, punteggiatura e forme giuridiche («Rossi S.r.l.»,
 * «ROSSI srl» e «Rossi» diventano «rossi»). Vuota (null) se non resta nulla.
 */
export function normalizeCompanyName(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const words = value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    // «s.r.l.» ⇒ «srl»: i punti fra lettere singole si tolgono prima di separare le parole
    .replace(/\b(\p{L})\.(?=\p{L}\b)/gu, '$1')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((word) => word !== '');
  const kept = words.filter((word) => !LEGAL_FORMS.has(word));
  const result = kept.join(' ');
  return result === '' ? null : result;
}

/** Tronca un testo a `max` caratteri (punti di codice), dicendo se l'ha troncato. */
export function truncateText(value: string, max: number): { text: string; truncated: boolean } {
  const chars = Array.from(value);
  return chars.length <= max ? { text: value, truncated: false } : { text: chars.slice(0, max).join(''), truncated: true };
}

/** Indirizzi email in un testo libero. */
const EMAIL_IN_TEXT = /[^\s<>()[\]{}"',;:]+@[^\s<>()[\]{}"',;:]+\.[^\s<>()[\]{}"',;:]+/gu;
/** Telefoni (e partite IVA, codici lunghi): almeno sette cifre, anche separate da spazi, punti, trattini o col «+». */
const PHONE_IN_TEXT = /\+?\d(?:[\s.-]?\d){6,}/gu;
/** Importi con la valuta prima o dopo: «€ 1.200», «1.200,50 euro», «EUR 300», «$40». */
const AMOUNT_IN_TEXT =
  /(?:(?:€|\$|£|(?<![\p{L}])(?:eur|euro|usd)(?![\p{L}]))\s*\d(?:[\d.,']*\d)?|\d(?:[\d.,']*\d)?\s*(?:€|\$|£|(?<![\p{L}])(?:eur|euro|usd|k€)(?![\p{L}])))/giu;

/**
 * Segnaposto con cui `redactForModel` sostituisce ciò che non esce verso un modello (indirizzi email, importi con la
 * valuta, telefoni e codici lunghi). Esportati perché le regole delle proposte (`task-proposal-rules.ts`) li riconoscano
 * quando un modello li ricopia, senza tenerne una copia.
 */
export const REDACTION_PLACEHOLDERS = Object.freeze({
  email: '[indirizzo omesso]',
  amount: '[importo omesso]',
  number: '[numero omesso]',
} as const);

/**
 * Segnaposto dei testi inviati ai modelli nei rapporti (cartella `packages/database`): un nome di utente dell'azienda
 * tolto (`redactNames`), un testo, un titolo, un obiettivo o una fonte vuoti dopo la pulizia.
 */
export const REPORT_TEXT_PLACEHOLDERS = Object.freeze({
  name: '[nome omesso]',
  text: '[testo omesso]',
  title: '[titolo omesso]',
  objective: '[obiettivo omesso]',
  source: '[fonte omessa]',
} as const);

/**
 * Toglie da un testo libero (oggetto e testo di un'offerta scritti dal proprietario) ciò che verso un modello non esce:
 * indirizzi email, telefoni e codici lunghi, importi con la valuta. Ognuno diventa un segnaposto in parole. I nomi di
 * persona non si riconoscono qui: chi scrive il testo lo sa (la scheda della trattativa lo dice).
 */
export function redactForModel(value: string): { text: string; redacted: boolean } {
  let redacted = false;
  const mark = (replacement: string) => () => {
    redacted = true;
    return replacement;
  };
  const text = value
    .replace(EMAIL_IN_TEXT, mark(REDACTION_PLACEHOLDERS.email))
    .replace(AMOUNT_IN_TEXT, mark(REDACTION_PLACEHOLDERS.amount))
    .replace(PHONE_IN_TEXT, mark(REDACTION_PLACEHOLDERS.number));
  return { text, redacted };
}
