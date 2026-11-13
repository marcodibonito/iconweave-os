// Regole deterministiche delle provvigioni degli agenti umani di vendita: funzioni pure, senza database, framework né
// modelli AI (regola 1). Gli importi si trattano in centesimi interi (`bigint`), mai in virgola mobile; nel database
// e nelle risposte sono testo con due decimali (`numeric(14,2)`).
//
// Decisioni del proprietario (docs/DECISIONI.md, «Provvigioni: regole di calcolo»):
// - senza accordo non matura nulla; la percentuale si applica all'imponibile, mai all'IVA;
// - all'emissione (`invoiced`) la riga diventa liquidabile quando la fattura è saldata per intero;
// - sull'incassato (`collected`) la base è la quota di imponibile della rata: l'ultima rata prende il resto;
// - le note di credito non maturano: aprono un esame che chiude il proprietario, nessuno storno automatico;
// - un fatto che non vale più genera un'anomalia da esaminare, mai uno storno.

type ContractStatus = 'draft' | 'active' | 'suspended' | 'terminated' | 'expired';
type InvoicePaymentStatus = 'unpaid' | 'partial' | 'paid';
type InstallmentStatus = 'not_paid' | 'paid' | 'reversed';

export type CommissionScope = 'contract' | 'subscription' | 'client_invoices';
export type CommissionBase = 'contract_value' | 'invoiced' | 'collected';
export type CommissionStatus = 'accrued' | 'payable' | 'paid';
/** Stato esposto: quello salvato, oppure «stornata» quando non resta nulla da stornare. */
export type CommissionState = CommissionStatus | 'reversed';

/** Anomalie di una riga di maturato: il fatto che l'ha generata non vale più (o è cambiato). Si esaminano a mano. */
export const COMMISSION_ANOMALY_CODES = [
  /** La fattura di origine non è più presente in Fatture in Cloud. */
  'INVOICE_MISSING',
  /** La fattura non rientra più nell'ambito dell'accordo (collegamento a contratto o abbonamento tolto o cambiato). */
  'OUT_OF_SCOPE',
  /** La fattura era saldata e non lo è più. */
  'INVOICE_NO_LONGER_PAID',
  /** La rata incassata non è più pagata, è stata rimossa o stornata. */
  'PAYMENT_NOT_VALID',
  /** Il contratto di origine è sospeso o cessato. */
  'CONTRACT_NOT_ACTIVE',
  /** La base è cambiata dopo la maturazione (imponibile della fattura o valore del contratto). */
  'BASE_CHANGED',
] as const;
export type CommissionAnomalyCode = (typeof COMMISSION_ANOMALY_CODES)[number];

/** Segnalazioni del ricalcolo: fatti in ambito che non maturano. Non si salvano: le restituisce il ricalcolo. */
export const COMMISSION_NOTICE_CODES = [
  /** Contratto attivo e firmato nella validità, ma senza un valore positivo. */
  'CONTRACT_VALUE_MISSING',
  /** Valuta del documento diversa da quella dell'accordo. */
  'CURRENCY_MISMATCH',
  /** Imponibile nullo o negativo. */
  'BASE_NOT_POSITIVE',
] as const;
export type CommissionNoticeCode = (typeof COMMISSION_NOTICE_CODES)[number];

/** Violazioni delle regole: il codice decide la risposta di chi le usa. */
export type CommissionRuleCode =
  | 'AMOUNT_INVALID'
  | 'RATE_INVALID'
  | 'MEASURE_INVALID'
  | 'REVERSALS_EMPTY'
  | 'COMMISSION_REPEATED'
  | 'COMMISSION_NOT_REVERSIBLE'
  | 'REVERSAL_EXCEEDS_RESIDUAL'
  | 'PAYMENT_ITEMS_EMPTY'
  | 'COMMISSION_NOT_PAYABLE'
  | 'COMMISSION_OTHER_AGENT'
  | 'CURRENCY_MISMATCH'
  | 'PAYMENT_EXCEEDS_RESIDUAL'
  | 'PAYMENT_TOTAL_MISMATCH';

export class CommissionRuleError extends Error {
  constructor(
    readonly code: CommissionRuleCode,
    message: string,
    /** Riga coinvolta, se c'è. */
    readonly commissionId: string | null = null,
  ) {
    super(message);
    this.name = 'CommissionRuleError';
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Importi esatti e arrotondamento
// ---------------------------------------------------------------------------------------------------------------

const DECIMAL = /^(-?)(\d{1,12})(?:\.(\d{1,2}))?$/;

/** Testo decimale (al massimo 12 cifre intere e 2 decimali) ⇒ centesimi. */
export function parseCents(text: string): bigint {
  const match = DECIMAL.exec(text.trim());
  if (!match) throw new CommissionRuleError('AMOUNT_INVALID', `Importo non valido: ${text.slice(0, 40)}`);
  const [, sign, integer = '0', decimals = ''] = match;
  const magnitude = BigInt(integer) * 100n + BigInt(decimals.padEnd(2, '0'));
  return sign === '-' ? -magnitude : magnitude;
}

/** Centesimi ⇒ testo con due decimali. */
export function formatCents(cents: bigint): string {
  const negative = cents < 0n;
  const magnitude = negative ? -cents : cents;
  return `${negative ? '-' : ''}${(magnitude / 100n).toString()}.${(magnitude % 100n).toString().padStart(2, '0')}`;
}

/** Percentuale (fino a due decimali, tra 0 escluso e 100 compreso) ⇒ centesimi di punto: «12.5» ⇒ 1250. */
export function parseRate(text: string): bigint {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  const value = match ? BigInt(match[1] ?? '0') * 100n + BigInt((match[2] ?? '').padEnd(2, '0')) : -1n;
  if (value <= 0n || value > 10000n) {
    throw new CommissionRuleError('RATE_INVALID', `Percentuale non valida: ${text.slice(0, 20)} (tra 0 escluso e 100)`);
  }
  return value;
}

const abs = (value: bigint) => (value < 0n ? -value : value);

/**
 * Divisione arrotondata all'intero, metà verso l'alto in valore assoluto (0,5 ⇒ 1; −0,5 ⇒ −1). Così, applicata ai
 * centesimi, arrotonda al centesimo: è la regola dichiarata per ogni importo calcolato.
 */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new RangeError('Divisione per zero');
  const negative = numerator < 0n !== denominator < 0n;
  const n = abs(numerator);
  const d = abs(denominator);
  const quotient = (2n * n + d) / (2n * d);
  return negative ? -quotient : quotient;
}

/** Misura dell'accordo: percentuale (centesimi di punto) oppure importo fisso (centesimi), mai entrambe. */
export type CommissionMeasure = { kind: 'percent'; rate: bigint } | { kind: 'fixed'; amount: bigint };

export function measureOf(agreement: { ratePercent: string | null; fixedAmount: string | null }): CommissionMeasure {
  const { ratePercent, fixedAmount } = agreement;
  if ((ratePercent === null) === (fixedAmount === null)) {
    throw new CommissionRuleError('MEASURE_INVALID', 'Indica la percentuale oppure l\'importo fisso, non entrambi.');
  }
  if (ratePercent !== null) return { kind: 'percent', rate: parseRate(ratePercent) };
  const amount = parseCents(fixedAmount ?? '');
  if (amount <= 0n) throw new CommissionRuleError('MEASURE_INVALID', 'L\'importo fisso deve essere maggiore di zero.');
  return { kind: 'fixed', amount };
}

/** Provvigione su una base: percentuale arrotondata al centesimo, oppure l'importo fisso. */
export function commissionAmount(base: bigint, measure: CommissionMeasure): bigint {
  return measure.kind === 'fixed' ? measure.amount : roundHalfUp(base * measure.rate, 10000n);
}

/**
 * Quote di imponibile delle rate, nell'ordine dato: quota = importo della rata × imponibile / totale, arrotondata;
 * l'ultima prende il resto. Nessuna quota è negativa e la loro somma non supera mai l'imponibile (con rate che
 * sommano più del totale le ultime restano a zero). Con la ritenuta d'acconto le rate sommano meno del totale:
 * l'ultima prende comunque il resto, così a fattura saldata la base complessiva è l'imponibile.
 */
export function collectedShares(net: bigint, total: bigint, installments: readonly bigint[]): bigint[] {
  if (net <= 0n || total <= 0n) return installments.map(() => 0n);
  return splitWithRemainder(net, installments.map((amount) => roundHalfUp(amount * net, total)));
}

/** Quote proposte; l'ultima diventa il resto; ognuna limitata a ciò che resta, mai negativa. */
function splitWithRemainder(whole: bigint, proposed: readonly bigint[]): bigint[] {
  let assigned = 0n;
  return proposed.map((value, index) => {
    const remaining = whole - assigned;
    const share = index === proposed.length - 1 ? remaining : value < 0n ? 0n : value > remaining ? remaining : value;
    const clamped = share < 0n ? 0n : share;
    assigned += clamped;
    return clamped;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Validità, ambito, residui
// ---------------------------------------------------------------------------------------------------------------

/** Data nella validità dell'accordo, estremi compresi; senza fine = senza termine. */
export function withinValidity(date: string, validity: { validFrom: string; validTo: string | null }): boolean {
  return date >= validity.validFrom && (validity.validTo === null || date <= validity.validTo);
}

/** Fattura nell'ambito dell'accordo: del contratto, dell'abbonamento o del cliente indicato. */
export function invoiceInScope(
  agreement: { scope: CommissionScope; contractId: string | null; subscriptionId: string | null; clientId: string | null },
  invoice: { clientId: string | null; contractId: string | null; subscriptionId: string | null },
): boolean {
  switch (agreement.scope) {
    case 'contract':
      return agreement.contractId !== null && invoice.contractId === agreement.contractId;
    case 'subscription':
      return agreement.subscriptionId !== null && invoice.subscriptionId === agreement.subscriptionId;
    case 'client_invoices':
      return agreement.clientId !== null && invoice.clientId === agreement.clientId;
  }
}

/** Residuo da pagare: maturato − stornato − pagato (stornato e pagato positivi). Negativo = credito verso l'agente. */
export function commissionResidual(row: { amount: bigint; reversed: bigint; paid: bigint }): bigint {
  return row.amount - row.reversed - row.paid;
}

/** Residuo stornabile: maturato − già stornato. Si storna anche ciò che è già stato pagato (da recuperare). */
export function reversibleResidual(row: { amount: bigint; reversed: bigint }): bigint {
  return row.amount - row.reversed;
}

export function commissionState(row: { status: CommissionStatus; amount: bigint; reversed: bigint }): CommissionState {
  return row.amount > 0n && row.reversed >= row.amount ? 'reversed' : row.status;
}

// ---------------------------------------------------------------------------------------------------------------
// Controlli sullo storno e sul pagamento registrato
// ---------------------------------------------------------------------------------------------------------------

export interface AllocationItem {
  commissionId: string;
  amount: bigint;
}

function assertDistinct(items: readonly AllocationItem[]): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.commissionId)) {
      throw new CommissionRuleError('COMMISSION_REPEATED', 'Ogni riga si indica una sola volta.', item.commissionId);
    }
    seen.add(item.commissionId);
  }
}

/**
 * Storni chiesti dal proprietario sulle righe stornabili (mappa: riga ⇒ residuo stornabile). Ogni importo è
 * positivo (lo storno si scrive poi negativo) e non supera il residuo stornabile della riga.
 */
export function checkReversals(items: readonly AllocationItem[], reversible: ReadonlyMap<string, { reversible: bigint }>): void {
  if (items.length === 0) throw new CommissionRuleError('REVERSALS_EMPTY', 'Indica almeno una riga da stornare.');
  assertDistinct(items);
  for (const item of items) {
    const row = reversible.get(item.commissionId);
    if (!row) {
      throw new CommissionRuleError('COMMISSION_NOT_REVERSIBLE', 'La riga indicata non è stornabile da questo esame.', item.commissionId);
    }
    if (item.amount <= 0n) throw new CommissionRuleError('AMOUNT_INVALID', 'L\'importo dello storno deve essere maggiore di zero.', item.commissionId);
    if (item.amount > row.reversible) {
      throw new CommissionRuleError(
        'REVERSAL_EXCEEDS_RESIDUAL',
        `Lo storno supera il residuo stornabile della riga (${formatCents(row.reversible)}).`,
        item.commissionId,
      );
    }
  }
}

export interface PaymentRow {
  supplierId: string;
  kind: 'accrual' | 'reversal';
  status: CommissionStatus;
  currency: string;
  /** Residuo da pagare (maturato − stornato − pagato). */
  residual: bigint;
}

/**
 * Pagamento registrato dopo che il proprietario l'ha eseguito (L3, fuori dal sistema): copre solo righe di maturato
 * liquidabili dello stesso agente e nella stessa valuta, ognuna entro il residuo, e la somma delle righe è l'importo.
 * Restituisce le righe coperte per intero (che diventano pagate).
 */
export function checkPaymentAllocation(
  payment: { supplierId: string; currency: string; amount: bigint; items: readonly AllocationItem[] },
  rows: ReadonlyMap<string, PaymentRow>,
): { fullyCovered: string[] } {
  if (payment.items.length === 0) throw new CommissionRuleError('PAYMENT_ITEMS_EMPTY', 'Indica le righe coperte dal pagamento.');
  if (payment.amount <= 0n) throw new CommissionRuleError('AMOUNT_INVALID', 'L\'importo del pagamento deve essere maggiore di zero.');
  assertDistinct(payment.items);
  const fullyCovered: string[] = [];
  let sum = 0n;
  for (const item of payment.items) {
    const row = rows.get(item.commissionId);
    if (!row || row.kind !== 'accrual' || row.status !== 'payable') {
      throw new CommissionRuleError('COMMISSION_NOT_PAYABLE', 'Si coprono solo righe di maturato liquidabili.', item.commissionId);
    }
    if (row.supplierId !== payment.supplierId) {
      throw new CommissionRuleError('COMMISSION_OTHER_AGENT', 'La riga è di un altro agente.', item.commissionId);
    }
    if (row.currency !== payment.currency) {
      throw new CommissionRuleError('CURRENCY_MISMATCH', 'La riga è in un\'altra valuta.', item.commissionId);
    }
    if (item.amount <= 0n) throw new CommissionRuleError('AMOUNT_INVALID', 'L\'importo coperto deve essere maggiore di zero.', item.commissionId);
    if (item.amount > row.residual) {
      throw new CommissionRuleError(
        'PAYMENT_EXCEEDS_RESIDUAL',
        `L'importo supera il residuo della riga (${formatCents(row.residual)}).`,
        item.commissionId,
      );
    }
    if (item.amount === row.residual) fullyCovered.push(item.commissionId);
    sum += item.amount;
  }
  if (sum !== payment.amount) {
    throw new CommissionRuleError(
      'PAYMENT_TOTAL_MISMATCH',
      `La somma delle righe (${formatCents(sum)}) è diversa dall'importo del pagamento (${formatCents(payment.amount)}).`,
    );
  }
  return { fullyCovered };
}

// ---------------------------------------------------------------------------------------------------------------
// Ricalcolo: dai fatti (accordi, fatture, rate, contratti) e dalle righe esistenti al piano delle scritture
// ---------------------------------------------------------------------------------------------------------------

export interface RecalcAgreement {
  id: string;
  supplierId: string;
  scope: CommissionScope;
  contractId: string | null;
  subscriptionId: string | null;
  clientId: string | null;
  base: CommissionBase;
  ratePercent: string | null;
  fixedAmount: string | null;
  currency: string;
  validFrom: string;
  validTo: string | null;
}

export interface RecalcInstallment {
  id: string;
  ficPaymentId: string;
  dueDate: string | null;
  amount: string;
  status: InstallmentStatus;
  paidOn: string | null;
  /** Non più presente in Fatture in Cloud. */
  removed: boolean;
}

/** Documento emesso (fattura o nota di credito), con lo stato di pagamento della vista `invoice_balances`. */
export interface RecalcInvoice {
  id: string;
  documentType: 'invoice' | 'credit_note';
  clientId: string | null;
  contractId: string | null;
  subscriptionId: string | null;
  issueDate: string;
  netAmount: string;
  totalAmount: string;
  currency: string;
  /** Non più restituito da Fatture in Cloud (`missing_since`). */
  missing: boolean;
  paymentStatus: InvoicePaymentStatus;
  installments: RecalcInstallment[];
}

export interface RecalcContract {
  id: string;
  clientId: string;
  status: ContractStatus;
  signedOn: string | null;
  totalAmount: string | null;
  currency: string;
}

/** Riga di maturato esistente, con i totali ricostruiti dalle righe collegate. */
export interface RecalcCommission {
  id: string;
  agreementId: string;
  invoiceId: string | null;
  invoicePaymentId: string | null;
  contractId: string | null;
  baseAmount: string;
  amount: string;
  status: CommissionStatus;
  anomalyCode: CommissionAnomalyCode | null;
  /** Totale stornato, positivo. */
  reversed: string;
  /** Totale pagato. */
  paid: string;
  /** Data del fatto d'origine: emissione della fattura o firma del contratto. */
  originDate: string;
  /** Cliente del fatto d'origine. */
  clientId: string | null;
}

export interface RecalcInput {
  agreements: readonly RecalcAgreement[];
  /** Documenti emessi dell'azienda (fatture e note di credito). */
  invoices: readonly RecalcInvoice[];
  contracts: readonly RecalcContract[];
  /** Righe di maturato esistenti (gli storni sono già nei totali). */
  commissions: readonly RecalcCommission[];
  /** Note di credito che hanno già un esame (aperto o chiuso). */
  reviewedCreditNoteIds: readonly string[];
}

export interface PlannedCommission {
  agreementId: string;
  supplierId: string;
  invoiceId: string | null;
  invoicePaymentId: string | null;
  contractId: string | null;
  baseAmount: string;
  amount: string;
  currency: string;
  accruedOn: string;
  status: 'accrued' | 'payable';
}

export interface RecalcNotice {
  code: CommissionNoticeCode;
  agreementId: string;
  invoiceId: string | null;
  contractId: string | null;
  message: string;
}

export interface RecalcPlan {
  create: PlannedCommission[];
  statusChanges: Array<{ commissionId: string; from: CommissionStatus; to: 'accrued' | 'payable' }>;
  /** Solo i cambi: `code: null` toglie l'anomalia. */
  anomalies: Array<{ commissionId: string; code: CommissionAnomalyCode | null }>;
  openReviews: Array<{ creditNoteId: string; clientId: string }>;
  notices: RecalcNotice[];
}

const validInstallment = (installment: RecalcInstallment) => !installment.removed && installment.status !== 'reversed';

/** Ordine stabile delle rate: scadenza (senza data in fondo), identificativo remoto, identificativo. */
function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function byDueDate(a: RecalcInstallment, b: RecalcInstallment): number {
  const da = a.dueDate ?? '9999-12-31';
  const db = b.dueDate ?? '9999-12-31';
  if (da !== db) return da < db ? -1 : 1;
  if (a.ficPaymentId !== b.ficPaymentId) return a.ficPaymentId < b.ficPaymentId ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Piano del ricalcolo per un'azienda: righe da creare, cambi di stato, anomalie, esami da aprire, segnalazioni.
 * Deterministico: stessi dati ⇒ stesso piano; applicato, rifarlo dà un piano vuoto (salvo segnalazioni).
 * Righe pagate o con storni: lo stato non cambia. Righe stornate per intero: nessuna anomalia nuova.
 * L'unico ritorno indietro è `payable → accrued` su una riga «all'emissione» non pagata nemmeno in parte, quando la
 * fattura non risulta più saldata; resta comunque l'anomalia.
 */
export function planCommissionRecalc(unordered: RecalcInput): RecalcPlan {
  // l'ordine dei dati letti dal database non è garantito: si fissa qui, così il piano (e l'ordine delle segnalazioni
  // restituite dall'API) non dipende dal caso
  const input: RecalcInput = {
    ...unordered,
    agreements: [...unordered.agreements].sort(byId),
    invoices: [...unordered.invoices].sort(byId),
    contracts: [...unordered.contracts].sort(byId),
    commissions: [...unordered.commissions].sort(byId),
  };
  const plan: RecalcPlan = { create: [], statusChanges: [], anomalies: [], openReviews: [], notices: [] };
  const invoices = new Map(input.invoices.map((invoice) => [invoice.id, invoice]));
  const contracts = new Map(input.contracts.map((contract) => [contract.id, contract]));
  const agreements = new Map(input.agreements.map((agreement) => [agreement.id, agreement]));
  const rowsByAgreement = new Map<string, RecalcCommission[]>();
  for (const row of input.commissions) {
    const list = rowsByAgreement.get(row.agreementId) ?? [];
    list.push(row);
    rowsByAgreement.set(row.agreementId, list);
  }
  /** Cliente ⇒ data del fatto più vecchio tra le righe di maturato (esistenti e nuove). */
  const clientFirstOrigin = new Map<string, string>();
  const noteOrigin = (clientId: string | null, date: string) => {
    if (!clientId) return;
    const current = clientFirstOrigin.get(clientId);
    if (current === undefined || date < current) clientFirstOrigin.set(clientId, date);
  };
  for (const row of input.commissions) noteOrigin(row.clientId, row.originDate);

  const notice = (code: CommissionNoticeCode, agreement: RecalcAgreement, ref: { invoiceId?: string; contractId?: string }, message: string) =>
    plan.notices.push({ code, agreementId: agreement.id, invoiceId: ref.invoiceId ?? null, contractId: ref.contractId ?? null, message });

  const issuedInvoices = input.invoices.filter((invoice) => invoice.documentType === 'invoice');

  for (const agreement of input.agreements) {
    const measure = measureOf(agreement);
    const existing = rowsByAgreement.get(agreement.id) ?? [];
    const create = (fields: Omit<PlannedCommission, 'agreementId' | 'supplierId' | 'currency'>, clientId: string | null, originDate: string) => {
      plan.create.push({ agreementId: agreement.id, supplierId: agreement.supplierId, currency: agreement.currency, ...fields });
      noteOrigin(clientId, originDate);
    };

    if (agreement.base === 'contract_value') {
      const contract = agreement.scope === 'contract' && agreement.contractId ? contracts.get(agreement.contractId) : undefined;
      const already = existing.some((row) => row.invoiceId === null && row.contractId === agreement.contractId);
      if (!contract || already || contract.status !== 'active' || !contract.signedOn || !withinValidity(contract.signedOn, agreement)) {
        continue;
      }
      const value = contract.totalAmount === null ? 0n : parseCents(contract.totalAmount);
      if (value <= 0n) {
        notice('CONTRACT_VALUE_MISSING', agreement, { contractId: contract.id }, 'Contratto attivo senza un valore positivo: non matura nulla finché non lo indichi.');
        continue;
      }
      if (contract.currency !== agreement.currency) {
        notice('CURRENCY_MISMATCH', agreement, { contractId: contract.id }, 'Contratto in una valuta diversa da quella dell\'accordo: non matura.');
        continue;
      }
      create(
        {
          invoiceId: null,
          invoicePaymentId: null,
          contractId: contract.id,
          baseAmount: formatCents(value),
          amount: formatCents(commissionAmount(value, measure)),
          accruedOn: contract.signedOn,
          // la liquidabilità la dichiara il proprietario
          status: 'accrued',
        },
        contract.clientId,
        contract.signedOn,
      );
      continue;
    }

    for (const invoice of issuedInvoices) {
      if (invoice.missing || !invoiceInScope(agreement, invoice) || !withinValidity(invoice.issueDate, agreement)) continue;
      const onInvoice = existing.filter((row) => row.invoiceId === invoice.id);
      if (agreement.base === 'invoiced' && onInvoice.some((row) => row.invoicePaymentId === null)) continue;
      if (invoice.currency !== agreement.currency) {
        notice('CURRENCY_MISMATCH', agreement, { invoiceId: invoice.id }, 'Fattura in una valuta diversa da quella dell\'accordo: non matura.');
        continue;
      }
      const net = parseCents(invoice.netAmount);
      if (net <= 0n) {
        notice('BASE_NOT_POSITIVE', agreement, { invoiceId: invoice.id }, 'Fattura con imponibile nullo o negativo: non matura.');
        continue;
      }

      if (agreement.base === 'invoiced') {
        create(
          {
            invoiceId: invoice.id,
            invoicePaymentId: null,
            contractId: null,
            baseAmount: formatCents(net),
            amount: formatCents(commissionAmount(net, measure)),
            accruedOn: invoice.issueDate,
            status: invoice.paymentStatus === 'paid' ? 'payable' : 'accrued',
          },
          invoice.clientId,
          invoice.issueDate,
        );
        continue;
      }

      // Incassato: quote calcolate su tutte le rate valide, righe nuove solo per quelle pagate senza riga.
      const valid = invoice.installments.filter(validInstallment).sort(byDueDate);
      const bases = collectedShares(net, parseCents(invoice.totalAmount), valid.map((installment) => parseCents(installment.amount)));
      const full = commissionAmount(net, measure);
      const amounts = splitWithRemainder(
        full,
        bases.map((base) => (measure.kind === 'percent' ? commissionAmount(base, measure) : roundHalfUp(measure.amount * base, net))),
      );
      let baseLeft = net - onInvoice.reduce((sum, row) => sum + parseCents(row.baseAmount), 0n);
      let amountLeft = full - onInvoice.reduce((sum, row) => sum + parseCents(row.amount), 0n);
      valid.forEach((installment, index) => {
        if (installment.status !== 'paid' || !installment.paidOn) return;
        if (onInvoice.some((row) => row.invoicePaymentId === installment.id)) return;
        const base = minNonNegative(bases[index] ?? 0n, baseLeft);
        const amount = minNonNegative(amounts[index] ?? 0n, amountLeft);
        if (amount === 0n) return;
        baseLeft -= base;
        amountLeft -= amount;
        create(
          {
            invoiceId: invoice.id,
            invoicePaymentId: installment.id,
            contractId: null,
            baseAmount: formatCents(base),
            amount: formatCents(amount),
            accruedOn: installment.paidOn,
            status: 'payable',
          },
          invoice.clientId,
          invoice.issueDate,
        );
      });
    }
  }

  // Righe esistenti: liquidabilità e anomalie.
  for (const row of input.commissions) {
    const agreement = agreements.get(row.agreementId);
    if (!agreement) continue;
    const amount = parseCents(row.amount);
    const reversed = parseCents(row.reversed);
    const paid = parseCents(row.paid);
    const fullyReversed = amount > 0n && reversed >= amount;
    let status = row.status;
    let anomaly: CommissionAnomalyCode | null = null;

    if (row.invoiceId === null) {
      const contract = row.contractId ? contracts.get(row.contractId) : undefined;
      if (contract && (contract.status === 'suspended' || contract.status === 'terminated')) anomaly = 'CONTRACT_NOT_ACTIVE';
      else if (contract && (contract.totalAmount === null || parseCents(contract.totalAmount) !== parseCents(row.baseAmount))) {
        anomaly = 'BASE_CHANGED';
      }
    } else {
      const invoice = invoices.get(row.invoiceId);
      if (!invoice || invoice.missing) anomaly = 'INVOICE_MISSING';
      else if (!invoiceInScope(agreement, invoice)) anomaly = 'OUT_OF_SCOPE';
      else if (row.invoicePaymentId !== null) {
        const installment = invoice.installments.find((candidate) => candidate.id === row.invoicePaymentId);
        if (!installment || !validInstallment(installment) || installment.status !== 'paid') anomaly = 'PAYMENT_NOT_VALID';
      } else {
        const settled = invoice.paymentStatus === 'paid';
        const untouched = status !== 'paid' && reversed === 0n;
        if (settled && status === 'accrued' && untouched) status = 'payable';
        if (!settled && (status !== 'accrued' || row.anomalyCode === 'INVOICE_NO_LONGER_PAID')) {
          anomaly = 'INVOICE_NO_LONGER_PAID';
          if (status === 'payable' && untouched && paid === 0n) status = 'accrued';
        } else if (parseCents(invoice.netAmount) !== parseCents(row.baseAmount)) {
          anomaly = 'BASE_CHANGED';
        }
      }
    }

    if (status !== row.status && status !== 'paid') plan.statusChanges.push({ commissionId: row.id, from: row.status, to: status });
    if (!fullyReversed && anomaly !== row.anomalyCode) plan.anomalies.push({ commissionId: row.id, code: anomaly });
  }

  // Note di credito emesse: nessuna provvigione; un esame se il cliente ha righe di maturato con un fatto d'origine
  // non successivo alla nota (una nota non può riguardare fatture emesse dopo di lei).
  const reviewed = new Set(input.reviewedCreditNoteIds);
  for (const note of input.invoices) {
    if (note.documentType !== 'credit_note' || note.missing || !note.clientId || reviewed.has(note.id)) continue;
    const first = clientFirstOrigin.get(note.clientId);
    if (first !== undefined && first <= note.issueDate) plan.openReviews.push({ creditNoteId: note.id, clientId: note.clientId });
  }
  return plan;
}

function minNonNegative(a: bigint, b: bigint): bigint {
  const value = a < b ? a : b;
  return value < 0n ? 0n : value;
}
