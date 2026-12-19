// Uscite a gruppi (puntata 99) in parole: segnali, precedente, rischio del doppio conteggio nella conferma. I segnali li
// calcola l'API e sono avvisi, mai divieti: si dice «sembra», mai «è». Logica pura, provata in expense-group.test.ts.
import type { ExpenseGroupPrecedentResponse, ExpenseGroupReadInfo, ExpenseGroupTotalsResponse, ExpenseSignalFilter, ExpenseSignalKind, ExpenseSignalResponse } from '@iconweave/contracts';
import { EXPENSE_SIGNAL_KINDS } from '@iconweave/contracts';
import type { PillTone } from '../components/ui';
import { formatDate } from './format';
import { counterpartyInvoicesHref } from './invoice-params';

export const EXPENSE_GROUPS_HREF = '/spese/da-classificare/gruppi';
export const expenseGroupHref = (key: string): string => `${EXPENSE_GROUPS_HREF}/${encodeURIComponent(key)}`;

/** Motivo proposto, con un clic, per le uscite già contate in una fattura ricevuta: si può cambiare. */
export const IN_INVOICE_REASON = 'Già contata in una fattura ricevuta';

export const EXPENSE_SIGNAL: Readonly<Record<ExpenseSignalKind, { label: string; tone: PillTone; one: string; many: string }>> = {
  TRANSFER_CANDIDATE: { label: 'Sembra un giroconto', tone: 'warning', one: 'sembra un giroconto', many: 'sembrano giroconti' },
  IN_RECEIVED_INVOICE: { label: 'Sembra già in una fattura', tone: 'warning', one: 'sembra già in una fattura ricevuta', many: 'sembrano già in una fattura ricevuta' },
  SAME_AMOUNT_INVOICE: { label: 'Stesso importo di una fattura, da controllare', tone: 'neutral', one: 'ha lo stesso importo di una fattura ricevuta', many: 'hanno lo stesso importo di una fattura ricevuta' },
  SUPPLIER_HAS_INVOICES: { label: 'Fornitore con fatture vicine, da controllare', tone: 'neutral', one: 'sembra di un fornitore con fatture vicine', many: 'sembrano di un fornitore con fatture vicine' },
};

const days = (value: number): string => (value === 0 ? 'stesso giorno' : value === 1 ? 'a 1 giorno di distanza' : `a ${value} giorni di distanza`);

/** Il segnale di un'uscita in una frase, con il rimando a dove si controlla. */
export function signalDetail(signal: ExpenseSignalResponse): { text: string; href: string; hrefLabel: string } {
  if (signal.kind === 'TRANSFER_CANDIDATE') {
    return { text: 'Su un altro conto c’è un’entrata dello stesso importo a pochi giorni: se è un giroconto non è un costo.', href: '/banca/giroconti', hrefLabel: 'Vedi i giroconti proposti' };
  }
  if (signal.kind === 'SUPPLIER_HAS_INVOICES' && signal.supplier) {
    const { name, invoiceCount, id } = signal.supplier;
    const invoices = invoiceCount === 1 ? '1 fattura ricevuta' : `${invoiceCount} fatture ricevute`;
    return { text: `${name} ha ${invoices} in questo periodo: una fattura può comprendere più pagamenti.`, href: counterpartyInvoicesHref('supplier', id), hrefLabel: 'Vedi le fatture del fornitore' };
  }
  const invoice = signal.invoice;
  if (!invoice) return { text: 'Da controllare tra le fatture ricevute.', href: '/fatture?verso=received', hrefLabel: 'Vedi le fatture ricevute' };
  const of = `la fattura ${invoice.number}${invoice.supplierName ? ` di ${invoice.supplierName}` : ''}`;
  return {
    text:
      signal.kind === 'IN_RECEIVED_INVOICE'
        ? invoice.matchedOn === 'net'
          ? `Stesso fornitore e importo uguale all’imponibile per ${of}, ${days(invoice.daysApart)}: l’IVA dei fornitori esteri non passa dalla banca. Il costo sembra già nella fattura.`
          : `Stesso importo e stesso fornitore per ${of}, ${days(invoice.daysApart)}: il costo sembra già nella fattura.`
        : `Stesso importo per ${of}, ${days(invoice.daysApart)}, ma il fornitore non si riconosce nel movimento.`,
    href: `/fatture/${encodeURIComponent(invoice.id)}`,
    hrefLabel: 'Apri la fattura',
  };
}

const countSignal = (kind: ExpenseSignalKind, value: number): string => `${value} ${value === 1 ? EXPENSE_SIGNAL[kind].one : EXPENSE_SIGNAL[kind].many}`;

/** Segnali di un gruppo, uno per riga, nell'ordine di precedenza; poi quante non ne hanno. */
export function signalCountsText(totals: Pick<ExpenseGroupTotalsResponse, 'bySignal' | 'withoutSignal'>): string[] {
  const lines = EXPENSE_SIGNAL_KINDS.filter((kind) => totals.bySignal[kind] > 0).map((kind) => countSignal(kind, totals.bySignal[kind]));
  if (totals.withoutSignal > 0) lines.push(`${totals.withoutSignal} senza segnali`);
  return lines;
}

/** Filtro per segnale: parole per le opzioni. */
export const SIGNAL_FILTER_LABEL: Readonly<Record<ExpenseSignalFilter, string>> = {
  TRANSFER_CANDIDATE: EXPENSE_SIGNAL.TRANSFER_CANDIDATE.label,
  IN_RECEIVED_INVOICE: EXPENSE_SIGNAL.IN_RECEIVED_INVOICE.label,
  SAME_AMOUNT_INVOICE: 'Stesso importo di una fattura',
  SUPPLIER_HAS_INVOICES: 'Fornitore con fatture vicine',
  none: 'Senza segnali',
};

/** Che cosa dicono i segnali, con le soglie dichiarate dall'API. */
export function signalsNote(info: Pick<ExpenseGroupReadInfo, 'invoiceMaxDays' | 'sameAmountMaxDays' | 'supplierMaxDays'>): string {
  return (
    'I segnali li calcola il codice e sono avvisi, non decisioni: dicono quando un’uscita sembra già contata altrove. ' +
    `Già in una fattura: stesso fornitore e stesso importo (o l’imponibile, per le fatture estere senza IVA in banca) entro ${info.invoiceMaxDays} giorni; stesso importo senza il fornitore: entro ${info.sameAmountMaxDays} giorni; ` +
    `fornitore con fatture vicine: entro ${info.supplierMaxDays} giorni (valori proposti). Senza segnali non vuol dire che sia per forza una spesa.`
  );
}

/** Avvisi di una lettura incompleta; nessuno se tutto è stato letto. */
export function readLimitsNotes(info: Pick<ExpenseGroupReadInfo, 'truncated' | 'partialEvidence' | 'movementLimit'>): string[] {
  const notes: string[] = [];
  if (info.truncated) notes.push(`Le uscite da classificare sono più di ${info.movementLimit}: i gruppi e i segnali riguardano solo le più recenti.`);
  if (info.partialEvidence) notes.push('Ci sono troppi giroconti possibili o troppe classificazioni passate per leggerli tutti: qualche segnale o qualche decisione precedente può mancare.');
  return notes;
}

/** L'ultima decisione per uscite con lo stesso testo, e quante per esito. Solo mostrata. */
export function precedentText(precedent: ExpenseGroupPrecedentResponse): { what: string; last: string; counts: string } {
  const when = formatDate(precedent.classifiedAt.slice(0, 10));
  const what =
    precedent.outcome === 'expense'
      ? `spesa, categoria «${precedent.categoryName ?? 'non più nota'}»${precedent.categorySelectable ? '' : ', che non c’è più in Fatture in Cloud'}`
      : `non è una spesa, «${precedent.reason ?? 'senza motivo'}»`;
  const parts: string[] = [];
  if (precedent.expenseCount > 0) parts.push(precedent.expenseCount === 1 ? '1 spesa' : `${precedent.expenseCount} spese`);
  if (precedent.notExpenseCount > 0) parts.push(precedent.notExpenseCount === 1 ? '1 non spesa' : `${precedent.notExpenseCount} non spese`);
  return { what: `${when}: ${what}`, last: `L’ultima volta (${when}): ${what}.`, counts: `Già decise con lo stesso testo: ${parts.join(', ')}.` };
}

/**
 * Righe della conferma: quante delle scelte hanno un segnale e quale, e che cosa si rischia. Come spesa, un'uscita già
 * contata altrove entra due volte; come non spesa, un'uscita senza segnali sparisce dai costi.
 */
export function signalConfirmLines(picked: ReadonlyArray<{ signal?: ExpenseSignalKind | null }>, outcome: 'expense' | 'not_expense'): string[] {
  const counts = EXPENSE_SIGNAL_KINDS.map((kind) => ({ kind, value: picked.filter((item) => item.signal === kind).length })).filter((row) => row.value > 0);
  const flagged = counts.reduce((total, row) => total + row.value, 0);
  const lines = counts.map((row) => `${countSignal(row.kind, row.value)}.`);
  if (outcome === 'expense' && flagged > 0) {
    lines.unshift(`Attenzione: ${flagged} su ${picked.length} ${flagged === 1 ? 'ha' : 'hanno'} un segnale. Se il costo è già in una fattura, o se è un giroconto, classificarlo come spesa lo conta due volte.`);
  }
  const clean = picked.length - flagged;
  if (outcome === 'not_expense' && clean > 0) {
    lines.push(`${clean} ${clean === 1 ? 'non ha' : 'non hanno'} segnali: come non spesa ${clean === 1 ? 'resta fuori' : 'restano fuori'} dai costi.`);
  }
  return lines;
}
