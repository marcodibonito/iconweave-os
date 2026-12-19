// Giroconti tra conti dell'azienda (puntata 56) in parole: stati, motivi delle proposte, motivi per cui una coppia non
// è un giroconto, esiti delle conferme. Nessuna regola: le coppie le propone e le controlla l'API (regole di core), la
// conferma è sempre del proprietario. Logica pura, provata in internal-transfer-labels.test.ts.
import {
  INTERNAL_TRANSFER_INVALID_REASONS,
  type InternalTransferBatchResponse,
  type InternalTransferInvalidReason,
  type InternalTransferProposalResponse,
  type InternalTransferScoreReason,
  type InternalTransferStatus,
} from '@iconweave/contracts';
import type { PillTone } from '../components/ui';
import type { FormResultRow, FormState } from './form-state';
import { formatAmount, formatDate } from './format';
import { pairValue } from './internal-transfer-forms';

export const TRANSFER_STATUS: Readonly<Record<InternalTransferStatus, { label: string; tone: PillTone }>> = {
  confirmed: { label: 'Confermato', tone: 'success' },
  discarded: { label: 'Scartato', tone: 'neutral' },
  cancelled: { label: 'Annullato', tone: 'warning' },
};

/** Perché il codice propone la coppia (solo per l'ordine, mai una conferma). */
export const TRANSFER_SCORE_REASON: Readonly<Record<InternalTransferScoreReason, string>> = {
  SAME_DAY: 'stesso giorno',
  PAYPAL_IN_BANK_TEXT: 'il movimento della banca nomina PayPal',
  PAYPAL_TRANSFER_TYPE: 'PayPal lo dice un trasferimento, un prelievo o una ricarica',
};

/** Perché due movimenti non formano un giroconto. */
export const TRANSFER_INVALID_REASON: Readonly<Record<InternalTransferInvalidReason, string>> = {
  SAME_ACCOUNT: 'i due movimenti sono dello stesso conto',
  NOT_OUTGOING: 'il primo movimento non è un’uscita',
  NOT_INCOMING: 'il secondo movimento non è un’entrata',
  AMOUNT_MISMATCH: 'gli importi non sono uguali',
  CURRENCY_MISMATCH: 'le valute sono diverse',
  FEE_NOT_ALLOWED: 'una commissione non è un giroconto',
  TOO_FAR_APART: 'le date sono troppo lontane',
};

/** Motivi dal corpo del 422 `INTERNAL_TRANSFER_INVALID` (solo quelli noti), in una frase; nessuno ⇒ null. */
export function invalidReasonsText(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('reasons' in body) || !Array.isArray(body.reasons)) return null;
  const known = body.reasons.filter((reason): reason is InternalTransferInvalidReason =>
    (INTERNAL_TRANSFER_INVALID_REASONS as readonly unknown[]).includes(reason),
  );
  if (known.length === 0) return null;
  return `Non è un giroconto: ${known.map((reason) => TRANSFER_INVALID_REASON[reason]).join('; ')}.`;
}

/** Perché la coppia è proposta, in breve: distanza in giorni e motivi del punteggio. */
export function proposalWhy(proposal: Pick<InternalTransferProposalResponse, 'daysApart' | 'scoreReasons'>): string {
  const days = proposal.daysApart === 0 ? 'stesso giorno' : proposal.daysApart === 1 ? 'a 1 giorno di distanza' : `a ${proposal.daysApart} giorni di distanza`;
  const others = proposal.scoreReasons.filter((reason) => reason !== 'SAME_DAY').map((reason) => TRANSFER_SCORE_REASON[reason]);
  return [days, ...others].join('; ');
}

/** Che cosa sono le proposte: solo un aiuto, la conferma è tua. */
export const TRANSFER_NOTE =
  'Un giroconto è un’uscita da un conto dell’azienda e un’entrata dello stesso importo in un altro conto (per esempio dal conto PayPal ' +
  'alla banca). Il codice propone le coppie con lo stesso importo in euro entro pochi giorni e le ordina; non ne conferma nessuna da ' +
  'solo. Confermato, il movimento si può escludere dagli elenchi con il filtro «Giroconti».';

/** Esiti dopo una scrittura, nell'indirizzo (`?esito=`): solo valori noti. */
export const TRANSFER_OUTCOMES: Readonly<Record<string, { tone: 'success' | 'error' | 'info'; text: string }>> = {
  confermato: { tone: 'success', text: 'Giroconto confermato: i due movimenti sono segnati come giroconto.' },
  scartato: { tone: 'success', text: 'Proposta scartata: la coppia non torna tra le proposte. Si può ancora confermare a mano.' },
  annullato: { tone: 'success', text: 'Giroconto annullato: i due movimenti tornano movimenti normali e possono tornare tra le proposte.' },
  'in-conflitto': {
    tone: 'error',
    text: 'Nel frattempo uno dei due movimenti è entrato in un altro giroconto, o la coppia era già stata scartata o annullata: la pagina mostra adesso lo stato vero.',
  },
  'non-trovato': { tone: 'error', text: 'Uno dei due movimenti non c’è più: la pagina mostra adesso lo stato vero.' },
};

/** Codice d'errore dell'API ⇒ esito della pagina ricaricata (409 e 404); gli altri restano nel modulo. */
export function transferConflictEsito(status: number, code: string | undefined): string | null {
  if (status === 409 && code === 'INTERNAL_TRANSFER_CONFLICT') return 'in-conflitto';
  if (status === 404) return 'non-trovato';
  return null;
}

// ——— Conferma in blocco (puntata 99) ———

/** Una coppia proposta come la vede la scelta in blocco (dati serializzabili). */
export interface BatchPair {
  /** `uscita|entrata`: valore del campo e chiave. */
  value: string;
  amount: string;
  currency: string;
  /** Importo e conti con le date: nessun nome di controparte. */
  label: string;
}

/** Le coppie della pagina che si possono scegliere insieme: mai le ambigue, che si decidono una per una. */
export function batchPairs(proposals: readonly InternalTransferProposalResponse[]): BatchPair[] {
  return proposals
    .filter((proposal) => !proposal.ambiguous)
    .map((proposal) => ({
      value: proposalPairValue(proposal),
      amount: proposal.amount,
      currency: proposal.currency,
      label: pairLabel(proposal),
    }));
}

export const proposalPairValue = (proposal: Pick<InternalTransferProposalResponse, 'outgoing' | 'incoming'>): string =>
  pairValue({ outgoingTransactionId: proposal.outgoing.transactionId, incomingTransactionId: proposal.incoming.transactionId });

export const pairLabel = (proposal: Pick<InternalTransferProposalResponse, 'outgoing' | 'incoming' | 'amount' | 'currency'>): string =>
  `${formatAmount(proposal.amount, proposal.currency)} · da ${proposal.outgoing.accountName} (${formatDate(proposal.outgoing.bookingDate)}) a ${proposal.incoming.accountName} (${formatDate(proposal.incoming.bookingDate)})`;

/** Esito in blocco riga per riga, con il motivo in parole; almeno una riuscita ⇒ esito riuscito. */
export function batchTransferState(response: InternalTransferBatchResponse, labels: Readonly<Record<string, string>>): FormState {
  const rows: FormResultRow[] = response.results.map((result) => {
    const value = pairValue(result);
    const title = (Object.hasOwn(labels, value) ? labels[value] : undefined) ?? `Coppia ${result.index + 1}`;
    if (result.ok) return { key: `${result.index}`, tone: 'success', title, text: 'Giroconto confermato: non è un costo né un incasso.' };
    const why =
      result.code === 'INTERNAL_TRANSFER_CONFLICT'
        ? 'Nel frattempo uno dei due movimenti è entrato in un altro giroconto.'
        : result.code === 'NOT_FOUND'
          ? 'Uno dei due movimenti non c’è più (o non è di questa azienda).'
          : ((result.code === 'INTERNAL_TRANSFER_INVALID' ? invalidReasonsText(result) : null) ?? result.message ?? 'La coppia è stata rifiutata.');
    return { key: `${result.index}`, tone: 'error', title, text: `Non riuscita. ${why}` };
  });
  const head = `${response.succeeded === 1 ? '1 giroconto confermato' : `${response.succeeded} giroconti confermati`}, ${response.failed === 1 ? '1 coppia non riuscita' : `${response.failed} coppie non riuscite`}.`;
  if (response.succeeded > 0) return { status: 'success', fieldErrors: {}, message: head, results: rows };
  return { status: 'error', fieldErrors: {}, formError: head, results: rows };
}
