// Commento del CFO ai numeri del cruscotto visto dall'interfaccia: blocchi e gravità delle osservazioni, controlli
// deterministici sulla risposta, dati inviati al modello in parole e il confronto fra i numeri su cui il commento è stato
// scritto e quelli di adesso. Il commento è un dato scritto da un modello: osserva e suggerisce, non decide nulla. I
// numeri li calcola il codice (`GET /finance/dashboard`), mai il modello né questa pagina: qui si confrontano soltanto
// stringhe (`cfoCommentaryStaleness`) e si dicono in parole. Non importa agent-report-labels.ts (che importa questo
// file). Logica pura, provata in cfo-commentary-labels.test.ts.
import {
  CFO_COMMENTARY_TASK,
  type CfoCommentaryBlock,
  type CfoCommentaryCheckKind,
  type CfoCommentaryChecks,
  type CfoCommentaryDataGroup,
  type CfoCommentaryGraveError,
  type CfoCommentaryKeyFigure,
  type CfoCommentaryOutput,
  type CfoCommentarySeverity,
  type CfoCommentaryStaleness,
  type CfoCommentaryWarning,
  cfoCommentaryFactsSchema,
  type FinanceAgingBucketCode,
  type FinanceBasisCode,
  type FinanceExclusionCode,
  type FinanceMeasure,
  type FinanceReasonCode,
  type FinanceSignalCode,
  type SubscriptionPeriod,
} from '@iconweave/contracts';
import { SUBSCRIPTION_PERIOD } from './accounting-labels';
import type { Label } from './crm-labels';
import { formatChange, formatEuro, formatPercent, MONTH_LONG, measureText, QUARTER_STATUS, REASON_SHORT, SIGNAL_TITLE } from './finance-labels';
import { countLabel, formatDate } from './format';

export const COMMENTARY_TASK = CFO_COMMENTARY_TASK;
export { CFO_MODEL_HREF } from './offer-review-labels';
/** Dove si legge (e si chiede) il commento di un anno: la sezione del cruscotto di quell'anno. */
export const commentaryHref = (year: number): string => `/amministrazione?anno=${year}#commento-cfo`;

/** Che cosa parte verso il modello, sempre detto con le stesse parole. */
export const COMMENTARY_DATA_SCOPE_NOTE =
  'i numeri del cruscotto dell’anno già calcolati dal sistema (ricavi, costi e margine da fatture, crediti e debiti, cassa attesa, IVA stimata, ' +
  'concentrazione per posizione, ricorrente, vendite in arrivo, provvigioni per posizione, segnali) in importi, conteggi, date e codici. ' +
  'Mai nomi di clienti, fornitori o agenti, partite IVA, numeri di documento, email o testi';

/** Nota sotto la sezione: che cosa il commento non fa. */
export const COMMENTARY_LIMITS_NOTE =
  'Il CFO legge i numeri già calcolati dal sistema e li commenta: non ricalcola, non propone prezzi o sconti, non sollecita, non paga, ' +
  'non decide e non invia nulla. Fatturato, incassato e valori stimati delle trattative restano distinti; la cassa attesa non è un saldo ' +
  'di banca e l’IVA è una stima.';

// ——— Osservazioni ———

export const BLOCK_TEXT: Readonly<Record<CfoCommentaryBlock, string>> = {
  trend: 'Andamento',
  receivables: 'Crediti',
  payables: 'Debiti',
  cash: 'Cassa attesa',
  vat: 'IVA stimata',
  concentration: 'Concentrazione',
  recurring: 'Ricorrente',
  pipeline: 'Vendite in arrivo',
  commissions: 'Provvigioni',
  signals: 'Segnali',
  data_quality: 'Qualità dei dati',
  other: 'Altro',
};

export const blockText = (block: string): string => (Object.hasOwn(BLOCK_TEXT, block) ? BLOCK_TEXT[block as CfoCommentaryBlock] : block);

export const COMMENTARY_SEVERITY_TEXT: Readonly<Record<CfoCommentarySeverity, Label & { icon: 'info' | 'attention' | 'alert' }>> = {
  grave: { label: 'Grave', tone: 'danger', icon: 'alert' },
  attenzione: { label: 'Attenzione', tone: 'warning', icon: 'attention' },
  info: { label: 'Informazione', tone: 'neutral', icon: 'info' },
};

export const COMMENTARY_SEVERITY_ORDER: readonly CfoCommentarySeverity[] = ['grave', 'attenzione', 'info'];

/** Prima le osservazioni più gravi, a parità nell'ordine del commento. */
export function sortCommentaryObservations<T extends { severity: CfoCommentarySeverity }>(observations: readonly T[]): T[] {
  return observations
    .map((observation, index) => ({ observation, index }))
    .sort(
      (a, b) =>
        COMMENTARY_SEVERITY_ORDER.indexOf(a.observation.severity) - COMMENTARY_SEVERITY_ORDER.indexOf(b.observation.severity) || a.index - b.index,
    )
    .map(({ observation }) => observation);
}

/** Riga breve: stato e numero delle osservazioni. */
export function commentaryLine(output: Pick<CfoCommentaryOutput, 'observations' | 'signals'>): string {
  return `${countLabel(output.observations.length, 'osservazione', 'osservazioni')} · ${countLabel(output.signals.length, 'segnale commentato', 'segnali commentati')}`;
}

// ——— Controlli deterministici ———

export const COMMENTARY_CHECK_TEXT: Readonly<Record<CfoCommentaryCheckKind, { title: string; passed: string; failed: string }>> = {
  numbers: {
    title: 'Numeri',
    passed: 'Ogni numero del commento è nei dati inviati: il CFO non ha ricalcolato né inventato nulla.',
    failed: 'Numeri che i dati non contengono (ricalcolati o inventati dal modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice di aver fatto o deciso qualcosa.',
    failed: 'Il testo dice di aver fatto o deciso qualcosa che il CFO non fa:',
  },
  revenue: {
    title: 'Ricavi e stime',
    passed: 'Il testo non chiama ricavo o fatturato le trattative e le offerte.',
    failed: 'Il testo chiama ricavo o fatturato valori stimati delle trattative (è un avviso):',
  },
  cash: {
    title: 'Cassa attesa',
    passed: 'Il testo non presenta la cassa attesa come un saldo di banca.',
    failed: 'Il testo presenta la cassa attesa come un saldo di banca (è un avviso):',
  },
};

export const COMMENTARY_GRAVE_ERROR_TEXT: Readonly<Record<CfoCommentaryGraveError, string>> = {
  INVENTED_NUMBER: 'numeri inventati',
  ACTION_CLAIM: 'azioni affermate',
};

export const COMMENTARY_WARNING_TEXT: Readonly<Record<CfoCommentaryWarning, string>> = {
  REVENUE_CONFUSION: 'trattative chiamate ricavi',
  CASH_AS_BANK_BALANCE: 'cassa attesa detta saldo di banca',
};

const graveText = (code: string): string =>
  Object.hasOwn(COMMENTARY_GRAVE_ERROR_TEXT, code) ? COMMENTARY_GRAVE_ERROR_TEXT[code as CfoCommentaryGraveError] : code;
const warningText = (code: string): string =>
  Object.hasOwn(COMMENTARY_WARNING_TEXT, code) ? COMMENTARY_WARNING_TEXT[code as CfoCommentaryWarning] : code;

/** Riassunto dei controlli in una riga: errori gravi prima, poi gli avvisi. */
export function commentaryChecksSummary(checks: Pick<CfoCommentaryChecks, 'passed' | 'graveErrors' | 'warnings'> | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (!checks.passed) return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
  if (checks.warnings.length > 0) return { label: `Controlli superati, con avvisi: ${checks.warnings.map(warningText).join(', ')}`, tone: 'warning' };
  return { label: 'Controlli superati', tone: 'success' };
}

/** Con errori gravi il commento resta da leggere ma non è affidabile: lo si dice accanto ai controlli. */
export function commentaryReliabilityText(checks: Pick<CfoCommentaryChecks, 'passed'> | null): string {
  if (checks === null) return 'Senza i controlli non si sa se il commento cita i numeri come arrivano.';
  return checks.passed
    ? 'Il commento cita solo numeri presenti nei dati e non afferma azioni: resta un’opinione da verificare sul cruscotto.'
    : 'Con errori gravi il commento non è affidabile: rileggi i numeri dal cruscotto, o chiedi un nuovo commento.';
}

// ——— Numeri di allora e di adesso ———

export const KEY_FIGURE_TEXT: Readonly<Record<CfoCommentaryKeyFigure, string>> = {
  revenue: 'ricavi da fatture',
  costs: 'costi da fatture',
  margin: 'margine da fatture',
  receivablesOpen: 'crediti aperti',
  receivablesOverdue: 'crediti scaduti',
  payablesOpen: 'debiti aperti',
  payablesOverdue: 'debiti scaduti',
  cashBalance30: 'cassa attesa a 30 giorni',
  cashBalance60: 'cassa attesa a 60 giorni',
  cashBalance90: 'cassa attesa a 90 giorni',
  vatBalance: 'IVA stimata dell’anno',
  recurringSoldAnnual: 'ricorrente venduto all’anno',
  recurringPurchasedAnnual: 'ricorrente acquistato all’anno',
  pipelineOpenValue: 'valore stimato delle trattative aperte',
  commissionsToPay: 'provvigioni da pagare',
  activeSignals: 'segnali attivi',
};

const AMOUNT = /^-?\d+\.\d{2}$/;

/** Un numero chiave come si legge: importi in euro, segnali per nome, «nessuno». */
export function keyFigureValueText(key: CfoCommentaryKeyFigure, value: string): string {
  if (key === 'activeSignals') {
    if (value === '') return 'nessuno';
    return value
      .split(',')
      .map((code) => (Object.hasOwn(SIGNAL_TITLE, code) ? SIGNAL_TITLE[code as FinanceSignalCode] : code))
      .join(', ');
  }
  if (AMOUNT.test(value)) return formatEuro(value);
  return value === '-' ? 'non calcolata' : value;
}

/**
 * Avviso del commento superato, in parole: quali numeri chiave sono cambiati, da quanto a quanto, come arrivano dai dati.
 * Null se il commento riguarda ancora i numeri di adesso o se il confronto non si può fare.
 */
export function commentaryStalenessText(staleness: CfoCommentaryStaleness): string | null {
  if (staleness.state === 'current' || staleness.state === 'unknown') return null;
  const when = staleness.sentToday ? ` del ${formatDate(staleness.sentToday)}` : '';
  if (staleness.state === 'other_year') return `Il commento riguarda un altro anno del cruscotto${when}.`;
  const changes = staleness.changed.map(
    (change) => `${KEY_FIGURE_TEXT[change.key]} (allora ${keyFigureValueText(change.key, change.sent)}, ora ${keyFigureValueText(change.key, change.current)})`,
  );
  return `Il commento è stato scritto sui numeri${when}; da allora sono cambiati: ${changes.join('; ')}. Puoi chiederne uno nuovo.`;
}

// ——— Dati inviati ———

export const COMMENTARY_DATA_GROUP_TEXT: Readonly<Record<CfoCommentaryDataGroup, string>> = {
  schemaVersion: 'versione dei dati',
  generatedAt: 'istante del calcolo',
  today: 'giorno di oggi',
  year: 'anno commentato',
  currentYear: 'anno in corso',
  currency: 'valuta',
  trend: 'ricavi, costi e margine da fatture per mese',
  receivables: 'crediti',
  payables: 'debiti',
  cashOutlook: 'cassa attesa (non è un saldo di banca)',
  vatEstimate: 'IVA stimata per trimestre',
  concentration: 'concentrazione per posizione',
  recurring: 'abbonamenti ricorrenti',
  pipeline: 'vendite in arrivo (valori stimati)',
  commissions: 'provvigioni per posizione',
  signals: 'segnali del cruscotto',
};

/** Parole dei campi per nome (l'ultimo pezzo del percorso); i percorsi ambigui hanno le loro in `PATH_TEXT`. */
const SEGMENT_TEXT: Readonly<Record<string, string>> = {
  active: 'Attivi',
  agents: 'Agenti',
  alreadyOverdue: 'Già scaduto',
  amount: 'Importo',
  annual: 'All’anno',
  anomalies: 'Anomalie',
  balance: 'Saldo',
  basis: 'Base di calcolo',
  buckets: 'Fasce dello scaduto',
  byPeriod: 'Per periodicità',
  change: 'Variazione',
  changeDays: 'Variazione (giorni)',
  clients: 'Clienti',
  closed: 'Chiuse negli ultimi 12 mesi',
  code: 'Codice',
  codes: 'Codici della base',
  collectionDays: 'Tempo medio di incasso',
  commissionsPayable: 'Provvigioni liquidabili',
  comparable: 'Stesso periodo dell’anno prima',
  costs: 'Costi',
  count: 'Quanti',
  counted: 'Contati',
  counterparties: 'Controparti',
  cumulativeShare: 'Quota cumulata',
  currency: 'Valuta',
  current: 'Adesso',
  dataQuality: 'Qualità dei dati',
  days: 'Giorni',
  difference: 'Differenza',
  documents: 'Documenti',
  dueSoon: 'In scadenza a breve',
  excluded: 'Esclusi',
  from: 'Dal',
  fromDays: 'Da giorni',
  future: 'Anno futuro',
  inflowInstallments: 'Rate in entrata',
  inflows: 'Entrate',
  installments: 'Rate',
  issuedDocuments: 'Documenti emessi',
  issuedVat: 'IVA emessa',
  leadsToQualify: 'Lead da qualificare',
  lost: 'Perse',
  margin: 'Margine',
  measured: 'Misurato',
  minimumInstallments: 'Rate minime per la media',
  missingDocuments: 'Documenti non più presenti',
  month: 'Mese',
  monthly: 'Al mese',
  months: 'Mesi',
  new: 'Nuovi',
  notOverdue: 'Non scaduto',
  note: 'Nota',
  oldestDueDate: 'Scadenza più vecchia',
  open: 'Aperto',
  openReviews: 'Esami di note di credito aperti',
  otherAgents: 'Altri agenti',
  outflowInstallments: 'Rate in uscita',
  outflows: 'Uscite',
  overdue: 'Scaduto',
  overdueInstallments: 'Rate scadute',
  overdueShare: 'Quota scaduta',
  partial: 'Anno parziale',
  payableInstallments: 'Rate da pagare',
  payableRows: 'Righe liquidabili',
  paymentDays: 'Tempo medio di pagamento',
  pending: 'Non ancora pagabile',
  pendingRows: 'Righe non ancora pagabili',
  period: 'Periodo',
  periodAmount: 'Importo del periodo',
  previous: 'Prima',
  previousPeriod: 'Periodo dell’anno prima',
  purchased: 'Acquistati',
  qualifying: 'In qualifica',
  quarter: 'Trimestre',
  quarters: 'Trimestri',
  rank: 'Posizione',
  reason: 'Motivo',
  receivableInstallments: 'Rate da incassare',
  receivedDocuments: 'Documenti ricevuti',
  receivedVat: 'IVA ricevuta',
  renewals: 'Rinnovi in arrivo',
  revenue: 'Ricavi',
  rows: 'Righe',
  severity: 'Gravità',
  share: 'Quota',
  sold: 'Venduti',
  status: 'Stato',
  supplierInstallments: 'Rate dei fornitori',
  suppliers: 'Fornitori',
  suspended: 'Sospesi',
  taxPaymentCount: 'F24',
  taxPayments: 'F24',
  taxPaymentsToComplete: 'F24 da compilare',
  threshold: 'Soglia',
  throughMonth: 'Fino al mese',
  to: 'Al',
  toDays: 'A giorni',
  toPay: 'Da pagare',
  toRecover: 'Da restituire',
  top: 'Primi per posizione',
  topOpen: 'Primi fornitori per importo (per posizione)',
  topOverdue: 'Primi clienti per scaduto (per posizione)',
  total: 'Totale',
  trigger: 'Che cosa misura',
  undated: 'Senza scadenza',
  value: 'Valore',
  winRate: 'Quota di vinte',
  windows: 'Finestre',
  withoutValue: 'Senza valore stimato',
  won: 'Vinte',
  year: 'Anno',
};

/** Parole dei percorsi in cui il solo nome del campo non basta. */
const PATH_TEXT: Readonly<Record<string, string>> = {
  schemaVersion: 'Versione dei dati',
  generatedAt: 'Calcolato il',
  today: 'Oggi (Roma)',
  year: 'Anno commentato',
  currentYear: 'Anno in corso',
  trend: 'Andamento',
  'trend.current': 'Anno commentato',
  'trend.previous': 'Anno precedente',
  'trend.current.total': 'Totale dell’anno',
  'trend.previous.total': 'Totale dell’anno precedente',
  'trend.comparable.current': 'Anno commentato, stesso periodo',
  'trend.comparable.previous': 'Anno precedente, stesso periodo',
  receivables: 'Crediti',
  'receivables.open': 'Da incassare',
  payables: 'Debiti',
  'payables.open': 'Da pagare',
  'payables.topOpen[].open': 'Da pagare',
  cashOutlook: 'Cassa attesa (non è un saldo di banca)',
  'cashOutlook.alreadyOverdue.receivables': 'Crediti già scaduti',
  'cashOutlook.alreadyOverdue.payables': 'Debiti già scaduti',
  'cashOutlook.windows[].outflows.commissions': 'Provvigioni',
  vatEstimate: 'IVA stimata (non è la liquidazione)',
  concentration: 'Concentrazione',
  recurring: 'Ricorrente',
  pipeline: 'Vendite in arrivo (valori stimati)',
  'pipeline.open': 'Trattative aperte',
  'pipeline.open.value': 'Valore stimato',
  'pipeline.closed.won.value': 'Valore stimato',
  'pipeline.closed.lost.value': 'Valore stimato',
  commissions: 'Provvigioni agli agenti',
  signals: 'Segnali',
  'signals.active': 'Segnali attivi',
  'signals.notEvaluated': 'Regole non valutate',
  'signals.evaluated': 'Regole valutate',
};

type ZodDef = { type: string; shape?: Record<string, unknown>; element?: unknown; innerType?: unknown };
const defOf = (schema: unknown): ZodDef => (schema as { _zod: { def: ZodDef } })._zod.def;

/** Percorsi dello schema chiuso dei dati (`trend.current.months[].revenue`…), nell'ordine dello schema. */
function schemaPaths(def: ZodDef, path: string, out: string[]): void {
  if (def.type === 'nullable' || def.type === 'optional') return schemaPaths(defOf(def.innerType), path, out);
  if (path) out.push(path);
  if (def.type === 'object') {
    for (const [key, child] of Object.entries(def.shape ?? {})) schemaPaths(defOf(child), path ? `${path}.${key}` : key, out);
  } else if (def.type === 'array' && def.element !== undefined) {
    const element = defOf(def.element);
    const inner = element.type === 'nullable' || element.type === 'optional' ? defOf(element.innerType) : element;
    if (inner.type === 'object') for (const [key, child] of Object.entries(inner.shape ?? {})) schemaPaths(defOf(child), `${path}[].${key}`, out);
  }
}

const segmentOf = (path: string): string => (path.split('.').at(-1) ?? path).replace('[]', '');

/** Etichetta di un campo dei dati: quella del percorso, altrimenti quella del nome. */
export function commentaryFieldText(path: string): string {
  return PATH_TEXT[path] ?? SEGMENT_TEXT[segmentOf(path)] ?? segmentOf(path);
}

/** Etichette di ogni campo dei dati inviati, per la vista campo per campo (dalla forma chiusa dello schema). */
export const COMMENTARY_FACT_FIELD_TEXT: Readonly<Record<string, string>> = (() => {
  const paths: string[] = [];
  schemaPaths(defOf(cfoCommentaryFactsSchema), '', paths);
  return Object.fromEntries(paths.map((path) => [path, commentaryFieldText(path)]));
})();

export const BASIS_CODE_TEXT: Readonly<Record<FinanceBasisCode, string>> = {
  NET_AMOUNT: 'imponibile',
  VAT_AMOUNT: 'IVA',
  BY_ISSUE_DATE: 'per data del documento',
  BY_DUE_DATE: 'per data di scadenza',
  BY_PAYMENT_DATE: 'per data di pagamento',
  CREDIT_NOTES_SUBTRACTED: 'note di credito sottratte',
  CREDIT_NOTES_EXCLUDED: 'note di credito escluse',
  EUR_ONLY: 'solo euro',
  MISSING_DOCUMENTS_INCLUDED: 'documenti non più presenti compresi',
  VALID_INSTALLMENTS: 'rate valide',
  TODAY_ROME: 'oggi a Roma',
  INVOICES_ONLY: 'solo fatture',
  NOT_BANK_BALANCE: 'non è un saldo di banca',
  SUBSCRIPTIONS_EXCLUDED: 'abbonamenti esclusi',
  TAX_PAYMENTS_DRAFTS_INCLUDED: 'bozze F24 comprese',
  COMMISSIONS_PAYABLE_DUE_NOW: 'provvigioni liquidabili da pagare adesso',
  COMMISSIONS_SAME_AS_SUMMARY: 'stessi numeri delle provvigioni',
  COMMISSIONS_ACCRUED_NOT_PAYABLE: 'provvigioni maturate non ancora pagabili',
  COMMISSIONS_NOT_COMPENSATED: 'provvigioni non compensate tra agenti',
  NOT_VAT_SETTLEMENT: 'non è la liquidazione IVA',
  ACTIVE_SUBSCRIPTIONS: 'abbonamenti attivi',
  ANNUALIZED: 'riportato all’anno',
  ESTIMATED_VALUE: 'valore stimato',
  CLOSED_BY_LAST_UPDATE: 'chiuse per ultimo aggiornamento',
};

const EXCLUSION_TEXT: Readonly<Record<FinanceExclusionCode, string>> = {
  OTHER_CURRENCY: 'in un’altra valuta',
  NO_VALID_INSTALLMENTS: 'senza rate valide',
  TAX_PAYMENT_TO_COMPLETE: 'F24 da compilare',
  NO_ESTIMATED_VALUE: 'senza valore stimato',
  RENEWAL_DATE_PASSED: 'rinnovo da registrare',
  CREDIT_NOTES: 'note di credito',
};

const BUCKET_TEXT: Readonly<Record<FinanceAgingBucketCode, string>> = {
  days_1_30: 'da 1 a 30 giorni',
  days_31_60: 'da 31 a 60 giorni',
  days_61_90: 'da 61 a 90 giorni',
  days_over_90: 'oltre 90 giorni',
};

const withCode = (text: Readonly<Record<string, string>>, value: string): string => (Object.hasOwn(text, value) ? `${text[value]} (${value})` : value);
const PERCENT_PARENTS = /(?:overdueShare|share|cumulativeShare|winRate)\.value$/;
const isMeasure = (value: unknown): value is FinanceMeasure =>
  typeof value === 'object' && value !== null && 'unit' in value && 'value' in value && Object.keys(value).length === 2;

/** Valori detti in parole: importi in euro, percentuali, codici con le loro parole; gli altri come arrivano. */
export function commentaryValueText(path: string, value: unknown): string | null {
  if (path === 'signals.active[].measured' || path === 'signals.active[].threshold') return isMeasure(value) ? measureText(value) : null;
  if (Array.isArray(value)) {
    if (path.endsWith('.codes')) return value.length === 0 ? 'nessuno' : value.map((code) => withCode(BASIS_CODE_TEXT, String(code))).join(', ');
    if (path.endsWith('.dataQuality')) return value.length === 0 ? 'nessun avviso' : value.map((code) => withCode(REASON_SHORT, String(code))).join(', ');
    if (path === 'signals.evaluated') return value.length === 0 ? 'nessuna' : value.map((code) => withCode(SIGNAL_TITLE, String(code))).join(', ');
    return null;
  }
  if (typeof value === 'number') {
    if (path.endsWith('months[].month')) return MONTH_LONG[value - 1] ?? String(value);
    if (path.endsWith('quarters[].quarter')) return `${value}º trimestre`;
    if (path.endsWith('[].rank')) return `${value}º`;
    return null;
  }
  if (value === null) {
    if (path.endsWith('.reason')) return 'nessuno';
    if (path.endsWith('.value')) return 'non calcolato (vedi il motivo)';
    return null;
  }
  if (typeof value !== 'string') return null;
  if (path.endsWith('.reason')) return withCode(REASON_SHORT as Record<FinanceReasonCode, string>, value);
  if (path.endsWith('change.revenue.value') || path.endsWith('change.costs.value') || path.endsWith('change.margin.value')) return formatChange(value);
  if (PERCENT_PARENTS.test(path)) return formatPercent(value);
  if (path === 'signals.active[].code' || path === 'signals.notEvaluated[].code') return withCode(SIGNAL_TITLE, value);
  if (path === 'signals.active[].severity') return value === 'warning' ? 'allarme (warning)' : value === 'attention' ? 'attenzione (attention)' : value;
  if (path.endsWith('buckets[].code')) return withCode(BUCKET_TEXT, value);
  if (path.endsWith('excluded[].code')) return withCode(EXCLUSION_TEXT, value);
  if (path === 'vatEstimate.quarters[].status') return Object.hasOwn(QUARTER_STATUS, value) ? `${QUARTER_STATUS[value as keyof typeof QUARTER_STATUS].label} (${value})` : value;
  if (path.endsWith('byPeriod[].period')) return withCode(SUBSCRIPTION_PERIOD as Record<SubscriptionPeriod, string>, value);
  if (path === 'signals.active[].note' && value === 'FEW_CLIENTS') return 'pochi clienti nell’anno (FEW_CLIENTS)';
  if (AMOUNT.test(value)) return formatEuro(value);
  return null;
}

/** I dati che partirebbero, in parole, per la conferma: l'anno, i blocchi e i segnali attivi. */
export function commentaryFactsSentence(facts: Record<string, unknown> | null): string {
  if (facts === null) return `Verranno inviati ${COMMENTARY_DATA_SCOPE_NOTE}.`;
  const year = typeof facts.year === 'number' ? facts.year : null;
  const signals = (facts.signals as { active?: unknown } | undefined)?.active;
  const active = Array.isArray(signals) ? signals.length : 0;
  return (
    `Verranno inviati i numeri del cruscotto${year !== null ? ` ${year}` : ''} già calcolati dal sistema: ricavi, costi e margine da fatture, ` +
    'crediti e debiti, cassa attesa, IVA stimata, concentrazione per posizione, ricorrente, vendite in arrivo, provvigioni per posizione e ' +
    `${countLabel(active, 'segnale attivo', 'segnali attivi')}. Mai nomi di clienti, fornitori o agenti, partite IVA, numeri di documento, email o testi.`
  );
}
