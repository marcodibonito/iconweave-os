// Nomi in italiano, colori e testi delle provvigioni degli agenti umani di vendita. Somme, residui, stati e anomalie
// li calcola l'API (regole pure in @iconweave/core): qui si sceglie solo come mostrarli, senza ricalcolare nulla.
// Gli importi restano stringhe decimali: il segno si legge sul testo, mai passando da un numero in virgola mobile.
// Provato in commission-labels.test.ts.
import type {
  CommissionAgreementStatus,
  CommissionAnomalyCode,
  CommissionBase,
  CommissionKind,
  CommissionNoticeCode,
  CommissionRecalcResponse,
  CommissionResponse,
  CommissionReviewStatus,
  CommissionScope,
  CommissionState,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { formatAmount } from './format';

// ——— Accordi ———

export const COMMISSION_SCOPE: Record<CommissionScope, { label: string; object: string; hint: string }> = {
  contract: {
    label: 'Contratto',
    object: 'Contratto',
    hint: 'Matura su un contratto: sul suo valore oppure sulle fatture collegate a quel contratto.',
  },
  subscription: {
    label: 'Abbonamento venduto',
    object: 'Abbonamento',
    hint: 'Matura sulle fatture collegate a un abbonamento venduto.',
  },
  client_invoices: {
    label: 'Fatture del cliente',
    object: 'Cliente',
    hint: 'Matura su tutte le fatture emesse al cliente nel periodo di validità.',
  },
};

/** Momento di maturazione e regola della liquidabilità (decisioni del proprietario, 13/11/2026). */
export const COMMISSION_BASE: Record<CommissionBase, { label: string; rule: string }> = {
  contract_value: {
    label: 'Valore del contratto',
    rule: 'Matura quando il contratto attivo risulta firmato, sul suo valore. Non diventa liquidabile da sola: la dichiari liquidabile tu.',
  },
  invoiced: {
    label: 'Fatturato',
    rule: "Matura all'emissione della fattura, sull'imponibile (mai sull'IVA). Diventa liquidabile quando la fattura è saldata per intero.",
  },
  collected: {
    label: 'Incassato',
    rule: "Matura a ogni rata incassata, sulla sua quota di imponibile (mai sull'IVA). È subito liquidabile.",
  },
};

export const AGREEMENT_STATUS: Record<CommissionAgreementStatus, Label & { filter: string }> = {
  active: { label: 'Attivo', tone: 'success', filter: 'Attivi' },
  ended: { label: 'Chiuso', tone: 'neutral', filter: 'Chiusi' },
};

/** "12.5" ⇒ "12,5%": la percentuale com'è scritta dall'API, con la virgola. */
export const percentText = (rate: string): string => `${rate.replace('.', ',')}%`;

/** Misura dell'accordo in parole: percentuale (sull'imponibile o sul valore del contratto) oppure importo fisso. */
export function measureText(agreement: { ratePercent: string | null; fixedAmount: string | null; currency: string; base: CommissionBase }): string {
  if (agreement.ratePercent !== null) {
    return `${percentText(agreement.ratePercent)} ${agreement.base === 'contract_value' ? 'del valore del contratto' : "dell'imponibile"}`;
  }
  if (agreement.fixedAmount !== null) {
    const fixed = `${formatAmount(agreement.fixedAmount, agreement.currency)} fissi`;
    if (agreement.base === 'contract_value') return `${fixed} per contratto`;
    if (agreement.base === 'collected') return `${fixed} per fattura, ripartiti sulle rate incassate`;
    return `${fixed} per fattura`;
  }
  return '—';
}

// ——— Righe di maturato e storni ———

export const COMMISSION_STATE: Record<CommissionState, Label & { filter: string }> = {
  accrued: { label: 'Maturata', tone: 'medium', filter: 'Maturate' },
  payable: { label: 'Liquidabile', tone: 'accent', filter: 'Liquidabili' },
  paid: { label: 'Pagata', tone: 'success', filter: 'Pagate' },
  reversed: { label: 'Stornata', tone: 'neutral', filter: 'Stornate' },
};

export const COMMISSION_KIND: Record<CommissionKind, string> = {
  accrual: 'Maturato',
  reversal: 'Storno',
};

/** Stato della riga come si mostra: per uno storno l'API dà sempre `reversed`, che qui diventa «Storno». */
export function commissionStateLabel(row: Pick<CommissionResponse, 'kind' | 'state'>): Label {
  if (row.kind === 'reversal') return { label: 'Storno', tone: 'high' };
  return COMMISSION_STATE[row.state];
}

/**
 * Anomalie: il fatto che ha generato la riga non vale più, o è cambiato. Non stornano nulla da sole: si esaminano e,
 * se serve, si storna dall'esame di una nota di credito.
 */
export const ANOMALY: Record<CommissionAnomalyCode, { label: string; meaning: string }> = {
  INVOICE_MISSING: {
    label: 'Fattura non più presente',
    meaning: "La fattura d'origine non è più restituita da Fatture in Cloud: forse è stata cancellata là. Controlla prima di pagare.",
  },
  OUT_OF_SCOPE: {
    label: "Fuori dall'accordo",
    meaning: "La fattura non rientra più nell'accordo: il collegamento a contratto o abbonamento è stato tolto o cambiato.",
  },
  INVOICE_NO_LONGER_PAID: {
    label: 'Fattura non più saldata',
    meaning: 'La fattura risultava saldata e ora non lo è più: una rata è tornata da incassare o è cambiata.',
  },
  PAYMENT_NOT_VALID: {
    label: 'Incasso non più valido',
    meaning: 'La rata incassata su cui è maturata la riga non risulta più pagata, oppure è stata rimossa o stornata.',
  },
  CONTRACT_NOT_ACTIVE: {
    label: 'Contratto non attivo',
    meaning: "Il contratto d'origine è stato sospeso o cessato dopo la maturazione.",
  },
  BASE_CHANGED: {
    label: 'Base cambiata',
    meaning: "Dopo la maturazione è cambiata la base: l'imponibile della fattura o il valore del contratto. La riga resta com'era.",
  },
};

/** Segnalazioni del ricalcolo: fatti dentro un accordo che oggi non maturano. Non si salvano. */
export const NOTICE: Record<CommissionNoticeCode, { label: string; meaning: string }> = {
  CONTRACT_VALUE_MISSING: {
    label: 'Contratto senza valore',
    meaning: "Il contratto è attivo e firmato nella validità dell'accordo, ma non ha un valore positivo: non matura finché non lo indichi.",
  },
  CURRENCY_MISMATCH: {
    label: 'Valuta diversa',
    meaning: "Il documento è in una valuta diversa da quella dell'accordo: non matura.",
  },
  BASE_NOT_POSITIVE: {
    label: 'Imponibile nullo',
    meaning: 'La fattura ha imponibile nullo o negativo: non matura.',
  },
};

export const REVIEW_STATUS: Record<CommissionReviewStatus, Label> = {
  open: { label: 'Da esaminare', tone: 'warning' },
  reversed: { label: 'Chiuso con storno', tone: 'neutral' },
  no_effect: { label: 'Chiuso senza effetto', tone: 'neutral' },
};

/**
 * Si dichiara liquidabile a mano solo il maturato sul valore del contratto (senza fattura) ancora «maturato» e non
 * stornato per intero. L'API lo controlla di nuovo.
 */
export function canDeclarePayable(row: Pick<CommissionResponse, 'kind' | 'invoiceId' | 'status' | 'state'>): boolean {
  return row.kind === 'accrual' && row.invoiceId === null && row.status === 'accrued' && row.state === 'accrued';
}

/** Scheda del fatto d'origine: la fattura se c'è, altrimenti il contratto. */
export function commissionOrigin(row: Pick<CommissionResponse, 'invoiceId' | 'contractId'>): { kind: 'invoice' | 'contract'; href: string } | null {
  if (row.invoiceId !== null) return { kind: 'invoice', href: `/fatture/${encodeURIComponent(row.invoiceId)}` };
  if (row.contractId !== null) return { kind: 'contract', href: `/contratti/${encodeURIComponent(row.contractId)}` };
  return null;
}

// ——— Importi con il segno ———

const SIGNED = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;
const ZERO = /^-?0*(\.0*)?$/;

/** Importo dell'API negativo (diverso da zero). */
export function isNegative(amount: string): boolean {
  const text = amount.trim();
  return text.startsWith('-') && SIGNED.test(text) && !ZERO.test(text);
}

/** Importo dell'API positivo (diverso da zero). */
export function isPositive(amount: string): boolean {
  const text = amount.trim();
  return !text.startsWith('-') && SIGNED.test(text) && !ZERO.test(text);
}

const magnitude = (amount: string): string => amount.trim().replace(/^-/, '');

/** Importo con il segno: i negativi con il meno tipografico davanti ("−1.250,50 €"). */
export function formatSignedAmount(amount: string, currency = 'EUR'): string {
  const text = formatAmount(magnitude(amount), currency);
  return isNegative(amount) ? `−${text}` : text;
}

/**
 * Residuo da pagare all'agente. Negativo quando si è stornato ciò che era già stato pagato: è una somma che l'agente
 * deve restituire, e si dice così.
 */
export function residualText(residual: string, currency = 'EUR'): { text: string; owed: boolean } {
  if (isNegative(residual)) return { text: `${formatAmount(magnitude(residual), currency)} da restituire`, owed: true };
  return { text: formatAmount(magnitude(residual), currency), owed: false };
}

// ——— Esito di un'operazione (parametro ?esito= lasciato da una Server Action) ———

const OUTCOMES: Record<string, string> = {
  creato: 'Accordo registrato. Il maturato si ricalcola subito: le righe che ne nascono compaiono qui sotto.',
  salvato: 'Modifiche salvate e maturato ricalcolato.',
  stornato: 'Esame chiuso con lo storno: le righe di storno sono collegate alle righe stornate.',
  'senza-effetto': 'Esame chiuso senza effetto sulle provvigioni, con il motivo.',
  registrato: 'Pagamento registrato. Il sistema non ha pagato nulla: ha preso nota del pagamento che hai già eseguito.',
};

/** Messaggio di conferma per `?esito=`; `null` se sconosciuto. */
export function commissionOutcome(value: string | string[] | undefined): string | null {
  const key = Array.isArray(value) ? value[0] : value;
  return key !== undefined && Object.hasOwn(OUTCOMES, key) ? (OUTCOMES[key] ?? null) : null;
}

// ——— Esito del ricalcolo ———

type RecalcCounts = Pick<
  CommissionRecalcResponse,
  'created' | 'madePayable' | 'revertedToAccrued' | 'anomaliesFlagged' | 'anomaliesCleared' | 'reviewsOpened'
>;

export const RECALC_COUNTS: ReadonlyArray<{ key: keyof RecalcCounts; one: string; many: string }> = [
  { key: 'created', one: 'riga nuova di maturato', many: 'righe nuove di maturato' },
  { key: 'madePayable', one: 'riga diventata liquidabile', many: 'righe diventate liquidabili' },
  { key: 'revertedToAccrued', one: 'riga tornata non liquidabile', many: 'righe tornate non liquidabili' },
  { key: 'anomaliesFlagged', one: 'anomalia nuova', many: 'anomalie nuove' },
  { key: 'anomaliesCleared', one: 'anomalia risolta', many: 'anomalie risolte' },
  { key: 'reviewsOpened', one: 'nota di credito da esaminare', many: 'note di credito da esaminare' },
];

/** Riassunto del ricalcolo: solo i conteggi diversi da zero; «nessun cambiamento» se sono tutti zero. */
export function recalcSummary(result: RecalcCounts): string[] {
  const parts = RECALC_COUNTS.filter((item) => result[item.key] > 0).map(
    (item) => `${new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(result[item.key])} ${result[item.key] === 1 ? item.one : item.many}`,
  );
  return parts.length > 0 ? parts : ['nessun cambiamento, il maturato era già in pari con i fatti.'];
}
