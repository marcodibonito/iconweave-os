// Parole e rimandi del bilancio gestionale (puntata 60). Puro: nessun calcolo sugli importi (li dà l'API), solo testi,
// segno per la presentazione e indirizzi verso gli elenchi da cui vengono i numeri.
import {
  type ManagementAccount,
  type ManagementBalanceReason,
  type ManagementCashLineKey,
  type ManagementComparisonKey,
  type ManagementCoverageState,
  MANAGEMENT_MAX_YEAR,
  MANAGEMENT_MIN_YEAR,
  type PresumedRateSourceValue,
  type PresumedVatRateValue,
} from '@iconweave/contracts';
import { formatAmount } from './format';
import type { SearchParams } from './list-params';

export const MANAGEMENT_BASE = '/bilancio';
/** Indirizzo dell'inoltro del CSV (route di sola lettura, nessuna logica). */
export const managementCsvHref = (year: number) => `${MANAGEMENT_BASE}/csv?anno=${year}`;
export const VAT_RATES_HREF = '/spese/categorie';

export const MONTH_NAMES = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
export const MONTH_SHORT = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];

/** Anno dell'indirizzo (`?anno=AAAA`) se valido; altrimenti null (l'API usa l'anno in corso). */
export function readManagementYear(searchParams: SearchParams): number | null {
  const raw = searchParams.anno;
  const text = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
  if (!/^\d{4}$/.test(text)) return null;
  const year = Number(text);
  return year >= MANAGEMENT_MIN_YEAR && year <= MANAGEMENT_MAX_YEAR ? year : null;
}

export const yearInRange = (year: number) => year >= MANAGEMENT_MIN_YEAR && year <= MANAGEMENT_MAX_YEAR;

// ——— importi ———

/** Importo dell'API con il segno: testo in parole per la pagina, `negative` per il rosso e il «meno». */
export function signedAmount(value: string): { negative: boolean; text: string } {
  const negative = value.startsWith('-') && /[1-9]/.test(value);
  const magnitude = value.replace(/^-/, '');
  return { negative, text: formatAmount(magnitude) };
}

/** Percentuale dell'API («12.5») in formato italiano («12,5%»). */
export const percentText = (value: string) => `${value.replace('.', ',')}%`;

// ——— voci ———

export const CASH_LINE_LABEL: Record<ManagementCashLineKey, string> = {
  matched_issued: 'Incassi abbinati a fatture emesse',
  other_income: 'Altre entrate',
  matched_received: 'Pagamenti abbinati a fatture ricevute',
  expense: 'Spese classificate e a mano',
  fee: 'Commissioni',
  not_expense: 'Non è una spesa',
  unclassified: 'Da classificare',
};

export const CASH_LINE_NOTE: Record<ManagementCashLineKey, string> = {
  matched_issued: 'la parte abbinata alle rate delle fatture emesse (note di credito sottratte)',
  other_income: 'entrate non abbinate, e la parte non abbinata di un incasso abbinato in parte',
  matched_received: 'la parte abbinata alle rate delle fatture ricevute',
  expense: 'uscite classificate come spesa e spese a mano pagate con un movimento, per categoria',
  fee: 'commissioni PayPal classificate come spesa',
  not_expense: 'uscite che il proprietario ha detto non essere spese (prelievi, rimborsi…), per motivo',
  unclassified: 'uscite non ancora classificate, e la parte non abbinata di un pagamento abbinato in parte',
};

export const COMPARISON_LABEL: Record<ManagementComparisonKey, string> = {
  revenue: 'Ricavi',
  costs: 'Costi',
  result: 'Risultato',
  cash_income: 'Entrate di cassa',
  cash_outflow: 'Uscite di cassa',
  cash_net: 'Saldo di cassa',
};

export const COVERAGE_LABEL: Record<ManagementCoverageState, string> = {
  covered: 'Coperto',
  partial: 'In parte',
  none: 'Nessun estratto',
  future: 'Non ancora',
};

export const COVERAGE_TONE: Record<ManagementCoverageState, 'success' | 'warning' | 'danger' | 'neutral'> = {
  covered: 'success',
  partial: 'warning',
  none: 'danger',
  future: 'neutral',
};

export const BALANCE_REASON_TEXT: Record<ManagementBalanceReason, string> = {
  NO_COVERING_STATEMENT: 'nessun estratto con il saldo copre la fine del mese',
  MONTH_NOT_ENDED: 'il mese non è ancora finito',
};

export const RATE_SOURCE_LABEL: Record<PresumedRateSourceValue, string> = {
  owner: 'Indicata da te',
  default: 'Presunta (predefinita)',
  fee: 'Commissioni: 0% per natura',
};

export const rateLabel = (rate: PresumedVatRateValue) => (rate === '0' ? '0% (senza IVA)' : `${rate}%`);

export const MANAGEMENT_NOTE =
  'Numeri calcolati dal sistema sui dati registrati, in euro: non è il bilancio civilistico né quello del commercialista.';

/** Frase sulla copertura degli estratti dei mesi passati: dice quali mesi non sono coperti, mai un numero a zero. */
export function coverageSentence(accounts: readonly ManagementAccount[], coverage: readonly ManagementCoverageState[]): string {
  if (accounts.length === 0) return 'Nessun conto bancario o PayPal: la cassa resta vuota finché non ne aggiungi uno e carichi gli estratti.';
  const missing = coverage.flatMap((state, index) => (state === 'none' || state === 'partial' ? [MONTH_NAMES[index]?.toLowerCase() ?? ''] : []));
  if (missing.length === 0) return 'Tutti i mesi passati sono coperti dagli estratti di tutti i conti.';
  return `Estratti mancanti o incompleti per ${missing.join(', ')}: in quei mesi la cassa è parziale, non zero.`;
}

/** Frase sul totale dei saldi di un mese che non si fa. */
export function missingBalanceText(missing: readonly string[], accounts: readonly ManagementAccount[]): string {
  const names = missing.map((id) => accounts.find((account) => account.id === id)?.name ?? 'un conto');
  return `manca il saldo di ${names.join(', ')}`;
}

// ——— rimandi ———

const pad = (value: number) => String(value).padStart(2, '0');
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Periodo: un mese (1–12) oppure l'anno intero (null). */
function range(year: number, month: number | null) {
  return month === null
    ? { from: `${year}-01-01`, to: `${year}-12-31` }
    : { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(lastDay(year, month))}` };
}

function href(base: string, entries: Array<[string, string | undefined]>): string {
  const query = new URLSearchParams();
  for (const [key, value] of entries) if (value !== undefined) query.set(key, value);
  const text = query.toString();
  return text ? `${base}?${text}` : base;
}

const monthParam = (month: number | null) => (month === null ? undefined : String(month));

/** Fatture emesse (ricavi) o ricevute (costi da fatture) dell'anno o del mese. */
export const invoicesHref = (direction: 'issued' | 'received', year: number, month: number | null) =>
  href('/fatture', [['verso', direction === 'received' ? 'received' : undefined], ['anno', String(year)], ['mese', monthParam(month)]]);

/** Spese dell'anno o del mese, con la categoria (null = «Da classificare») o con l'origine. */
export const expensesHref = (year: number, month: number | null, options: { category?: string | null; origin?: 'bank' | 'fee' | 'manual' } = {}) =>
  href('/spese', [
    ['anno', String(year)],
    ['mese', monthParam(month)],
    ['categoria', options.category === undefined ? undefined : (options.category ?? 'da-classificare')],
    ['origine', options.origin],
  ]);

/** Movimenti di banca e PayPal del periodo, di un conto se indicato. */
export function movementsHref(year: number, month: number | null, accountId?: string): string {
  const { from, to } = range(year, month);
  return href('/banca/movimenti', [['conto', accountId], ['dal', from], ['al', to]]);
}

/** Uscite da classificare (la pagina delle spese che le elenca). */
export const UNCLASSIFIED_HREF = '/spese/da-classificare';

/** Fatture da incassare o da pagare (l'elenco mostra l'anno in corso: si cambia anno dalla fascia). */
export const openInvoicesHref = (direction: 'issued' | 'received') => href('/fatture', [['verso', direction === 'received' ? 'received' : undefined], ['stato', 'unpaid']]);

/** Esiti della pagina delle aliquote presunte (`?esito=`), solo valori noti. */
export const VAT_RATE_OUTCOMES = {
  'aliquota-salvata': { tone: 'success', text: 'Aliquota presunta salvata: il bilancio la usa da subito.' },
  'aliquota-in-conflitto': { tone: 'info', text: 'L’aliquota era appena cambiata da un’altra pagina: rileggila e, se serve, cambiala di nuovo.' },
} as const;
export type VatRateOutcome = keyof typeof VAT_RATE_OUTCOMES;

export function vatRateOutcome(value: string | undefined): (typeof VAT_RATE_OUTCOMES)[VatRateOutcome] | null {
  return value !== undefined && Object.hasOwn(VAT_RATE_OUTCOMES, value) ? VAT_RATE_OUTCOMES[value as VatRateOutcome] : null;
}

/** Testo della conferma del cambio d'aliquota. */
export function vatRateConfirm(category: string, from: PresumedVatRateValue, to: PresumedVatRateValue): string {
  if (from === to) return `L’aliquota presunta di «${category}» resta ${rateLabel(to)}: si scrive una versione nuova con il motivo. Confermi?`;
  return `L’aliquota presunta di «${category}» passa da ${rateLabel(from)} a ${rateLabel(to)}: cambiano i costi di competenza delle spese senza fattura di questa categoria, in tutti gli anni. Confermi?`;
}
