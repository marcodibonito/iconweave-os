// Diario delle iniziative (migrazione 0044) in parole: tipi delle voci, diario chiuso, speso e residuo rispetto al costo
// massimo, differenza tra il costo del consuntivo e il diario, conferme. Solo testi dell'interfaccia dai dati dell'API:
// totali, residuo e differenza del consuntivo li calcola l'API; l'unico conto qui è l'avviso d'aiuto sotto «Costo
// effettivo» (in centesimi esatti, mai bloccante: decide il proprietario). Provato in initiative-journal-labels.test.ts.
import type { InitiativeJournalKind, InitiativeSpendingResponse, InitiativeStatus } from '@iconweave/contracts';
import { zonedParts } from './calendar';
import type { Label } from './crm-labels';
import { formatAmount, normalizeAmountInput } from './format';
import { INITIATIVE_STATUS } from './initiative-labels';

export const JOURNAL_ANCHOR = 'diario';

/** Parametri dell'elenco del diario nella scheda: propri, così non si scontrano con altro nella pagina. */
export const JOURNAL_LIST_NAMES = Object.freeze({ page: 'paginaDiario', perPage: 'perPaginaDiario', anchor: JOURNAL_ANCHOR });

export const JOURNAL_KIND: Readonly<Record<InitiativeJournalKind, Label>> = {
  note: { label: 'Nota', tone: 'neutral' },
  finding: { label: 'Risultato', tone: 'accent' },
  expense: { label: 'Spesa', tone: 'warning' },
  expense_reversal: { label: 'Storno', tone: 'danger' },
};

/** Tipi che si scrivono dal modulo: lo storno si fa dalla spesa. */
export const JOURNAL_KIND_OPTIONS = [
  { value: 'note', label: 'Nota di avanzamento' },
  { value: 'finding', label: 'Risultato (con fonte e certezza)' },
  { value: 'expense', label: 'Spesa già sostenuta' },
] as const;

export const JOURNAL_KIND_HINT: Readonly<Record<'note' | 'finding' | 'expense', string>> = {
  note: 'Che cosa è stato fatto o deciso: resta come scritta, non si modifica.',
  finding: 'Che cosa si è scoperto, da quale fonte e quanto è certo.',
  expense: 'Una spesa già sostenuta, con il giorno: si storna se sbagliata, mai si modifica.',
};

const OPENS_LATER: readonly InitiativeStatus[] = ['DRAFT', 'PROPOSED', 'EVALUATING'];

/** Perché il diario non si scrive, secondo lo stato. */
export function journalClosedText(status: InitiativeStatus): string {
  const label = INITIATIVE_STATUS[status].label.toLowerCase();
  if (OPENS_LATER.includes(status)) {
    return `Il diario si apre con l’autorizzazione: adesso l’iniziativa è «${label}». Si scrive quando è autorizzata, in corso, bloccata o in revisione.`;
  }
  return `Il diario è chiuso: l’iniziativa è «${label}», uno stato finale. Le voci restano da leggere, non se ne aggiungono altre né si stornano.`;
}

/** Oggi nel fuso dell'interfaccia (Europe/Rome), `AAAA-MM-GG`: il giorno proposto per una spesa. */
export function romeToday(now: Date = new Date()): string {
  const parts = zonedParts(now);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

// ——— Centesimi esatti (solo per l'avviso d'aiuto e per il segno degli importi) ———

/** Importo decimale con segno facoltativo e al più due decimali ⇒ centesimi; altrimenti null. */
export function toCents(value: string): bigint | null {
  const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const cents = BigInt(match[2] as string) * 100n + BigInt((match[3] ?? '').padEnd(2, '0') || '0');
  return match[1] ? -cents : cents;
}

function centsToDecimal(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  return `${negative ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** Importo con segno: la grandezza formattata e se è negativo (il segno lo mette chi mostra). */
export function signedAmount(value: string): { negative: boolean; magnitude: string } {
  const trimmed = value.trim();
  const negative = trimmed.startsWith('-') && toCents(trimmed) !== 0n;
  return { negative, magnitude: formatAmount(trimmed.replace(/^-/, ''), 'EUR') };
}

/** Importo con segno in parole («meno 12,30 €»), per i testi semplici. */
export function signedAmountText(value: string): string {
  const shown = signedAmount(value);
  return shown.negative ? `meno ${shown.magnitude}` : shown.magnitude;
}

// ——— Speso e costo massimo ———

export interface SpendingLines {
  spent: string;
  maxCost: string;
  remaining: string;
  /** Solo oltre il costo massimo: «oltre il costo massimo di …». */
  over: string | null;
  counts: string;
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export function spendingLines(spending: InitiativeSpendingResponse): SpendingLines {
  const maxCost = spending.maxCostEur === null ? 'non indicato' : formatAmount(spending.maxCostEur, 'EUR');
  let remaining = 'non calcolabile senza costo massimo';
  let over: string | null = null;
  if (spending.remainingEur !== null && spending.maxCostEur !== null) {
    const shown = signedAmount(spending.remainingEur);
    remaining = shown.negative ? `nessuno (${shown.magnitude} oltre)` : shown.magnitude;
    if (spending.overMaxCost) over = `${shown.magnitude} oltre il costo massimo di ${maxCost}`;
  }
  const expenses = `${spending.expenseCount} ${plural(spending.expenseCount, 'spesa', 'spese')}`;
  const reversed = spending.reversedCount === 0 ? '' : `, ${spending.reversedCount} ${plural(spending.reversedCount, 'stornata', 'stornate')}`;
  return { spent: formatAmount(spending.spentEur, 'EUR'), maxCost, remaining, over, counts: `${expenses}${reversed}` };
}

/** Testo fisso accanto al superamento: la regola di stop dell'iniziativa come l'ha scritta il proprietario. */
export function overMaxCostNote(stopRule: string | null): string {
  return stopRule
    ? 'Il diario ha superato il costo massimo autorizzato. Regola di stop dell’iniziativa:'
    : 'Il diario ha superato il costo massimo autorizzato. L’iniziativa non ha una regola di stop scritta: decidi tu come proseguire.';
}

/** Riga «Speso» dell'elenco: totale e, se oltre, l'avviso. */
export function spendingCell(spending: InitiativeSpendingResponse): { text: string; over: boolean } {
  return { text: spending.expenseCount === 0 ? '—' : formatAmount(spending.spentEur, 'EUR'), over: spending.overMaxCost };
}

// ——— Costo effettivo del consuntivo e diario ———

/**
 * Avviso d'aiuto sotto «Costo effettivo (€)»: null se il valore non è un importo valido o coincide con il diario.
 * Non blocca nulla: un costo diverso può essere giusto (spese fuori dal diario), lo decide il proprietario.
 */
export function reportCostHint(input: string, spentEur: string): string | null {
  const declared = toCents(normalizeAmountInput(input));
  const journal = toCents(spentEur);
  if (declared === null || journal === null || declared < 0n || declared === journal) return null;
  const difference = declared - journal;
  const amount = formatAmount(centsToDecimal(difference < 0n ? -difference : difference), 'EUR');
  return difference > 0n
    ? `Scrivi ${amount} più del totale del diario (${formatAmount(spentEur, 'EUR')}). Si può chiudere lo stesso: controlla che sia voluto.`
    : `Scrivi ${amount} meno del totale del diario (${formatAmount(spentEur, 'EUR')}). Si può chiudere lo stesso: controlla che sia voluto.`;
}

export const reportCostFromJournal = (spentEur: string): string => `Dal diario: ${formatAmount(spentEur, 'EUR')} (spese meno storni).`;

/** Riga del consuntivo quando il costo dichiarato non coincide con il diario (dalla differenza calcolata dall'API). */
export function costDifferenceText(difference: { differenceEur: string; matches: boolean } | null, spentEur: string): string | null {
  if (!difference || difference.matches) return null;
  const shown = signedAmount(difference.differenceEur);
  return `${shown.magnitude} ${shown.negative ? 'meno' : 'più'} del totale del diario (${formatAmount(spentEur, 'EUR')}).`;
}

// ——— Conferme ———

export const JOURNAL_ENTRY_CONFIRM = {
  title: 'Aggiungi al diario',
  message: 'La voce resta come la scrivi: il diario è in sola aggiunta, non si modifica né si cancella. Una spesa sbagliata si storna.',
  confirmLabel: 'Aggiungi',
} as const;

export function reversalConfirm(amountEur: string): { title: string; message: string; confirmLabel: string } {
  return {
    title: 'Storna la spesa',
    message: `Aggiungi uno storno di ${formatAmount(amountEur, 'EUR')} con il giorno di oggi: la spesa resta nel diario, segnata come stornata. Ogni spesa si storna una volta sola e lo storno non si annulla.`,
    confirmLabel: 'Storna',
  };
}
