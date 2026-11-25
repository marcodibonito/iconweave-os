// Riconciliazione delle rate delle fatture con i movimenti di banca e PayPal (puntata 57) in parole: situazioni di rate
// e movimenti, motivi delle proposte, motivi per cui un abbinamento non si fa, esiti delle conferme. Nessuna regola: le
// proposte e i controlli li fa l'API (regole di core), la conferma è sempre del proprietario. Nessuna scrittura su
// Fatture in Cloud. Logica pura, provata in payment-match-labels.test.ts.
import {
  type InstallmentClosedReason,
  INSTALLMENT_MATCH_SITUATIONS,
  type InstallmentMatchSituation,
  type InstallmentNotOpenReason,
  type MovementMatchSituation,
  type PaymentMatchBatchItemResult,
  type PaymentMatchBatchResponse,
  type PaymentMatchConfidence,
  type PaymentMatchConfidenceReason,
  PAYMENT_MATCH_INVALID_REASONS,
  type PaymentMatchInvalidReason,
  type PaymentMatchProposalResponse,
  type PaymentMatchScoreReason,
  type PaymentMatchStatus,
} from '@iconweave/contracts';
import type { PillTone } from '../components/ui';
import type { FormResultRow, FormState } from './form-state';
import { formatAmount } from './format';

export const MATCH_STATUS: Readonly<Record<PaymentMatchStatus, { label: string; tone: PillTone }>> = {
  confirmed: { label: 'Confermato', tone: 'success' },
  cancelled: { label: 'Annullato', tone: 'warning' },
};

/** Situazione di una rata rispetto ai movimenti. */
export const INSTALLMENT_SITUATION: Readonly<Record<InstallmentMatchSituation, { label: string; tone: PillTone; text: string }>> = {
  matched: { label: 'Abbinata', tone: 'success', text: 'pagata in Fatture in Cloud e coperta per intero da movimenti' },
  partially_matched: { label: 'Abbinata in parte', tone: 'warning', text: 'pagata in Fatture in Cloud, coperta solo in parte da movimenti' },
  paid_in_fic_without_movement: {
    label: 'Chiusa in Fatture in Cloud',
    tone: 'neutral',
    text: 'pagata in Fatture in Cloud: chiusa, non da riconciliare (nessun movimento la copre e non se ne abbinano di nuovi)',
  },
  paid_at_bank_not_in_fic: {
    label: 'Pagata in banca, non in FIC',
    tone: 'accent',
    text: 'coperta da un movimento, ma in Fatture in Cloud risulta ancora da pagare: va segnata là (il sistema non scrive su Fatture in Cloud)',
  },
  open: { label: 'Da pagare', tone: 'neutral', text: 'non pagata e senza movimenti' },
};

/**
 * Situazioni da guardare in `/banca/riconciliazione/da-guardare`, nell'ordine della pagina. La rata pagata in Fatture in
 * Cloud senza movimento non c'è più (Prompt 3): è chiusa e si conta a parte nel riepilogo.
 */
export const INSTALLMENT_SITUATIONS_TO_REVIEW: readonly InstallmentMatchSituation[] = ['paid_at_bank_not_in_fic'];

/** Rate non da riconciliare, contate a parte nel riepilogo. */
export const INSTALLMENT_CLOSED: Readonly<Record<InstallmentClosedReason, { label: string; text: string }>> = {
  INSTALLMENT_PAID_IN_FIC: {
    label: 'Chiuse in Fatture in Cloud, non da riconciliare',
    text: 'pagate in Fatture in Cloud e senza movimenti abbinati: non si abbinano più',
  },
  DOCUMENT_REVERSED: { label: 'Di documenti stornati', text: 'Fatture in Cloud segna stornata almeno una rata del documento: non è più da incassare né da pagare' },
  DOCUMENT_MISSING: { label: 'Di documenti non più presenti', text: 'il documento non c’è più in Fatture in Cloud' },
};

/** La regola delle rate aperte, in parole (note delle pagine). */
export const OPEN_INSTALLMENT_RULE =
  'Si abbinano solo le rate ancora aperte: da pagare in Fatture in Cloud, non rimosse né stornate, di un documento ancora presente ' +
  'e non stornato, con un importo ancora da coprire. Un documento con anche una sola rata stornata è stornato per intero; lo storno lo dice ' +
  'Fatture in Cloud, il sistema non lo ricava da note di credito simili. Gli abbinamenti già confermati restano e si annullano come prima.';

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
  INSTALLMENT_PAID_IN_FIC: 'la rata è già pagata in Fatture in Cloud: è chiusa, non da riconciliare',
  DOCUMENT_REVERSED: 'il documento è stornato in Fatture in Cloud: non è più da incassare né da pagare',
  DOCUMENT_MISSING: 'il documento non è più presente in Fatture in Cloud',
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

/** Perché una rata non si abbina (stato e documento), in una frase; null per una rata aperta o con il solo residuo esaurito. */
export function installmentNotOpenText(reasons: readonly InstallmentNotOpenReason[]): string | null {
  if (reasons.length === 0) return null;
  const text = reasons.map((reason) => MATCH_INVALID_REASON[reason]).join('; ');
  return `Non si abbina: ${text}.`;
}

/** Etichetta breve di una rata fuori dalla riconciliazione (situazione nulla), dal primo motivo. */
export function installmentOutsideLabel(reasons: readonly InstallmentNotOpenReason[]): string {
  if (reasons.includes('INSTALLMENT_REVERSED') || reasons.includes('DOCUMENT_REVERSED')) return 'Documento stornato';
  if (reasons.includes('DOCUMENT_MISSING')) return 'Non più in Fatture in Cloud';
  if (reasons.includes('INSTALLMENT_REMOVED')) return 'Rata rimossa';
  return 'Fuori dai calcoli';
}

/**
 * Perché le rate di un documento non si abbinano, in una frase per la scheda della fattura; null se ce n'è almeno una
 * aperta e il documento non è stornato né sparito. Lo storno lo dice Fatture in Cloud (una rata stornata non rimossa).
 */
export function invoiceMatchNote(input: { documentReversed: boolean; documentMissing: boolean; openCount: number; paidCount: number }): string | null {
  if (input.documentReversed) return 'Il documento è stornato in Fatture in Cloud: nessuna sua rata si abbina, anche quelle che risultano ancora da pagare.';
  if (input.documentMissing) return 'Il documento non è più presente in Fatture in Cloud: le sue rate non si abbinano finché non ricompare.';
  if (input.openCount === 0 && input.paidCount > 0)
    return 'Le rate sono pagate in Fatture in Cloud: sono chiuse, non da riconciliare, e non si abbinano più. Gli abbinamenti già confermati restano.';
  return null;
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
  'solo. Commissioni e giroconti confermati non si abbinano, e nemmeno le rate già pagate in Fatture in Cloud o di documenti stornati ' +
  'o non più presenti. Nessuna scrittura su Fatture in Cloud: una rata pagata in banca e non in Fatture in Cloud si segnala soltanto.';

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
  const fallback = INSTALLMENT_SITUATIONS_TO_REVIEW[0] ?? 'paid_at_bank_not_in_fic';
  return INSTALLMENT_SITUATIONS_TO_REVIEW.find((situation) => situation === raw) ?? fallback;
}

// ---------------------------------------------------------------------------------------------------------------
// Grado delle proposte e operazioni in blocco (Prompt 2 della puntata 57)
// ---------------------------------------------------------------------------------------------------------------

/** Grado della proposta: solo per ordinare ed evidenziare, mai una conferma. */
export const MATCH_CONFIDENCE: Readonly<Record<PaymentMatchConfidence, { label: string; filterLabel: string; tone: PillTone }>> = {
  sure: { label: 'Proposta sicura', filterLabel: 'Sicure', tone: 'success' },
  likely: { label: 'Probabile', filterLabel: 'Probabili', tone: 'neutral' },
  to_choose: { label: 'Da scegliere', filterLabel: 'Da scegliere', tone: 'warning' },
};

/** Perché una proposta non è sicura. */
export const MATCH_CONFIDENCE_REASON: Readonly<Record<PaymentMatchConfidenceReason, string>> = {
  AMBIGUOUS: 'un’altra proposta sullo stesso movimento o sulla stessa rata ha un punteggio vicino',
  MOVEMENT_IN_OTHER_PROPOSAL: 'il movimento compare anche in un’altra proposta',
  INSTALLMENT_IN_OTHER_PROPOSAL: 'una rata compare anche in un’altra proposta',
  DATES_NOT_NEAR: 'le date non sono vicine',
  NO_DOCUMENT_EVIDENCE: 'né il numero della fattura né il nome della controparte compaiono nel movimento',
  SEARCH_INCOMPLETE: 'ci sono troppi movimenti o rate aperti per escludere altre proposte',
};

/** Che cosa vuol dire «sicura», con la soglia dei giorni dall'API. */
export const sureMeaning = (nearDays: number): string =>
  `Sicura vuol dire: il movimento e le rate non compaiono in nessun’altra proposta, le date distano al più ${nearDays} giorni e il movimento cita il numero della fattura o il nome della controparte. Resta una proposta: la confermi tu.`;

/** Perché la proposta ha il suo grado, in una frase (vuoto per una sicura: lo dice il segno). */
export function confidenceWhy(reasons: readonly PaymentMatchConfidenceReason[]): string {
  const shown = reasons.filter((reason) => reason !== 'AMBIGUOUS');
  return shown.length === 0 ? '' : `Non è sicura: ${shown.map((reason) => MATCH_CONFIDENCE_REASON[reason]).join('; ')}.`;
}

/** Perché una proposta del blocco non è riuscita, in parole (dal codice e dai dati dell'esito, mai dal testo libero). */
export function batchFailureText(result: Pick<PaymentMatchBatchItemResult, 'code' | 'reasons' | 'limit' | 'available' | 'message'>): string {
  const what = result.limit === 'movement' ? 'del movimento' : 'della rata';
  const available = result.available?.replace('.', ',') ?? null;
  switch (result.code) {
    case 'PAYMENT_MATCH_INVALID': {
      const reasons = result.reasons.map((reason) => MATCH_INVALID_REASON[reason]);
      return reasons.length > 0 ? `Non si possono abbinare: ${reasons.join('; ')}.` : 'Il movimento e le rate non si possono abbinare.';
    }
    case 'PAYMENT_MATCH_AMOUNT_TOO_HIGH':
      return `L’importo supera il totale ${what}${available ? ` (al più ${available})` : ''}.`;
    case 'PAYMENT_MATCH_RESIDUAL_EXCEEDED':
      return `Nel frattempo il movimento o la rata sono stati abbinati: resta ${available ?? 'meno'} ${what}.`;
    case 'PAYMENT_MATCH_CONFLICT':
      return 'La proposta era già stata scartata.';
    case 'NOT_FOUND':
      return 'Il movimento o una rata non ci sono più.';
    default:
      return result.message ?? 'Non riuscita: l’API ha rifiutato la proposta.';
  }
}

const count = (value: number, one: string, many: string) => (value === 1 ? `1 ${one}` : `${value} ${many}`);

/**
 * Esito di una conferma o di uno scarto in blocco come stato del modulo: in cima quante riuscite e quante no, poi una
 * riga per proposta con il motivo in parole. `labels` dà il nome della proposta (importo, data, fatture) per chiave.
 * Almeno una riuscita ⇒ esito riuscito (la pagina si aggiorna); nessuna ⇒ errore con le righe.
 */
export function batchResultState(kind: 'confirm' | 'discard', response: PaymentMatchBatchResponse, labels: Readonly<Record<string, string>>): FormState {
  const done = kind === 'confirm' ? 'confermata' : 'scartata';
  const rows: FormResultRow[] = response.results.map((result) => {
    const title = (result.key !== null && Object.hasOwn(labels, result.key) ? labels[result.key] : undefined) ?? `Proposta ${result.index + 1}`;
    return result.ok
      ? { key: `${result.index}`, tone: 'success', title, text: kind === 'confirm' ? 'Confermata: il movimento e le rate sono collegati.' : 'Scartata: non torna tra le proposte.' }
      : { key: `${result.index}`, tone: 'error', title, text: `Non riuscita. ${batchFailureText(result)}` };
  });
  const head = `${count(response.succeeded, done, kind === 'confirm' ? 'confermate' : 'scartate')}, ${count(response.failed, 'non riuscita', 'non riuscite')}.`;
  if (response.succeeded > 0) return { status: 'success', fieldErrors: {}, message: head, results: rows };
  return { status: 'error', fieldErrors: {}, formError: head, results: rows };
}

/** Somme per valuta della selezione, già in formato italiano (mai sommate tra valute diverse). */
export const selectionTotalsText = (totals: ReadonlyArray<{ currency: string; amount: string }>): string =>
  totals.length === 0 ? formatAmount('0.00', 'EUR') : totals.map((total) => formatAmount(total.amount, total.currency)).join(' + ');
