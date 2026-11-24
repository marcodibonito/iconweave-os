// Riconciliazione delle rate delle fatture con i movimenti di banca e PayPal (puntata 57) in parole: situazioni di rate
// e movimenti, motivi delle proposte, motivi per cui un abbinamento non si fa, esiti delle conferme. Nessuna regola: le
// proposte e i controlli li fa l'API (regole di core), la conferma è sempre del proprietario. Nessuna scrittura su
// Fatture in Cloud. Logica pura, provata in payment-match-labels.test.ts.
import {
  INSTALLMENT_MATCH_SITUATIONS,
  type InstallmentMatchSituation,
  type MovementMatchSituation,
  PAYMENT_MATCH_INVALID_REASONS,
  type PaymentMatchInvalidReason,
  type PaymentMatchProposalResponse,
  type PaymentMatchScoreReason,
  type PaymentMatchStatus,
} from '@iconweave/contracts';
import type { PillTone } from '../components/ui';

export const MATCH_STATUS: Readonly<Record<PaymentMatchStatus, { label: string; tone: PillTone }>> = {
  confirmed: { label: 'Confermato', tone: 'success' },
  cancelled: { label: 'Annullato', tone: 'warning' },
};

/** Situazione di una rata rispetto ai movimenti. */
export const INSTALLMENT_SITUATION: Readonly<Record<InstallmentMatchSituation, { label: string; tone: PillTone; text: string }>> = {
  matched: { label: 'Abbinata', tone: 'success', text: 'pagata in Fatture in Cloud e coperta per intero da movimenti' },
  partially_matched: { label: 'Abbinata in parte', tone: 'warning', text: 'pagata in Fatture in Cloud, coperta solo in parte da movimenti' },
  paid_in_fic_without_movement: {
    label: 'Pagata, senza movimento',
    tone: 'warning',
    text: 'segnata come pagata in Fatture in Cloud, ma nessun movimento della banca o di PayPal la copre',
  },
  paid_at_bank_not_in_fic: {
    label: 'Pagata in banca, non in FIC',
    tone: 'accent',
    text: 'coperta da un movimento, ma in Fatture in Cloud risulta ancora da pagare: va segnata là (il sistema non scrive su Fatture in Cloud)',
  },
  open: { label: 'Da pagare', tone: 'neutral', text: 'non pagata e senza movimenti' },
};

/** Situazioni da guardare in `/banca/riconciliazione/da-guardare`, nell'ordine della pagina. */
export const INSTALLMENT_SITUATIONS_TO_REVIEW: readonly InstallmentMatchSituation[] = ['paid_in_fic_without_movement', 'paid_at_bank_not_in_fic'];

/** Situazione di un movimento rispetto alle fatture. */
export const MOVEMENT_SITUATION: Readonly<Record<MovementMatchSituation, { label: string; tone: PillTone }>> = {
  matched: { label: 'Abbinato', tone: 'success' },
  partially_matched: { label: 'Abbinato in parte', tone: 'warning' },
  internal_transfer: { label: 'Giroconto', tone: 'neutral' },
  fee: { label: 'Commissione', tone: 'neutral' },
  unmatched: { label: 'Senza fattura', tone: 'neutral' },
};

/** Perché il codice propone l'abbinamento (solo per l'ordine, mai una conferma). */
export const MATCH_SCORE_REASON: Readonly<Record<PaymentMatchScoreReason, string>> = {
  SAME_DAY: 'stesso giorno',
  NEAR_PAYMENT_DATE: 'vicino alla data di pagamento',
  NEAR_DUE_DATE: 'vicino alla scadenza',
  NAME_MATCH: 'la controparte ha lo stesso nome',
  NAME_PARTIAL: 'la controparte ha un nome simile',
  NAME_IN_REMITTANCE: 'la causale nomina la controparte',
  INVOICE_NUMBER: 'la causale o il riferimento citano il numero della fattura',
};

/** Perché un movimento e una rata non si abbinano. */
export const MATCH_INVALID_REASON: Readonly<Record<PaymentMatchInvalidReason, string>> = {
  MOVEMENT_IS_FEE: 'una commissione non paga una fattura',
  MOVEMENT_IN_TRANSFER: 'il movimento è in un giroconto confermato',
  INSTALLMENT_REMOVED: 'la rata non c’è più in Fatture in Cloud',
  INSTALLMENT_REVERSED: 'la rata è stornata',
  DIRECTION_MISMATCH: 'il verso non torna (una fattura emessa si incassa, una ricevuta si paga; una nota di credito al contrario)',
  CURRENCY_MISMATCH: 'la valuta del movimento non è quella della rata',
  SHAPE_INVALID: 'un abbinamento è un movimento con più rate o più movimenti con una rata',
  DUPLICATE_PAIR: 'la stessa rata è scelta due volte',
  MIXED_DIRECTIONS: 'le fatture scelte non sono tutte emesse o tutte ricevute',
};

/** Motivi dal corpo del 422 `PAYMENT_MATCH_INVALID` (solo quelli noti), in una frase; nessuno ⇒ null. */
export function matchInvalidText(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('reasons' in body) || !Array.isArray(body.reasons)) return null;
  const known = body.reasons.filter((reason): reason is PaymentMatchInvalidReason => (PAYMENT_MATCH_INVALID_REASONS as readonly unknown[]).includes(reason));
  if (known.length === 0) return null;
  return `Non si possono abbinare: ${known.map((reason) => MATCH_INVALID_REASON[reason]).join('; ')}.`;
}

const days = (value: number): string => (value === 0 ? 'stesso giorno' : value === 1 ? 'a 1 giorno di distanza' : `a ${value} giorni di distanza`);

/** Perché l'abbinamento è proposto, in breve: distanza in giorni, motivi del punteggio, combinazione. */
export function matchWhy(proposal: Pick<PaymentMatchProposalResponse, 'daysApart' | 'scoreReasons' | 'kind' | 'lines'>): string {
  const parts = [days(proposal.daysApart)];
  for (const reason of proposal.scoreReasons) if (reason !== 'SAME_DAY') parts.push(MATCH_SCORE_REASON[reason]);
  if (proposal.kind === 'combination') parts.push(`${proposal.lines.length} rate della stessa controparte con la stessa somma`);
  return parts.join('; ');
}

/** Che cosa sono le proposte: solo un aiuto, la conferma è tua. */
export const MATCH_NOTE =
  'Il codice propone gli abbinamenti tra i movimenti della banca e di PayPal e le rate delle fatture: stesso importo, verso giusto, ' +
  'date vicine; nome della controparte e numero della fattura nella causale servono solo a ordinarli. Non ne conferma nessuno da ' +
  'solo. Commissioni e giroconti confermati non si abbinano. Nessuna scrittura su Fatture in Cloud: una rata pagata in banca e non ' +
  'in Fatture in Cloud si segnala soltanto.';

/** Situazioni delle rate nel filtro di «Da guardare» (valori ammessi nell'indirizzo). */
export const INSTALLMENT_SITUATION_FILTERS = INSTALLMENT_MATCH_SITUATIONS;

/** Esiti dopo una scrittura, nell'indirizzo (`?esito=`): solo valori noti. */
export const MATCH_OUTCOMES: Readonly<Record<string, { tone: 'success' | 'error' | 'info'; text: string }>> = {
  abbinato: { tone: 'success', text: 'Abbinamento confermato: il movimento e le rate sono collegati.' },
  scartato: { tone: 'success', text: 'Proposta scartata: non torna tra le proposte. Si può ancora abbinare a mano dalla scheda del movimento.' },
  annullato: { tone: 'success', text: 'Abbinamento annullato: il movimento e le rate tornano liberi per quanto era assegnato.' },
  'in-conflitto': {
    tone: 'error',
    text: 'Nel frattempo il movimento o una rata sono stati abbinati, o la proposta era già scartata o l’abbinamento già annullato: la pagina mostra adesso lo stato vero.',
  },
  'non-trovato': { tone: 'error', text: 'Il movimento o una rata non ci sono più: la pagina mostra adesso lo stato vero.' },
};

/** Codice d'errore dell'API ⇒ esito della pagina ricaricata (409 e 404); gli altri restano nel modulo. */
export function matchConflictEsito(status: number, code: string | undefined): string | null {
  if (status === 409 && (code === 'PAYMENT_MATCH_CONFLICT' || code === 'PAYMENT_MATCH_RESIDUAL_EXCEEDED')) return 'in-conflitto';
  if (status === 404) return 'non-trovato';
  return null;
}

/** Esito noto dell'indirizzo, altrimenti niente. */
export const matchOutcome = (esito: string | undefined) => (esito !== undefined && Object.hasOwn(MATCH_OUTCOMES, esito) ? MATCH_OUTCOMES[esito] : undefined);

/** Situazione scelta in «Da guardare»: solo quelle da guardare, altrimenti la prima. */
export function reviewSituation(value: string | string[] | undefined): InstallmentMatchSituation {
  const raw = Array.isArray(value) ? value[0] : value;
  const fallback = INSTALLMENT_SITUATIONS_TO_REVIEW[0] ?? 'paid_in_fic_without_movement';
  return INSTALLMENT_SITUATIONS_TO_REVIEW.find((situation) => situation === raw) ?? fallback;
}
