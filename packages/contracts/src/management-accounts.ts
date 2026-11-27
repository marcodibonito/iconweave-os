import { z } from 'zod';
import type { BankAccountKind } from './bank.js';
import type { FinanceRatio } from './finance.js';

// Bilancio gestionale (puntata 60): competenza, cassa, saldi a fine mese, crediti e debiti aperti, confronto con l'anno
// prima. Tutto calcolato alla lettura dal codice (mai salvato, mai da un modello), in centesimi esatti con l'arrotondamento
// half-up, solo in euro (le altre valute contate a parte). Non è un bilancio civilistico. Le regole stanno in
// `packages/core/src/management-accounts-rules.ts`; qui le forme dell'API.

/** Etichetta obbligatoria: va mostrata in testa alla pagina e scritta nel CSV. */
export const MANAGEMENT_ACCOUNTS_DISCLAIMER = 'Bilancio gestionale, non civilistico';

export const MANAGEMENT_MIN_YEAR = 2000;
export const MANAGEMENT_MAX_YEAR = 2099;

/** Aliquote presunte ammesse per una categoria delle spese: le stesse di `VAT_RATES` (una prova le confronta). */
export const PRESUMED_VAT_RATE_VALUES = ['22', '10', '5', '4', '0'] as const;
export type PresumedVatRateValue = (typeof PRESUMED_VAT_RATE_VALUES)[number];
/** Aliquota presunta senza indicazione del proprietario: valore proposto, detto «presunto». */
export const DEFAULT_PRESUMED_VAT_RATE_VALUE: PresumedVatRateValue = '22';
/** Le commissioni PayPal (`fee`) valgono 0% per natura, dal tipo del movimento. */
export const FEE_PRESUMED_VAT_RATE_VALUE: PresumedVatRateValue = '0';
/** Da dove viene l'aliquota usata: indicata dal proprietario, predefinita, commissione. */
export const PRESUMED_RATE_SOURCE_VALUES = ['owner', 'default', 'fee'] as const;
export type PresumedRateSourceValue = (typeof PRESUMED_RATE_SOURCE_VALUES)[number];

export const MANAGEMENT_CASH_LINE_KEYS = ['matched_issued', 'other_income', 'matched_received', 'expense', 'fee', 'not_expense', 'unclassified'] as const;
export type ManagementCashLineKey = (typeof MANAGEMENT_CASH_LINE_KEYS)[number];
export const MANAGEMENT_COVERAGE_STATES = ['covered', 'partial', 'none', 'future'] as const;
export type ManagementCoverageState = (typeof MANAGEMENT_COVERAGE_STATES)[number];
export const MANAGEMENT_BALANCE_REASONS = ['NO_COVERING_STATEMENT', 'MONTH_NOT_ENDED'] as const;
export type ManagementBalanceReason = (typeof MANAGEMENT_BALANCE_REASONS)[number];
export const MANAGEMENT_COMPARISON_KEYS = ['revenue', 'costs', 'result', 'cash_income', 'cash_outflow', 'cash_net'] as const;
export type ManagementComparisonKey = (typeof MANAGEMENT_COMPARISON_KEYS)[number];

const yearParam = z
  .string('Anno non valido')
  .regex(/^\d{4}$/, 'Anno non valido: quattro cifre (per esempio 2026)')
  .transform(Number)
  .pipe(
    z
      .number()
      .int()
      .min(MANAGEMENT_MIN_YEAR, `Anno non valido: dal ${MANAGEMENT_MIN_YEAR}`)
      .max(MANAGEMENT_MAX_YEAR, `Anno non valido: fino al ${MANAGEMENT_MAX_YEAR}`),
  );

/** `GET /management-accounts` e `/management-accounts/export.csv`: anno facoltativo, predefinito quello in corso a Roma. */
export const managementAccountsQuerySchema = z.strictObject({ year: yearParam.optional() });
export type ManagementAccountsQuery = z.output<typeof managementAccountsQuerySchema>;

/** Tetto del motivo di un'aliquota presunta (lo stesso del CHECK del database). */
export const PRESUMED_VAT_REASON_MAX = 500;

/**
 * `PUT /expenses/categories/{id}/vat-rate`: nuova versione dell'aliquota presunta della categoria, con `expectedVersion`
 * uguale all'ultima vista (0 se nessuna). L'aliquota si controlla nel servizio (422 `EXPENSE_VAT_RATE_INVALID` con
 * `field: 'vatRate'`), così l'errore arriva accanto al campo.
 */
export const categoryVatRateUpdateSchema = z.strictObject({
  vatRate: z.string('Scegli l’aliquota').trim().max(10, 'Aliquota non valida'),
  reason: z
    .string()
    .trim()
    .max(PRESUMED_VAT_REASON_MAX, `Al massimo ${PRESUMED_VAT_REASON_MAX} caratteri`)
    .nullable()
    .optional()
    .transform((value) => (value === undefined || value === null || value === '' ? null : value)),
  expectedVersion: z.number('Versione attesa obbligatoria').int().min(0, 'Versione non valida'),
});
export type CategoryVatRateUpdate = z.output<typeof categoryVatRateUpdateSchema>;
export type CategoryVatRateUpdateInput = z.input<typeof categoryVatRateUpdateSchema>;

/** Accetta «22», «22.00», «22,0»: restituisce la forma dell'elenco o null. */
export function presumedVatRateOf(value: string): PresumedVatRateValue | null {
  const match = /^(\d{1,2})(?:[.,]0{1,2})?$/.exec(value.trim());
  const rate = match ? String(Number(match[1])) : null;
  return rate !== null && (PRESUMED_VAT_RATE_VALUES as readonly string[]).includes(rate) ? (rate as PresumedVatRateValue) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

/** Dodici mesi (gennaio–dicembre) e il totale dell'anno, importi decimali in euro col segno. */
export interface ManagementMonthlyRow {
  months: string[];
  total: string;
}

export interface ManagementCostCategoryRow extends ManagementMonthlyRow {
  /** null = «Da classificare» (fatture ricevute senza categoria). */
  category: string | null;
  lines: number;
  /** Righe con l'imponibile presunto (banca, a mano, commissioni). */
  presumedLines: number;
}

export interface ManagementCompetence {
  revenue: ManagementMonthlyRow & { documents: number; creditNotes: number };
  costs: ManagementMonthlyRow;
  costsFromInvoices: ManagementMonthlyRow & { documents: number };
  costsPresumed: ManagementMonthlyRow & { lines: number };
  /** IVA presunta scorporata dalle spese senza fattura (solo informativa). */
  presumedVat: ManagementMonthlyRow;
  costCategories: ManagementCostCategoryRow[];
  result: ManagementMonthlyRow;
  margin: { months: FinanceRatio[]; total: FinanceRatio };
  presumed: { lines: number; ownerRate: number; defaultRate: number; fee: number };
  excluded: { issuedReversed: number; issuedMissing: number; receivedReversed: number; receivedMissing: number; droppedMovements: number };
  otherCurrencies: { direction: 'issued' | 'received'; currency: string; documents: number; net: string }[];
}

export interface ManagementCashLine extends ManagementMonthlyRow {
  key: ManagementCashLineKey;
  movements: number;
}

export interface ManagementCashSubLine extends ManagementMonthlyRow {
  name: string;
  movements: number;
}

export interface ManagementCash {
  income: ManagementMonthlyRow;
  outflow: ManagementMonthlyRow;
  net: ManagementMonthlyRow;
  /** Sempre le sette righe, nell'ordine di `MANAGEMENT_CASH_LINE_KEYS`; importi positivi nel verso della sezione. */
  lines: ManagementCashLine[];
  expenseCategories: ManagementCashSubLine[];
  /** «Non è una spesa» per motivo: testo del proprietario. */
  notExpenseReasons: ManagementCashSubLine[];
  movements: number;
  transferMovements: number;
  partiallyMatched: { movements: number; remainder: string };
}

export interface ManagementBalanceCell {
  balance: string | null;
  reason: ManagementBalanceReason | null;
  importId: string | null;
}

export interface ManagementAccount {
  id: string;
  name: string;
  kind: BankAccountKind;
  active: boolean;
  /** Copertura dei caricamenti per mese (dodici). */
  coverage: ManagementCoverageState[];
  /** Saldo a fine mese (dodici). */
  balances: ManagementBalanceCell[];
}

export interface ManagementTotalBalance {
  balance: string | null;
  reason: ManagementBalanceReason | null;
  /** Conti senza saldo in quel mese (il totale non si fa). */
  missingAccountIds: string[];
}

export interface ManagementOpenPosition {
  open: string;
  overdue: string;
  documents: number;
  overdueDocuments: number;
  installments: number;
  withoutInstallments: { documents: number; amount: string };
  otherCurrencies: { currency: string; documents: number; amount: string }[];
  missingDocuments: number;
}

export interface ManagementComparisonRow {
  key: ManagementComparisonKey;
  current: string;
  previous: string;
  difference: string;
  change: FinanceRatio;
}

export interface ManagementAccountsResponse {
  year: number;
  /** Anno in corso a Roma. */
  currentYear: number;
  /** Oggi a Roma (`AAAA-MM-GG`): crediti, debiti, copertura e saldi si leggono a questa data. */
  today: string;
  generatedAt: string;
  disclaimer: typeof MANAGEMENT_ACCOUNTS_DISCLAIMER;
  currency: 'EUR';
  presumedRates: { defaultRate: PresumedVatRateValue; feeRate: PresumedVatRateValue };
  competence: ManagementCompetence;
  cash: ManagementCash;
  /** Uscite non ancora classificate: non entrano nei costi di competenza. */
  unclassifiedOutflows: ManagementMonthlyRow & { movements: number };
  accounts: ManagementAccount[];
  /** Copertura di tutti i conti insieme per mese: «covered» solo se ogni conto è coperto. */
  coverage: ManagementCoverageState[];
  totalBalances: ManagementTotalBalance[];
  open: { receivables: ManagementOpenPosition; payables: ManagementOpenPosition };
  comparison: { previousYear: number; rows: ManagementComparisonRow[] };
}

export interface CategoryVatRateVersionResponse {
  version: number;
  vatRate: PresumedVatRateValue;
  reason: string | null;
  createdBy: string;
  createdAt: string;
}

export interface CategoryVatRateSummary {
  categoryId: string;
  name: string;
  missingSince: string | null;
  /** Ultima versione (0 se nessuna): `expectedVersion` del prossimo cambio. */
  version: number;
  /** Aliquota usata: quella del proprietario, altrimenti la predefinita. */
  vatRate: PresumedVatRateValue;
  source: Extract<PresumedRateSourceValue, 'owner' | 'default'>;
  current: CategoryVatRateVersionResponse | null;
}

/** Una categoria con l'aliquota presunta e la storia delle versioni (dalla più recente). */
export interface CategoryVatRateResponse extends CategoryVatRateSummary {
  history: CategoryVatRateVersionResponse[];
}

/** `GET /expenses/categories/vat-rates`: tutte le categorie dell'azienda, in ordine di nome. */
export interface CategoryVatRatesResponse {
  items: CategoryVatRateSummary[];
  defaultRate: PresumedVatRateValue;
  feeRate: PresumedVatRateValue;
}
