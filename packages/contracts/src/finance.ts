import { z } from 'zod';
import { INVOICE_SUMMARY_MAX_YEAR, INVOICE_SUMMARY_MIN_YEAR } from './invoices.js';
import type { SubscriptionPeriod } from './subscriptions.js';

// ---------------------------------------------------------------------------------------------------------------
// Cruscotto dell'amministrazione: `GET /api/v1/finance/dashboard?year=AAAA`
//
// Tutto è calcolato dall'API con codice deterministico (`@iconweave/core`, `finance-rules.ts`) sui dati già presenti:
// nessun modello AI, nessun numero inventato. Regole comuni a ogni blocco:
// - importi: stringhe decimali con il punto e due decimali, anche negative ("-122.00"); mai virgola mobile;
// - SOLO EURO negli importi: i documenti in altre valute si contano a parte (`basis.excluded`, codice
//   `OTHER_CURRENCY`), senza conversioni;
// - note di credito sottratte ovunque si sommano documenti;
// - percentuali: stringa con una cifra decimale ("12.3"), arrotondata half-up dal valore esatto; giorni medi interi,
//   arrotondati half-up;
// - un valore che i dati non permettono di calcolare è `null` con un motivo (`FinanceReasonCode`), mai uno zero;
// - «oggi» (`today`) è il giorno di calendario a Roma; mesi, trimestri e finestre si contano su quel giorno;
// - ogni blocco ha `basis`: cosa è contato e cosa è escluso, in codici e in un testo breve in italiano;
// - i `FinanceLink` portano agli elenchi dell'API che già esistono, con i parametri che ritrovano il numero.
// ---------------------------------------------------------------------------------------------------------------

/** Anno facoltativo (predefinito: l'anno in corso a Roma), stesso intervallo del riepilogo per mese delle fatture. */
export const financeDashboardQuerySchema = z.strictObject({
  year: z
    .string('Anno non valido')
    .regex(/^\d{4}$/, 'Anno non valido: quattro cifre (per esempio 2026)')
    .transform(Number)
    .pipe(
      z
        .number()
        .int()
        .min(INVOICE_SUMMARY_MIN_YEAR, `Anno non valido: dal ${INVOICE_SUMMARY_MIN_YEAR}`)
        .max(INVOICE_SUMMARY_MAX_YEAR, `Anno non valido: fino al ${INVOICE_SUMMARY_MAX_YEAR}`),
    )
    .optional(),
});
export type FinanceDashboardQuery = z.output<typeof financeDashboardQuerySchema>;

/** Etichetta obbligatoria della stima dell'IVA: va mostrata accanto ai numeri. */
export const FINANCE_VAT_DISCLAIMER =
  "Stima indicativa, non è la liquidazione IVA: è l'IVA delle fatture emesse meno quella delle ricevute per data del documento, e non considera detraibilità, regimi speciali, split payment, reverse charge, acconti né versamenti già fatti.";

/** Avvertenza della cassa attesa: va mostrata accanto ai numeri. */
export const FINANCE_CASH_DISCLAIMER =
  'Non è un saldo di banca: il sistema non conosce i conti. È la somma di ciò che scade nelle finestre secondo rate, F24 e provvigioni registrati.';

// ---------------------------------------------------------------------------------------------------------------
// Tipi comuni
// ---------------------------------------------------------------------------------------------------------------

/**
 * Perché un valore è `null` o un segnale non è valutato:
 * - `INSUFFICIENT_DATA`: meno dati della soglia minima dichiarata (per esempio meno di 5 rate pagate);
 * - `NO_DATA`: nessun dato;
 * - `NON_POSITIVE_BASE`: la base del rapporto è zero o negativa;
 * - `NO_PREVIOUS_YEAR`: nessun documento nell'anno precedente;
 * - `PAYMENTS_NOT_RECORDED`: rate scadute ma nessun pagamento registrato negli ultimi 12 mesi, dati non affidabili;
 * - `FUTURE_PERIOD`: l'anno scelto non è ancora cominciato.
 */
export const FINANCE_REASON_CODES = [
  'INSUFFICIENT_DATA',
  'NO_DATA',
  'NON_POSITIVE_BASE',
  'NO_PREVIOUS_YEAR',
  'PAYMENTS_NOT_RECORDED',
  'FUTURE_PERIOD',
] as const;
export type FinanceReasonCode = (typeof FINANCE_REASON_CODES)[number];

/** Intervallo di date `AAAA-MM-GG`, estremi compresi. */
export interface FinancePeriod {
  from: string;
  to: string;
}

/** Percentuale ("12.3") oppure `null` con il motivo. */
export interface FinanceRatio {
  value: string | null;
  reason: FinanceReasonCode | null;
}

/**
 * Elenco dell'API a cui porta un numero e i parametri (query string) che lo ritrovano:
 * - `invoices` ⇒ `GET /invoices` (pagina `/fatture`): `direction`, `paymentStatus`, `clientId`, `supplierId`, `from`,
 *   `to`, `documentType`; i totali dell'elenco (`totals.byCurrency[].netAmount`) ritrovano ricavi e costi;
 * - `invoice_monthly_summary` ⇒ `GET /invoices/monthly-summary` (fascia dei mesi di `/fatture`): `direction`, `year`;
 * - `deadlines` ⇒ `GET /deadlines` (`/scadenze`): `view`, `kind`, `from`, `to`;
 * - `subscriptions` ⇒ `GET /subscriptions` (`/abbonamenti`): `direction`, `status`;
 * - `tax_payments` ⇒ `GET /tax-payments` (`/f24`): `status`, `source`;
 * - `commissions` ⇒ `GET /commissions` (`/provvigioni`): `status`, `supplierId` (agente di vendita);
 * - `commission_reviews` ⇒ `GET /commission-reviews` (`/provvigioni/da-esaminare`): `status`;
 * - `commission_payments` ⇒ `GET /commission-payments` (`/provvigioni/pagamenti`): nessun parametro;
 * - `opportunities` ⇒ `GET /opportunities` (`/crm`): `stage`;
 * - `leads` ⇒ `GET /leads` (`/crm`): `status`.
 */
export type FinanceListTarget =
  | 'invoices'
  | 'invoice_monthly_summary'
  | 'deadlines'
  | 'subscriptions'
  | 'tax_payments'
  | 'commissions'
  | 'commission_reviews'
  | 'commission_payments'
  | 'opportunities'
  | 'leads';

export interface FinanceLink {
  list: FinanceListTarget;
  query: Record<string, string>;
}

/**
 * Cosa è contato:
 * - `NET_AMOUNT`: imponibile letto da Fatture in Cloud (`netAmount`), non il lordo; `VAT_AMOUNT`: IVA letta;
 * - `BY_ISSUE_DATE`: per data del documento; `BY_DUE_DATE`: per scadenza della rata; `BY_PAYMENT_DATE`: per data di
 *   pagamento della rata;
 * - `CREDIT_NOTES_SUBTRACTED`: le note di credito si sottraggono; `CREDIT_NOTES_EXCLUDED`: non entrano (tempi medi);
 * - `EUR_ONLY`: solo importi in euro;
 * - `MISSING_DOCUMENTS_INCLUDED`: contati anche i documenti non più presenti in Fatture in Cloud, come fa l'elenco;
 * - `VALID_INSTALLMENTS`: solo rate valide (non rimosse, non stornate), come la vista dei saldi;
 * - `TODAY_ROME`: «oggi» è il giorno a Roma;
 * - `INVOICES_ONLY`: solo ciò che passa da fatture (niente personale, imposte, banca): il margine è parziale;
 * - `NOT_BANK_BALANCE`: non è un saldo di banca; `SUBSCRIPTIONS_EXCLUDED`: gli abbonamenti non entrano (le loro
 *   fatture arrivano da Fatture in Cloud, sarebbero un doppione);
 * - `TAX_PAYMENTS_DRAFTS_INCLUDED`: gli F24 in bozza con importo e scadenza contano tra le uscite;
 * - `COMMISSIONS_PAYABLE_DUE_NOW`: le provvigioni liquidabili non pagate contano in ogni finestra (dovute da oggi);
 * - `COMMISSIONS_SAME_AS_SUMMARY`: provvigioni con la stessa lettura e la stessa regola del riepilogo per agente
 *   (`GET /commissions/summary`): liquidabile, in attesa e residuo coincidono;
 * - `COMMISSIONS_ACCRUED_NOT_PAYABLE`: il maturato non ancora liquidabile (per esempio su una fattura non incassata) non
 *   è un debito da saldare e non entra nel da pagare;
 * - `COMMISSIONS_NOT_COMPENSATED`: le somme da restituire (residuo negativo) non si sottraggono dal da pagare né si
 *   compensano tra agenti;
 * - `NOT_VAT_SETTLEMENT`: stima, non liquidazione;
 * - `ACTIVE_SUBSCRIPTIONS`: solo abbonamenti attivi; `ANNUALIZED`: periodicità riportata all'anno (×12, ×4, ×2, ×1) e
 *   il mese come anno ÷ 12 arrotondato half-up;
 * - `ESTIMATED_VALUE`: valore stimato della trattativa; `CLOSED_BY_LAST_UPDATE`: la data di chiusura di una trattativa
 *   è il suo ultimo aggiornamento (una trattativa chiusa non si modifica più), a Roma.
 */
export const FINANCE_BASIS_CODES = [
  'NET_AMOUNT',
  'VAT_AMOUNT',
  'BY_ISSUE_DATE',
  'BY_DUE_DATE',
  'BY_PAYMENT_DATE',
  'CREDIT_NOTES_SUBTRACTED',
  'CREDIT_NOTES_EXCLUDED',
  'EUR_ONLY',
  'MISSING_DOCUMENTS_INCLUDED',
  'VALID_INSTALLMENTS',
  'TODAY_ROME',
  'INVOICES_ONLY',
  'NOT_BANK_BALANCE',
  'SUBSCRIPTIONS_EXCLUDED',
  'TAX_PAYMENTS_DRAFTS_INCLUDED',
  'COMMISSIONS_PAYABLE_DUE_NOW',
  'COMMISSIONS_SAME_AS_SUMMARY',
  'COMMISSIONS_ACCRUED_NOT_PAYABLE',
  'COMMISSIONS_NOT_COMPENSATED',
  'NOT_VAT_SETTLEMENT',
  'ACTIVE_SUBSCRIPTIONS',
  'ANNUALIZED',
  'ESTIMATED_VALUE',
  'CLOSED_BY_LAST_UPDATE',
] as const;
export type FinanceBasisCode = (typeof FINANCE_BASIS_CODES)[number];

/**
 * Cosa è escluso, con quanti record:
 * - `OTHER_CURRENCY`: record in un'altra valuta (`currency`), contati e mai sommati;
 * - `NO_VALID_INSTALLMENTS`: documenti senza nessuna rata non rimossa (nessuna scadenza: fuori da scaduto e finestre);
 *   `amount` è il totale lordo in euro, per controllo. Dalla 0057 un documento con tutte le rate stornate non è qui:
 *   è stornato, non aperto;
 * - `TAX_PAYMENT_TO_COMPLETE`: F24 «da compilare» (bozza senza importo o senza scadenza);
 * - `NO_ESTIMATED_VALUE`: trattative senza valore stimato (contate, non sommate);
 * - `RENEWAL_DATE_PASSED`: abbonamenti attivi con data di rinnovo già passata (rinnovo da registrare): fuori dalle
 *   finestre dei rinnovi;
 * - `CREDIT_NOTES`: rate di note di credito escluse dai tempi medi.
 */
export const FINANCE_EXCLUSION_CODES = [
  'OTHER_CURRENCY',
  'NO_VALID_INSTALLMENTS',
  'TAX_PAYMENT_TO_COMPLETE',
  'NO_ESTIMATED_VALUE',
  'RENEWAL_DATE_PASSED',
  'CREDIT_NOTES',
] as const;
export type FinanceExclusionCode = (typeof FINANCE_EXCLUSION_CODES)[number];

export interface FinanceExclusion {
  code: FinanceExclusionCode;
  count: number;
  /** Solo per `OTHER_CURRENCY`. */
  currency: string | null;
  /** Importo in euro, quando ha senso (per esempio `NO_VALID_INSTALLMENTS`); altrimenti null. */
  amount: string | null;
}

export interface FinanceBasis {
  codes: FinanceBasisCode[];
  /** Testo breve in italiano, da mostrare sotto il blocco. */
  text: string;
  /** Record contati negli importi (documenti, rate, abbonamenti o trattative secondo il blocco). */
  counted: number;
  /** Di cui documenti non più presenti in Fatture in Cloud (0 dove non si applica). */
  missingDocuments: number;
  excluded: FinanceExclusion[];
}

/** Avviso sulla qualità dei dati di un blocco (i numeri ci sono, ma non sono affidabili). */
export interface FinanceDataQuality {
  code: 'PAYMENTS_NOT_RECORDED';
  message: string;
}

// ---------------------------------------------------------------------------------------------------------------
// 1. Andamento
// ---------------------------------------------------------------------------------------------------------------

export interface FinanceTrendTotals {
  /** Imponibile delle emesse meno le note di credito emesse. */
  revenue: string;
  /** Imponibile delle ricevute meno le note di credito ricevute. */
  costs: string;
  /** «Margine da fatture» = ricavi − costi: non è un utile di bilancio. */
  margin: string;
  issuedDocuments: number;
  receivedDocuments: number;
}

export interface FinanceTrendMonth extends FinanceTrendTotals {
  /** 1 = gennaio … 12 = dicembre. */
  month: number;
}

export interface FinanceTrendYear {
  year: number;
  /** Sempre dodici, anche a zero. */
  months: FinanceTrendMonth[];
  total: FinanceTrendTotals;
}

export interface FinanceTrend {
  current: FinanceTrendYear;
  previous: FinanceTrendYear;
  /**
   * Confronto alla pari: fino al mese corrente compreso se l'anno è quello in corso (`partial`), tutto l'anno se è
   * passato, nessun periodo se è futuro (`future`, periodi null, variazioni null con `FUTURE_PERIOD`).
   */
  comparable: {
    throughMonth: number;
    partial: boolean;
    future: boolean;
    period: FinancePeriod | null;
    previousPeriod: FinancePeriod | null;
    current: FinanceTrendTotals;
    previous: FinanceTrendTotals;
    /** Variazioni percentuali sull'anno precedente; null se la base è zero o negativa. */
    change: { revenue: FinanceRatio; costs: FinanceRatio; margin: FinanceRatio };
  };
  links: { revenue: FinanceLink; costs: FinanceLink };
  basis: FinanceBasis;
}

// ---------------------------------------------------------------------------------------------------------------
// 2–3. Crediti e debiti
// ---------------------------------------------------------------------------------------------------------------

export const FINANCE_AGING_BUCKET_CODES = ['days_1_30', 'days_31_60', 'days_61_90', 'days_over_90'] as const;
export type FinanceAgingBucketCode = (typeof FINANCE_AGING_BUCKET_CODES)[number];

export interface FinanceAgingBucket {
  code: FinanceAgingBucketCode;
  /** Giorni dopo la scadenza, estremi compresi; `toDays` null = senza limite. */
  fromDays: number;
  toDays: number | null;
  amount: string;
  installments: number;
}

/** Tempo medio ponderato per importo (giorni tra data del documento e data di pagamento) sulle rate pagate nel periodo. */
export interface FinanceAverageDays {
  /** Giorni interi; null con `reason` se le rate pagate sono meno di `minimumInstallments`. */
  value: number | null;
  reason: FinanceReasonCode | null;
  period: FinancePeriod;
  installments: number;
  amount: string;
  minimumInstallments: number;
}

export interface FinanceAging {
  /** Rate valide non pagate (le note di credito con il segno meno). */
  open: string;
  installments: number;
  /** Scadenza prima di oggi (il giorno della scadenza non è scaduto). */
  overdue: string;
  overdueInstallments: number;
  /** Da oggi in avanti, più le rate senza scadenza. */
  notOverdue: string;
  /** Rate senza scadenza (contate nel non scaduto). */
  undated: { amount: string; installments: number };
  /** Scaduto ÷ totale; null se il totale è zero o negativo. */
  overdueShare: FinanceRatio;
  /** Fasce dello scaduto: 1–30, 31–60, 61–90, oltre 90 giorni. */
  buckets: FinanceAgingBucket[];
  /** Avvisi sulla qualità dei dati (per esempio pagamenti non registrati). */
  dataQuality: FinanceDataQuality[];
  basis: FinanceBasis;
}

export interface FinanceOverdueClient {
  clientId: string;
  name: string;
  overdue: string;
  installments: number;
  /** Scadenza della rata scaduta più vecchia. */
  oldestDueDate: string;
  link: FinanceLink;
}

export interface FinanceReceivables extends FinanceAging {
  collectionDays: {
    /** Ultimi 12 mesi fino a oggi. */
    current: FinanceAverageDays;
    /** I 12 mesi prima. */
    previous: FinanceAverageDays;
    /** Attuale − precedente, giorni interi dal valore esatto; null se ne manca uno. */
    changeDays: number | null;
  };
  /** Primi 5 clienti per scaduto (solo scaduto positivo). */
  topOverdueClients: FinanceOverdueClient[];
  links: { open: FinanceLink; overdue: FinanceLink };
}

export interface FinanceOpenSupplier {
  supplierId: string;
  name: string;
  open: string;
  overdue: string;
  installments: number;
  /** Scadenza più vecchia tra le rate da pagare; null se nessuna ha scadenza. */
  oldestDueDate: string | null;
  link: FinanceLink;
}

export interface FinancePayables extends FinanceAging {
  /** In scadenza entro 30 giorni da oggi (oggi compreso). */
  dueSoon: { days: number; period: FinancePeriod; amount: string; installments: number };
  paymentDays: {
    current: FinanceAverageDays;
    previous: FinanceAverageDays;
    changeDays: number | null;
  };
  /** Primi 5 fornitori per importo da pagare. */
  topSuppliers: FinanceOpenSupplier[];
  links: { open: FinanceLink; overdue: FinanceLink };
}

// ---------------------------------------------------------------------------------------------------------------
// 4. Cassa attesa
// ---------------------------------------------------------------------------------------------------------------

export interface FinanceCashWindow {
  /** 30, 60 o 90: finestre cumulative da oggi compreso a oggi + giorni compreso. */
  days: number;
  period: FinancePeriod;
  /** Rate valide non pagate delle emesse con scadenza nella finestra. */
  inflows: string;
  inflowInstallments: number;
  outflows: {
    /** Rate valide non pagate delle ricevute con scadenza nella finestra. */
    supplierInstallments: string;
    /** F24 non pagati e non annullati con importo e scadenza nella finestra (bozze comprese). */
    taxPayments: string;
    /** Provvigioni liquidabili non pagate (dovute da oggi: uguali in ogni finestra). */
    commissions: string;
    total: string;
  };
  outflowInstallments: number;
  taxPaymentCount: number;
  /** Entrate − uscite della finestra. */
  balance: string;
}

export interface FinanceCashOutlook {
  windows: FinanceCashWindow[];
  /** Fuori dalle finestre: ciò che è già scaduto. */
  alreadyOverdue: {
    receivables: string;
    receivableInstallments: number;
    payables: string;
    payableInstallments: number;
    /** F24 scaduti non pagati, con importo. */
    taxPayments: string;
    /** F24 scaduti non pagati, anche senza importo. */
    taxPaymentCount: number;
  };
  /** F24 «da compilare» (bozza senza importo o senza scadenza): non sommati. */
  taxPaymentsToComplete: { count: number; link: FinanceLink };
  /**
   * Provvigioni liquidabili non pagate, contate in ogni finestra: sempre uguali a `commissions.toPay` (stesso numero,
   * stesse righe), mai sommate una seconda volta.
   */
  commissionsPayable: { amount: string; rows: number; link: FinanceLink };
  disclaimer: string;
  dataQuality: FinanceDataQuality[];
  links: { deadlines: FinanceLink; taxPayments: FinanceLink };
  basis: FinanceBasis;
}

// ---------------------------------------------------------------------------------------------------------------
// Provvigioni da pagare agli agenti di vendita
// ---------------------------------------------------------------------------------------------------------------

/**
 * Un agente di vendita, in euro. `accrued`, `reversed`, `paid`, `payable`, `pending`, `residual`, `rows` e `anomalies`
 * sono quelli della voce in euro di `GET /commissions/summary`; `toPay` e `toRecover` ne derivano con una regola pura
 * (`commissionAgentDebt` di `@iconweave/core`).
 */
export interface FinanceCommissionAgent {
  supplierId: string;
  name: string;
  accrued: string;
  reversed: string;
  paid: string;
  /** Residuo delle righe liquidabili (può essere negativo). */
  payable: string;
  /** Maturato non ancora liquidabile. */
  pending: string;
  /** Maturato − stornato − pagato. */
  residual: string;
  /** Da pagare adesso: il liquidabile, se positivo; altrimenti zero. */
  toPay: string;
  /** Da farsi restituire: somme già pagate e poi stornate (zero se nessuna). */
  toRecover: string;
  /** Righe di maturato e, di queste, liquidabili e in attesa. */
  rows: number;
  payableRows: number;
  pendingRows: number;
  /** Righe con un'anomalia da esaminare. */
  anomalies: number;
  /** Righe dell'agente (`/provvigioni?agente=`). */
  link: FinanceLink;
}

export interface FinanceCommissions {
  /** Da pagare adesso: somma dei soli `toPay` positivi degli agenti; `rows` = righe liquidabili. Uguale a `cashOutlook.commissionsPayable`. */
  toPay: { amount: string; rows: number; agents: number; link: FinanceLink };
  /** Maturato non ancora pagabile: somma dei `pending`; `rows` = righe maturate non liquidabili. */
  pending: { amount: string; rows: number; agents: number; link: FinanceLink };
  /** Da farsi restituire: somma dei `toRecover`, voce separata, mai sottratta dal da pagare. */
  toRecover: { amount: string; agents: number };
  /** Agenti con maturato, liquidabile o residuo diversi da zero, i primi per da pagare (poi da restituire, poi nome). */
  agents: FinanceCommissionAgent[];
  /** Agenti oltre i primi mostrati, con i loro importi (già compresi nei totali). */
  otherAgents: { count: number; toPay: string; pending: string; toRecover: string };
  /** Esami di note di credito ancora aperti: possono cambiare il maturato. */
  openReviews: { count: number; link: FinanceLink };
  /** Righe con un'anomalia (in euro). */
  anomalies: number;
  links: { commissions: FinanceLink; payments: FinanceLink };
  basis: FinanceBasis;
}

// ---------------------------------------------------------------------------------------------------------------
// 5. IVA (stima)
// ---------------------------------------------------------------------------------------------------------------

export interface FinanceVatQuarter {
  quarter: number;
  period: FinancePeriod;
  /** `partial`: il trimestre in corso, i numeri cresceranno; `future`: non ancora cominciato. */
  status: 'closed' | 'partial' | 'future';
  issuedVat: string;
  receivedVat: string;
  /** IVA emesse − IVA ricevute: positivo = a debito secondo la stima, negativo = a credito. */
  balance: string;
  issuedDocuments: number;
  receivedDocuments: number;
}

export interface FinanceVatEstimate {
  year: number;
  quarters: FinanceVatQuarter[];
  total: { issuedVat: string; receivedVat: string; balance: string };
  /** `FINANCE_VAT_DISCLAIMER`: da mostrare sempre. */
  disclaimer: string;
  basis: FinanceBasis;
}

// ---------------------------------------------------------------------------------------------------------------
// 6. Concentrazione
// ---------------------------------------------------------------------------------------------------------------

export interface FinanceCounterpartyShare {
  id: string;
  name: string;
  /** Imponibile dell'anno con le note di credito sottratte. */
  amount: string;
  /** Quota sul totale dell'anno; null se il totale è zero o negativo. */
  share: FinanceRatio;
  /** Quota dei primi fino a questo compreso, dal valore esatto. */
  cumulativeShare: FinanceRatio;
  documents: number;
  link: FinanceLink;
}

export interface FinanceConcentrationSide {
  total: string;
  /** Controparti con almeno un documento nell'anno (in qualsiasi valuta). */
  counterparties: number;
  /** Primi 5 per importo (solo importi positivi). */
  top: FinanceCounterpartyShare[];
}

export interface FinanceConcentration {
  year: number;
  period: FinancePeriod;
  clients: FinanceConcentrationSide;
  suppliers: FinanceConcentrationSide;
  basis: FinanceBasis;
}

// ---------------------------------------------------------------------------------------------------------------
// 7. Ricorrente
// ---------------------------------------------------------------------------------------------------------------

export interface FinanceRecurringPeriod {
  period: SubscriptionPeriod;
  count: number;
  /** Somma degli importi per periodo. */
  periodAmount: string;
  annual: string;
}

export interface FinanceRecurringSide {
  /** Abbonamenti attivi in euro. */
  active: number;
  /** Annuo ÷ 12, arrotondato half-up al centesimo. */
  monthly: string;
  annual: string;
  byPeriod: FinanceRecurringPeriod[];
  /** Abbonamenti sospesi (in qualsiasi valuta), fuori dagli importi. */
  suspended: number;
  link: FinanceLink;
}

export interface FinanceRenewalWindow {
  /** 30 o 60: da oggi compreso a oggi + giorni compreso. */
  days: number;
  period: FinancePeriod;
  /** Abbonamenti attivi in euro con rinnovo nella finestra; importo = importo del periodo. */
  sold: { count: number; amount: string };
  purchased: { count: number; amount: string };
}

export interface FinanceRecurring {
  /** Ricavo ricorrente: venduti attivi. */
  sold: FinanceRecurringSide;
  /** Costo ricorrente: acquistati attivi. */
  purchased: FinanceRecurringSide;
  /** Venduti − acquistati. */
  difference: { monthly: string; annual: string };
  renewals: FinanceRenewalWindow[];
  basis: FinanceBasis;
}

// ---------------------------------------------------------------------------------------------------------------
// 8. Vendite in arrivo
// ---------------------------------------------------------------------------------------------------------------

export interface FinancePipeline {
  /** Trattative aperte (fasi `open` e `proposal`): numero in tutte le valute, valore stimato solo in euro. */
  open: { count: number; value: string; withoutValue: number; link: FinanceLink };
  /** Trattative chiuse negli ultimi 12 mesi fino a oggi. */
  closed: {
    period: FinancePeriod;
    won: { count: number; value: string };
    lost: { count: number; value: string };
    /** Vinte ÷ chiuse, per numero; null (`NO_DATA`) se nessuna chiusa. */
    winRate: FinanceRatio;
    links: { won: FinanceLink; lost: FinanceLink };
  };
  /** Lead ancora da qualificare: stati `new` e `qualifying`. */
  leadsToQualify: { count: number; new: number; qualifying: number; link: FinanceLink };
  basis: FinanceBasis;
}

// ---------------------------------------------------------------------------------------------------------------
// 9. Segnali
// ---------------------------------------------------------------------------------------------------------------

/** Nell'ordine usato a parità di gravità. */
export const FINANCE_SIGNAL_CODES = [
  'OVERDUE_RECEIVABLES_HIGH',
  'CLIENT_CONCENTRATION',
  'COSTS_OUTPACING_REVENUE',
  'SLOW_COLLECTION',
  'NEGATIVE_CASH_OUTLOOK',
  'REVENUE_DECLINE',
  'PURCHASED_RENEWALS_SOON',
  'OVERDUE_PAYABLES',
  'PAYMENTS_NOT_RECORDED',
] as const;
export type FinanceSignalCode = (typeof FINANCE_SIGNAL_CODES)[number];

/** `warning` è più grave di `attention`. */
export type FinanceSignalSeverity = 'attention' | 'warning';

export type FinanceMeasure =
  | { unit: 'percent'; value: string }
  | { unit: 'points'; value: string }
  | { unit: 'amount'; value: string; currency: 'EUR' }
  | { unit: 'days'; value: number }
  | { unit: 'count'; value: number };

/**
 * Condizione scattata:
 * `OVERDUE_SHARE` (OVERDUE_RECEIVABLES_HIGH), `TOP_CLIENT_SHARE` (CLIENT_CONCENTRATION), `GROWTH_GAP`
 * (COSTS_OUTPACING_REVENUE), `AVERAGE_DAYS` o `WORSENING_DAYS` (SLOW_COLLECTION), `NEGATIVE_BALANCE`
 * (NEGATIVE_CASH_OUTLOOK), `REVENUE_CHANGE` (REVENUE_DECLINE), `RENEWALS_COUNT` (PURCHASED_RENEWALS_SOON),
 * `TAX_PAYMENTS_OVERDUE` (allarme) o `SUPPLIER_OVERDUE` (attenzione) (OVERDUE_PAYABLES), `NO_PAID_INSTALLMENTS`
 * (PAYMENTS_NOT_RECORDED).
 */
export const FINANCE_SIGNAL_TRIGGERS = [
  'OVERDUE_SHARE',
  'TOP_CLIENT_SHARE',
  'GROWTH_GAP',
  'AVERAGE_DAYS',
  'WORSENING_DAYS',
  'NEGATIVE_BALANCE',
  'REVENUE_CHANGE',
  'RENEWALS_COUNT',
  'TAX_PAYMENTS_OVERDUE',
  'SUPPLIER_OVERDUE',
  'NO_PAID_INSTALLMENTS',
] as const;
export type FinanceSignalTrigger = (typeof FINANCE_SIGNAL_TRIGGERS)[number];

export interface FinanceSignal {
  code: FinanceSignalCode;
  severity: FinanceSignalSeverity;
  trigger: FinanceSignalTrigger;
  /** Il numero misurato e la soglia superata, nella stessa unità (confronto stretto, sul valore esatto). */
  measured: FinanceMeasure;
  threshold: FinanceMeasure;
  /** Periodo misurato; null = fotografia a oggi. */
  period: FinancePeriod | null;
  /** `FEW_CLIENTS`: meno di 3 clienti nell'anno; la dipendenza è reale, ma la quota è alta anche per questo. */
  note: 'FEW_CLIENTS' | null;
  /** Testo in italiano con numero e soglia. */
  message: string;
  /** Elenchi dove guardare. */
  links: FinanceLink[];
}

export interface FinanceNotEvaluated {
  code: FinanceSignalCode;
  reason: FinanceReasonCode;
  message: string;
}

/** Soglie in vigore (valori proposti, da confermare dal proprietario), restituite perché l'interfaccia le mostri. */
export interface FinanceThresholds {
  minimumPaidInstallments: number;
  cashWindowsDays: number[];
  payablesDueSoonDays: number;
  renewalWindowsDays: number[];
  trailingMonths: number;
  signals: {
    OVERDUE_RECEIVABLES_HIGH: { attentionPercent: number; warningPercent: number };
    CLIENT_CONCENTRATION: { attentionPercent: number; warningPercent: number; fewClients: number };
    COSTS_OUTPACING_REVENUE: { attentionPoints: number };
    SLOW_COLLECTION: { attentionDays: number; worseningDays: number };
    NEGATIVE_CASH_OUTLOOK: { windowDays: number };
    REVENUE_DECLINE: { declinePercent: number; months: number };
    PURCHASED_RENEWALS_SOON: { windowDays: number; minimumCount: number };
    OVERDUE_PAYABLES: { minimumCount: number };
    PAYMENTS_NOT_RECORDED: { months: number };
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Risposta
// ---------------------------------------------------------------------------------------------------------------

export interface FinanceDashboardResponse {
  /** Istante del calcolo (ISO 8601 UTC). */
  generatedAt: string;
  /** Oggi a Roma, `AAAA-MM-GG`. */
  today: string;
  /** Anno scelto e anno in corso a Roma. */
  year: number;
  currentYear: number;
  /** Valuta di tutti gli importi. */
  currency: 'EUR';
  trend: FinanceTrend;
  receivables: FinanceReceivables;
  payables: FinancePayables;
  cashOutlook: FinanceCashOutlook;
  /** Provvigioni degli agenti di vendita: da pagare, maturato non ancora pagabile, da restituire, per agente. */
  commissions: FinanceCommissions;
  vatEstimate: FinanceVatEstimate;
  concentration: FinanceConcentration;
  recurring: FinanceRecurring;
  pipeline: FinancePipeline;
  /** Segnali scattati: prima `warning`, poi `attention`; vuoto ⇒ «nessun segnale». */
  signals: FinanceSignal[];
  /** Regole non valutate per dati insufficienti, con il motivo. */
  notEvaluated: FinanceNotEvaluated[];
  /** Regole valutate (scattate o no). Ogni codice è in `evaluated` oppure in `notEvaluated`. */
  evaluated: FinanceSignalCode[];
  thresholds: FinanceThresholds;
}
