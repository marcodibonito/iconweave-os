// Parole del cruscotto dell'amministrazione: motivi dei valori mancanti, segnali, misure e soglie, esclusioni, rimandi,
// periodi. Solo testo e formattazione dei valori dell'API: nessuna somma, differenza, percentuale o stato ricavati qui
// (il segno di un importo si legge, non si calcola). Logica pura, provata in finance-labels.test.ts.
import type {
  FinanceAverageDays,
  FinanceExclusion,
  FinanceLink,
  FinanceMeasure,
  FinancePeriod,
  FinanceRatio,
  FinanceReasonCode,
  FinanceSignal,
  FinanceSignalCode,
  FinanceSignalSeverity,
  FinanceSignalTrigger,
  FinanceThresholds,
  FinanceVatQuarter,
} from '@iconweave/contracts';
import { DEADLINE_KIND } from './accounting-labels';
import { formatSignedAmount, isNegative, isPositive } from './commission-labels';
import { countLabel, formatDate } from './format';

// ——— Numeri ———

const number = (value: number): string => new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(value);

/** Decimale dell'API con il punto ("12.3", "-5.0") con la virgola e il meno tipografico; non numerico ⇒ com'è. */
function decimal(value: string): string {
  const text = value.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return text;
  const negative = text.startsWith('-') && !/^-0+(?:\.0+)?$/.test(text);
  const [integer = '0', fraction] = text.replace(/^-/, '').split('.');
  const grouped = new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(BigInt(integer));
  return `${negative ? '−' : ''}${grouped}${fraction !== undefined ? `,${fraction}` : ''}`;
}

/** Percentuale dell'API ("12.3") come si legge: "12,3%". */
export const formatPercent = (value: string): string => `${decimal(value)}%`;

/** Variazione percentuale con il segno sempre scritto: "+12,3%", "−5,0%", "0,0%". */
export function formatChange(value: string): string {
  const text = decimal(value);
  if (text.startsWith('−')) return `${text}%`;
  return /^0(?:,0+)?$/.test(text) ? `${text}%` : `+${text}%`;
}

/** Giorni interi: "1 giorno", "45 giorni". */
export const formatDays = (days: number): string => countLabel(days, 'giorno', 'giorni');

/** Variazione in giorni con il segno: "+12 giorni", "−3 giorni", "nessuna variazione". */
export function formatDaysChange(days: number): string {
  if (days === 0) return 'nessuna variazione';
  return `${days > 0 ? '+' : '−'}${formatDays(Math.abs(days))}`;
}

/** Importo dell'API con il segno ("−1.234,00 €"). */
export const formatEuro = (amount: string): string => formatSignedAmount(amount, 'EUR');

export { isNegative, isPositive };

// ——— Valori mancanti ———

/** Motivo breve, al posto del numero: mai uno zero o un trattino muto. */
export const REASON_SHORT: Record<FinanceReasonCode, string> = {
  INSUFFICIENT_DATA: 'dati insufficienti',
  NO_DATA: 'nessun dato',
  NON_POSITIVE_BASE: 'non calcolabile: base zero o negativa',
  NO_PREVIOUS_YEAR: "nessun documento nell'anno precedente",
  PAYMENTS_NOT_RECORDED: 'non affidabile: pagamenti non registrati',
  FUTURE_PERIOD: 'anno non ancora cominciato',
};

/** Motivo spiegato, con che cosa fare quando c'è qualcosa da fare. */
export function reasonExplanation(reason: FinanceReasonCode, thresholds?: Pick<FinanceThresholds, 'minimumPaidInstallments' | 'trailingMonths'>): string {
  switch (reason) {
    case 'INSUFFICIENT_DATA':
      return thresholds
        ? `Dati insufficienti: servono almeno ${thresholds.minimumPaidInstallments} rate pagate negli ultimi ${thresholds.trailingMonths} mesi.`
        : 'Dati insufficienti: meno dati della soglia minima dichiarata.';
    case 'NO_DATA':
      return 'Nessun dato su cui misurare.';
    case 'NON_POSITIVE_BASE':
      return 'La base del confronto è zero o negativa: il rapporto non si calcola.';
    case 'NO_PREVIOUS_YEAR':
      return "Nessun documento nell'anno precedente: manca il termine di confronto.";
    case 'PAYMENTS_NOT_RECORDED':
      return 'Ci sono rate scadute ma nessun pagamento registrato di recente: i dati non sono affidabili. Registra gli incassi in Fatture in Cloud e importa di nuovo.';
    case 'FUTURE_PERIOD':
      return "L'anno scelto non è ancora cominciato.";
  }
}

export interface RatioText {
  text: string;
  /** Il valore manca: il testo è il motivo. */
  missing: boolean;
}

/** Quota o variazione dell'API; null ⇒ il motivo in parole. */
export function ratioText(ratio: FinanceRatio, kind: 'share' | 'change' = 'share'): RatioText {
  if (ratio.value === null) return { text: REASON_SHORT[ratio.reason ?? 'INSUFFICIENT_DATA'], missing: true };
  return { text: kind === 'change' ? formatChange(ratio.value) : formatPercent(ratio.value), missing: false };
}

/** Tempo medio dell'API (giorni interi); null ⇒ il motivo, con quante rate pagate ci sono sul minimo richiesto. */
export function averageDaysText(average: FinanceAverageDays): RatioText {
  if (average.value === null) {
    const reason = REASON_SHORT[average.reason ?? 'INSUFFICIENT_DATA'];
    const counted = average.reason === 'INSUFFICIENT_DATA' ? ` (${countLabel(average.installments, 'rata pagata', 'rate pagate')}, ne servono ${average.minimumInstallments})` : '';
    return { text: `${reason}${counted}`, missing: true };
  }
  return { text: formatDays(average.value), missing: false };
}

// ——— Periodi ———

/** "dal 1 gen 2026 al 14 nov 2026"; null ⇒ "situazione a oggi". */
export function periodText(period: FinancePeriod | null): string {
  if (period === null) return 'situazione a oggi';
  if (period.from === period.to) return `il ${formatDate(period.from)}`;
  return `dal ${formatDate(period.from)} al ${formatDate(period.to)}`;
}

export const MONTH_SHORT = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'] as const;
export const MONTH_LONG = [
  'gennaio',
  'febbraio',
  'marzo',
  'aprile',
  'maggio',
  'giugno',
  'luglio',
  'agosto',
  'settembre',
  'ottobre',
  'novembre',
  'dicembre',
] as const;

/** "gen–nov 2026" per il periodo confrontabile (`throughMonth` dall'API); "gennaio 2026" se è un mese solo. */
export function comparableLabel(year: number, throughMonth: number): string {
  if (throughMonth <= 1) return `gennaio ${year}`;
  if (throughMonth >= 12) return `tutto il ${year}`;
  return `gen–${MONTH_SHORT[throughMonth - 1] ?? ''} ${year}`;
}

// ——— Segnali ———

export const SIGNAL_TITLE: Record<FinanceSignalCode, string> = {
  OVERDUE_RECEIVABLES_HIGH: 'Scaduto da incassare alto',
  CLIENT_CONCENTRATION: 'Dipendenza da un cliente',
  COSTS_OUTPACING_REVENUE: 'Costi che crescono più dei ricavi',
  SLOW_COLLECTION: 'Incassi lenti',
  NEGATIVE_CASH_OUTLOOK: 'Cassa attesa negativa',
  REVENUE_DECLINE: 'Ricavi in calo',
  PURCHASED_RENEWALS_SOON: 'Rinnovi di abbonamenti acquistati in arrivo',
  OVERDUE_PAYABLES: 'Debiti scaduti',
  PAYMENTS_NOT_RECORDED: 'Incassi non registrati',
};

/** Gravità in parole: il colore accompagna l'etichetta e l'icona, non le sostituisce. */
export const SEVERITY: Record<FinanceSignalSeverity, { label: string; tone: 'danger' | 'orange' }> = {
  warning: { label: 'Allarme', tone: 'danger' },
  attention: { label: 'Attenzione', tone: 'orange' },
};

/** Che cosa misura il numero, per scriverlo accanto alla soglia. */
export const MEASURE_LABEL: Record<FinanceSignalTrigger, string> = {
  OVERDUE_SHARE: 'scaduto',
  TOP_CLIENT_SHARE: 'primo cliente',
  GROWTH_GAP: 'costi oltre i ricavi',
  AVERAGE_DAYS: 'tempo medio di incasso',
  WORSENING_DAYS: 'peggioramento',
  NEGATIVE_BALANCE: 'saldo atteso',
  REVENUE_CHANGE: 'variazione dei ricavi',
  RENEWALS_COUNT: 'rinnovi',
  TAX_PAYMENTS_OVERDUE: 'F24 scaduti',
  SUPPLIER_OVERDUE: 'scaduto verso fornitori',
  NO_PAID_INSTALLMENTS: 'rate emesse scadute',
};

/** Misura dell'API come si legge, nella sua unità. */
export function measureText(measure: FinanceMeasure): string {
  switch (measure.unit) {
    case 'percent':
      return formatPercent(measure.value);
    case 'points':
      return `${decimal(measure.value)} punti`;
    case 'amount':
      return formatSignedAmount(measure.value, measure.currency);
    case 'days':
      return formatDays(measure.value);
    case 'count':
      return number(measure.value);
  }
}

/** "scaduto 62,5% · soglia 20,0%": valore misurato e soglia affiancati, come arrivano dall'API. */
export function signalMeasureLine(signal: Pick<FinanceSignal, 'trigger' | 'measured' | 'threshold'>): { measured: string; threshold: string } {
  return { measured: `${MEASURE_LABEL[signal.trigger]} ${measureText(signal.measured)}`, threshold: `soglia ${measureText(signal.threshold)}` };
}

/** Nota dell'API su un segnale, in parole. */
export const SIGNAL_NOTE: Record<NonNullable<FinanceSignal['note']>, string> = {
  FEW_CLIENTS: "Nell'anno ci sono pochi clienti: la dipendenza è reale, ma la quota è alta anche per questo.",
};

// ——— Soglie ———

export interface ThresholdRow {
  key: string;
  rule: string;
  value: string;
}

/** Soglie in uso, in parole, dalla risposta dell'API (valori proposti, da confermare). */
export function thresholdRows(thresholds: FinanceThresholds): ThresholdRow[] {
  const s = thresholds.signals;
  const days = (list: number[]) => `${list.join(', ')} giorni`;
  return [
    {
      key: 'OVERDUE_RECEIVABLES_HIGH',
      rule: SIGNAL_TITLE.OVERDUE_RECEIVABLES_HIGH,
      value: `scaduto oltre il ${s.OVERDUE_RECEIVABLES_HIGH.attentionPercent}% del da incassare (attenzione), oltre il ${s.OVERDUE_RECEIVABLES_HIGH.warningPercent}% (allarme)`,
    },
    {
      key: 'CLIENT_CONCENTRATION',
      rule: SIGNAL_TITLE.CLIENT_CONCENTRATION,
      value: `primo cliente oltre il ${s.CLIENT_CONCENTRATION.attentionPercent}% dei ricavi dell'anno (attenzione), oltre il ${s.CLIENT_CONCENTRATION.warningPercent}% (allarme); nota se i clienti sono meno di ${s.CLIENT_CONCENTRATION.fewClients}`,
    },
    {
      key: 'COSTS_OUTPACING_REVENUE',
      rule: SIGNAL_TITLE.COSTS_OUTPACING_REVENUE,
      value: `crescita dei costi oltre quella dei ricavi di più di ${s.COSTS_OUTPACING_REVENUE.attentionPoints} punti percentuali, sullo stesso periodo dell'anno prima`,
    },
    {
      key: 'SLOW_COLLECTION',
      rule: SIGNAL_TITLE.SLOW_COLLECTION,
      value: `tempo medio di incasso oltre ${formatDays(s.SLOW_COLLECTION.attentionDays)}, oppure peggiorato di più di ${formatDays(s.SLOW_COLLECTION.worseningDays)}`,
    },
    {
      key: 'NEGATIVE_CASH_OUTLOOK',
      rule: SIGNAL_TITLE.NEGATIVE_CASH_OUTLOOK,
      value: `uscite attese maggiori delle entrate attese nei prossimi ${formatDays(s.NEGATIVE_CASH_OUTLOOK.windowDays)} (allarme)`,
    },
    {
      key: 'REVENUE_DECLINE',
      rule: SIGNAL_TITLE.REVENUE_DECLINE,
      value: `ricavi degli ultimi ${s.REVENUE_DECLINE.months} mesi conclusi in calo di più del ${s.REVENUE_DECLINE.declinePercent}% sugli stessi mesi dell'anno prima`,
    },
    {
      key: 'PURCHASED_RENEWALS_SOON',
      rule: SIGNAL_TITLE.PURCHASED_RENEWALS_SOON,
      value: `almeno ${countLabel(s.PURCHASED_RENEWALS_SOON.minimumCount, 'rinnovo', 'rinnovi')} di abbonamenti acquistati entro ${formatDays(s.PURCHASED_RENEWALS_SOON.windowDays)}`,
    },
    {
      key: 'OVERDUE_PAYABLES',
      rule: SIGNAL_TITLE.OVERDUE_PAYABLES,
      value: `almeno ${countLabel(s.OVERDUE_PAYABLES.minimumCount, 'F24 scaduto', 'F24 scaduti')} e non pagati (allarme); altrimenti rate di fornitori scadute (attenzione)`,
    },
    {
      key: 'PAYMENTS_NOT_RECORDED',
      rule: SIGNAL_TITLE.PAYMENTS_NOT_RECORDED,
      value: `rate emesse scadute ma nessuna rata emessa pagata negli ultimi ${s.PAYMENTS_NOT_RECORDED.months} mesi`,
    },
    {
      key: 'minimumPaidInstallments',
      rule: 'Tempi medi di incasso e pagamento',
      value: `calcolati con almeno ${countLabel(thresholds.minimumPaidInstallments, 'rata pagata', 'rate pagate')} negli ultimi ${thresholds.trailingMonths} mesi`,
    },
    { key: 'cashWindowsDays', rule: 'Finestre della cassa attesa', value: days(thresholds.cashWindowsDays) },
    { key: 'payablesDueSoonDays', rule: 'Debiti «in scadenza»', value: `entro ${formatDays(thresholds.payablesDueSoonDays)}` },
    { key: 'renewalWindowsDays', rule: 'Finestre dei rinnovi', value: days(thresholds.renewalWindowsDays) },
  ];
}

// ——— Base di calcolo ———

/** Che cosa contano i record di un blocco. */
export type CountedNoun = 'documents' | 'installments' | 'records' | 'subscriptions' | 'opportunities' | 'commissionRows';

const COUNTED: Record<CountedNoun, [string, string]> = {
  documents: ['documento', 'documenti'],
  installments: ['rata', 'rate'],
  records: ['record', 'record'],
  subscriptions: ['abbonamento', 'abbonamenti'],
  opportunities: ['trattativa', 'trattative'],
  commissionRows: ['riga di maturato', 'righe di maturato'],
};

/** "Contati 42 documenti, di cui 2 non più presenti in Fatture in Cloud." */
export function countedText(counted: number, missingDocuments: number, noun: CountedNoun): string {
  const [one, many] = COUNTED[noun];
  const missing = missingDocuments > 0 ? `, di cui ${countLabel(missingDocuments, 'non più presente', 'non più presenti')} in Fatture in Cloud` : '';
  return `Contati: ${countLabel(counted, one, many)}${missing}.`;
}

/** Un'esclusione in parole. */
export function exclusionText(exclusion: FinanceExclusion): string {
  const n = exclusion.count;
  switch (exclusion.code) {
    case 'OTHER_CURRENCY':
      return `${countLabel(n, 'record', 'record')} in ${exclusion.currency ?? 'altra valuta'}: contati a parte, mai sommati, nessuna conversione`;
    case 'NO_VALID_INSTALLMENTS':
      return `${countLabel(n, 'documento', 'documenti')} senza rate (nessuna scadenza: fuori da scaduto e finestre)${exclusion.amount !== null ? `, ${formatEuro(exclusion.amount)} lordi` : ''}`;
    case 'TAX_PAYMENT_TO_COMPLETE':
      return `${countLabel(n, 'F24 da compilare', 'F24 da compilare')} (bozza senza importo o senza scadenza): non sommati`;
    case 'NO_ESTIMATED_VALUE':
      return `${countLabel(n, 'trattativa', 'trattative')} senza valore stimato: contate, non sommate`;
    case 'RENEWAL_DATE_PASSED':
      return `${countLabel(n, 'abbonamento attivo', 'abbonamenti attivi')} con la data di rinnovo già passata (rinnovo da registrare): fuori dalle finestre dei rinnovi`;
    case 'CREDIT_NOTES':
      return `${countLabel(n, 'rata di nota di credito', 'rate di note di credito')}: escluse dai tempi medi`;
  }
}

// ——— Rimandi ———

const INVOICE_STATUS_WORDS: Record<string, { issued: string; received: string }> = {
  unpaid: { issued: 'da incassare', received: 'da pagare' },
  partial: { issued: 'incassate in parte', received: 'pagate in parte' },
  paid: { issued: 'incassate', received: 'pagate' },
  reversed: { issued: 'stornate', received: 'stornate' },
};

const DEADLINE_VIEW_WORDS: Record<string, string> = {
  open: 'aperte',
  upcoming: 'in arrivo',
  due_soon: 'in scadenza',
  overdue: 'scadute',
  closed: 'chiuse',
  cancelled: 'annullate',
  all: 'tutte',
};

const SUBSCRIPTION_STATUS_WORDS: Record<string, string> = { active: 'attivi', suspended: 'sospesi', cancelled: 'disdetti' };
const TAX_STATUS_WORDS: Record<string, string> = { draft: 'in bozza', to_pay: 'da pagare', paid: 'pagati', cancelled: 'annullati' };
const COMMISSION_STATUS_WORDS: Record<string, string> = { accrued: 'maturate', payable: 'liquidabili', paid: 'pagate' };
const STAGE_WORDS: Record<string, string> = { open: 'aperte', proposal: 'con offerta', won: 'vinte', lost: 'perse' };
const LEAD_WORDS: Record<string, string> = { new: 'nuovi', qualifying: 'in qualifica', qualified: 'qualificati', discarded: 'scartati', converted: 'convertiti' };

/** Nome dell'elenco a cui porta un rimando, in parole: "Scadenze scadute · Incasso fattura". */
export function linkLabel(link: FinanceLink): string {
  const q = link.query;
  const span = q.from && q.to ? ` ${periodText({ from: q.from, to: q.to })}` : '';
  switch (link.list) {
    case 'invoices': {
      const received = q.direction === 'received';
      const status = q.paymentStatus ? INVOICE_STATUS_WORDS[q.paymentStatus]?.[received ? 'received' : 'issued'] : undefined;
      return `Fatture ${received ? 'ricevute' : 'emesse'}${status ? ` ${status}` : ''}${span}`;
    }
    case 'invoice_monthly_summary':
      return `Fatture ${q.direction === 'received' ? 'ricevute' : 'emesse'} per mese${q.year ? `, ${q.year}` : ''}`;
    case 'deadlines': {
      const view = q.view ? DEADLINE_VIEW_WORDS[q.view] : undefined;
      const kind = q.kind ? DEADLINE_KIND[q.kind as keyof typeof DEADLINE_KIND] : undefined;
      return `Scadenze${view ? ` ${view}` : ''}${kind ? ` · ${kind}` : ''}${span}`;
    }
    case 'subscriptions':
      return `Abbonamenti ${q.direction === 'purchased' ? 'acquistati' : 'venduti'}${q.status ? ` ${SUBSCRIPTION_STATUS_WORDS[q.status] ?? q.status}` : ''}`;
    case 'tax_payments':
      return `F24${q.status ? ` ${TAX_STATUS_WORDS[q.status] ?? q.status}` : ''}`;
    case 'commissions':
      return `Provvigioni${q.status ? ` ${COMMISSION_STATUS_WORDS[q.status] ?? q.status}` : ''}${q.supplierId ? ' dell’agente' : ''}`;
    case 'commission_reviews':
      return q.status === 'open' ? 'Note di credito da esaminare' : 'Esami delle note di credito';
    case 'commission_payments':
      return 'Pagamenti agli agenti';
    case 'opportunities':
      return `Trattative${q.stage ? ` ${STAGE_WORDS[q.stage] ?? q.stage}` : ''}`;
    case 'leads':
      return `Lead${q.status ? ` ${LEAD_WORDS[q.status] ?? q.status}` : ''}`;
    default:
      return 'Elenco';
  }
}

// ——— IVA ———

export const QUARTER_STATUS: Record<FinanceVatQuarter['status'], { label: string; tone: 'neutral' | 'orange' | 'accent' }> = {
  closed: { label: 'Chiuso', tone: 'neutral' },
  partial: { label: 'In corso', tone: 'orange' },
  future: { label: 'Futuro', tone: 'accent' },
};

/** Saldo stimato dell'IVA in parole, dal segno dell'API: positivo a debito, negativo a credito. */
export function vatBalanceWord(balance: string): string {
  if (isPositive(balance)) return 'a debito';
  if (isNegative(balance)) return 'a credito';
  return 'in pari';
}
