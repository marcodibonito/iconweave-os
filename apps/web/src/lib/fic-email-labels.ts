// Parole delle email lette da Fatture in Cloud (puntate 102 e 103). Funzioni pure, provate in fic-email-labels.test.tsx.
import { FIC_CONTACT_OPERATIONS, FIC_CONTACT_SCOPES, type FicConnectionResponse, type FicEmailErrorCode, type FicEmailReadingResponse, type ImportWarningCode } from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { operationLabel, ruleText } from './governance-labels';
import type { FilterSpec } from './list-params';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Da dove viene l'email della scheda, o che cosa c'è in Fatture in Cloud se è un'altra o qui manca. Null: niente da dire. */
export function contactEmailNote(email: string | null, ficEmail: string | null): string | null {
  if (!ficEmail) return null;
  return email && same(email, ficEmail) ? 'da Fatture in Cloud' : `In Fatture in Cloud: ${ficEmail}`;
}

/** Perché in un'anagrafica manca l'email, da com'era il campo in Fatture in Cloud all'ultima lettura. */
export interface MissingEmailReason extends Label {
  text: string;
}

export function missingEmailReason(reading: Pick<FicEmailReadingResponse, 'ficEmail' | 'ficEmailState'>, linked = true): MissingEmailReason {
  switch (reading.ficEmailState) {
    case 'multiple':
      return { label: 'Più indirizzi', tone: 'warning', text: 'In Fatture in Cloud ci sono più indirizzi nello stesso campo: scegli tu quale usare.' };
    case 'invalid':
      return { label: 'Testo non valido', tone: 'warning', text: 'Il testo scritto in Fatture in Cloud non è un indirizzo.' };
    case 'only_certified':
      return { label: 'Solo la PEC', tone: 'neutral', text: 'In Fatture in Cloud c’è solo la PEC, che non si usa per scrivere.' };
    case 'none':
      return { label: 'Vuota anche lì', tone: 'neutral', text: 'L’email manca anche in Fatture in Cloud.' };
    default:
      if (reading.ficEmail) return { label: 'Tolta da te', tone: 'neutral', text: 'In Fatture in Cloud c’è un indirizzo, ma dalla scheda l’hai tolto tu.' };
      return linked
        ? { label: 'Non ancora letta', tone: 'neutral', text: 'L’email non è ancora stata letta da Fatture in Cloud.' }
        : { label: 'Non collegato', tone: 'neutral', text: 'L’anagrafica non è collegata a Fatture in Cloud.' };
  }
}

/** Filtro «Senza email» degli elenchi di clienti e fornitori. */
export const MISSING_EMAIL_FILTER: FilterSpec = { param: 'email', apiParam: 'email', values: ['mancante'], apiValues: { mancante: 'missing' } };
export const MISSING_EMAIL_HREF = { clienti: '/clienti?email=mancante', fornitori: '/fornitori?email=mancante' } as const;

/** Avvisi dell'importazione che parlano di anagrafiche rimaste senza email: l'elenco dice quali sono. */
export const isMissingEmailWarning = (code: ImportWarningCode): boolean =>
  code === 'CONTACT_EMAIL_INVALID' || code === 'CONTACT_EMAIL_MULTIPLE' || code === 'CONTACT_EMAIL_ONLY_CERTIFIED';

// ——— Scelta dell'indirizzo ———

export type FicEmailSubject = 'clienti' | 'fornitori';
/** Da dove si sceglie: è lì che si torna. */
export type FicEmailOrigin = 'scheda' | 'solleciti';

/** Esiti nell'indirizzo della pagina (`?esito=`): mai l'indirizzo scelto. */
export const FIC_EMAIL_OUTCOMES = {
  'indirizzo-scelto': { tone: 'success', text: 'Indirizzo salvato come email della scheda. Non è partito nulla.' },
  'indirizzo-gia-presente': { tone: 'error', text: 'Indirizzo non salvato: nel frattempo la scheda ha già un’email, che non è stata cambiata.' },
  'indirizzo-non-trovato': {
    tone: 'error',
    text: 'Indirizzo non salvato: non è più tra quelli trovati in Fatture in Cloud all’ultima lettura. Quelli mostrati adesso sono aggiornati.',
  },
} as const satisfies Record<string, { tone: 'error' | 'success'; text: string }>;
export type FicEmailOutcome = keyof typeof FIC_EMAIL_OUTCOMES;

export const FIC_EMAIL_REFUSALS: Readonly<Record<string, FicEmailOutcome>> = {
  FIC_EMAIL_ALREADY_SET: 'indirizzo-gia-presente',
  FIC_EMAIL_NOT_AN_OPTION: 'indirizzo-non-trovato',
} satisfies Record<FicEmailErrorCode, FicEmailOutcome>;

export function ficEmailOutcome(value: string | string[] | undefined): (typeof FIC_EMAIL_OUTCOMES)[FicEmailOutcome] | null {
  const key = Array.isArray(value) ? value[0] : value;
  return key !== undefined && Object.hasOwn(FIC_EMAIL_OUTCOMES, key) ? FIC_EMAIL_OUTCOMES[key as FicEmailOutcome] : null;
}

export const missingAddressTitle = (count: number): string =>
  count === 1
    ? '1 cliente con rate scadute non ha un indirizzo, né suo né del referente principale.'
    : `${count} clienti con rate scadute non hanno un indirizzo, né loro né del referente principale.`;

export interface ContactRead {
  operationType: string;
  label: string;
  scope: string;
  state: Label;
  /** Manca il permesso dell'agente. */
  toGrant: boolean;
  /** Perché l'ultima importazione completata non l'ha letto, o perché il Governor lo nega. */
  warning: string | null;
}

const NOT_READ: Record<string, ImportWarningCode> = {
  [FIC_CONTACT_OPERATIONS.clients]: 'CLIENT_EMAILS_NOT_READ',
  [FIC_CONTACT_OPERATIONS.suppliers]: 'SUPPLIER_EMAILS_NOT_READ',
};

export function contactReads(connection: Pick<FicConnectionResponse, 'optionalChecks' | 'lastRun'>): ContactRead[] {
  const last = connection.lastRun?.status === 'completed' ? connection.lastRun : null;
  return connection.optionalChecks.map((check) => {
    const toGrant = !check.allowed && check.ruleCode.startsWith('CAPABILITY_');
    const missed = last?.warnings.find((warning) => warning.code === NOT_READ[check.operationType]);
    const state: Label = toGrant
      ? { label: 'Da concedere', tone: 'neutral' }
      : !check.allowed
        ? { label: 'Negata adesso', tone: 'warning' }
        : missed
          ? { label: 'Concessa, non letta l’ultima volta', tone: 'warning' }
          : { label: 'Concessa', tone: 'success' };
    return {
      operationType: check.operationType,
      label: operationLabel(check.operationType),
      scope: FIC_CONTACT_SCOPES[check.operationType as keyof typeof FIC_CONTACT_SCOPES] ?? '',
      state,
      toGrant,
      warning: check.allowed ? (missed?.message ?? null) : toGrant ? null : (ruleText(check.ruleCode) ?? check.reason),
    };
  });
}
