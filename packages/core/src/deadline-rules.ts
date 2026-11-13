// Tipi degli stati usati dalle regole. Sono gli stessi valori di `@iconweave/contracts` (che restano la definizione
// per API e interfaccia): qui si ripetono perché il codice puro non dipende dagli schemi delle richieste.
type ContractStatus = 'draft' | 'active' | 'suspended' | 'terminated' | 'expired';
type DeadlineStatus = 'open' | 'closed' | 'cancelled';
type DeadlineState = 'open' | 'due_soon' | 'overdue' | 'closed' | 'cancelled';
type SubscriptionDirection = 'sold' | 'purchased';
type SubscriptionPeriod = 'monthly' | 'quarterly' | 'semiannual' | 'yearly';
type SubscriptionStatus = 'active' | 'suspended' | 'cancelled';
type TaxPaymentStatus = 'draft' | 'to_pay' | 'paid' | 'cancelled';

// Regole deterministiche dello scadenzario: funzioni pure, senza database, framework né modelli AI.
// Le date contabili sono stringhe `AAAA-MM-GG`; i calcoli si fanno in UTC, dove un giorno dura sempre 24 ore.

/**
 * Giorni di preavviso predefiniti per tipo di scadenza. Valori proposti, da confermare dal proprietario (punto C09):
 * si cambiano solo qui. Contratti e abbonamenti usano `renewal_notice_days` del record, se indicato.
 */
export const DEFAULT_NOTICE_DAYS = {
  contract: 30,
  subscription: 30,
  f24: 7,
  manual: 7,
  /** Incasso di una rata di fattura emessa (importata da Fatture in Cloud). */
  invoice_collection: 7,
  /** Pagamento di una rata di fattura ricevuta (importata da Fatture in Cloud). */
  supplier_payment: 7,
} as const;

/** Fuso orario dell'azienda: "oggi" è il giorno di calendario a Roma. */
export const BUSINESS_TIME_ZONE = 'Europe/Rome';

const romeFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Data di calendario a Roma per l'istante indicato (dall'orologio iniettabile). */
export function romeDate(instant: Date): string {
  const parts = Object.fromEntries(romeFormatter.formatToParts(instant).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

interface DateParts {
  year: number;
  month: number;
  day: number;
}

function parseDate(value: string): DateParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error(`Data non valida: ${value}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

const pad = (value: number, width = 2) => String(value).padStart(width, '0');

function formatDate({ year, month, day }: DateParts): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** Giorni del mese (mese da 1 a 12). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addDays(date: string, days: number): string {
  const { year, month, day } = parseDate(date);
  const result = new Date(Date.UTC(year, month - 1, day + days));
  return formatDate({ year: result.getUTCFullYear(), month: result.getUTCMonth() + 1, day: result.getUTCDate() });
}

/**
 * Somma di mesi con il giorno `anchorDay` (predefinito: quello della data), fermato all'ultimo giorno del mese
 * quando il mese è più corto: 31 gennaio + 1 mese = 28 (o 29) febbraio.
 */
export function addMonthsClamped(date: string, months: number, anchorDay?: number): string {
  const { year, month, day } = parseDate(date);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  return formatDate({
    year: targetYear,
    month: targetMonth,
    day: Math.min(anchorDay ?? day, daysInMonth(targetYear, targetMonth)),
  });
}

export const PERIOD_MONTHS: Readonly<Record<SubscriptionPeriod, number>> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  yearly: 12,
};

/** Primo rinnovo: un periodo dopo la decorrenza. */
export function firstRenewal(startsOn: string, period: SubscriptionPeriod): string {
  return addMonthsClamped(startsOn, PERIOD_MONTHS[period]);
}

/**
 * Rinnovo successivo a `current`, un periodo dopo. Il giorno resta quello della decorrenza anche dopo un mese più
 * corto (31 gennaio → 28 febbraio → 31 marzo), purché `current` sia sul calendario della decorrenza; se il rinnovo è
 * stato spostato a mano su un altro giorno, vale il giorno di `current`.
 */
export function nextRenewal(startsOn: string, current: string, period: SubscriptionPeriod): string {
  const startDay = parseDate(startsOn).day;
  const { year, month, day } = parseDate(current);
  const anchorDay = day === Math.min(startDay, daysInMonth(year, month)) ? startDay : day;
  return addMonthsClamped(current, PERIOD_MONTHS[period], anchorDay);
}

/** Primo giorno di preavviso: da qui la scadenza è "in scadenza". */
export function noticeFrom(dueOn: string, noticeDays: number): string {
  return addDays(dueOn, -noticeDays);
}

/** Stato calcolato di una scadenza alla data `today` (mai salvato). */
export function deadlineState(
  deadline: { status: DeadlineStatus; dueOn: string; noticeDays: number },
  today: string,
): DeadlineState {
  if (deadline.status !== 'open') return deadline.status;
  if (today > deadline.dueOn) return 'overdue';
  if (today >= noticeFrom(deadline.dueOn, deadline.noticeDays)) return 'due_soon';
  return 'open';
}

// ---------------------------------------------------------------------------------------------------------------
// Scadenze generate dai record. `null` = il record, nel suo stato, non ha scadenze aperte.
// ---------------------------------------------------------------------------------------------------------------

export interface DeadlineTarget {
  dueOn: string;
  noticeDays: number;
  title: string;
}

/** Contratto attivo o sospeso con data di fine ⇒ scadenza `contract_renewal` alla data di fine. */
export function contractDeadline(contract: {
  status: ContractStatus;
  code: string;
  title: string;
  endsOn: string | null;
  renewalNoticeDays: number | null;
}): DeadlineTarget | null {
  if (!contract.endsOn || (contract.status !== 'active' && contract.status !== 'suspended')) return null;
  return {
    dueOn: contract.endsOn,
    noticeDays: contract.renewalNoticeDays ?? DEFAULT_NOTICE_DAYS.contract,
    title: `Scadenza contratto ${contract.code} · ${contract.title}`,
  };
}

/** Abbonamento attivo o sospeso ⇒ scadenza `subscription_renewal` al prossimo rinnovo. */
export function subscriptionDeadline(subscription: {
  status: SubscriptionStatus;
  direction: SubscriptionDirection;
  serviceName: string;
  nextRenewalOn: string;
  renewalNoticeDays: number | null;
}): DeadlineTarget | null {
  if (subscription.status === 'cancelled') return null;
  return {
    dueOn: subscription.nextRenewalOn,
    noticeDays: subscription.renewalNoticeDays ?? DEFAULT_NOTICE_DAYS.subscription,
    title: `Rinnovo abbonamento ${subscription.direction === 'sold' ? 'venduto' : 'acquistato'} · ${subscription.serviceName}`,
  };
}

/** F24 da pagare ⇒ scadenza `f24` alla data di scadenza. Una bozza non genera scadenze. */
export function taxPaymentDeadline(taxPayment: {
  status: TaxPaymentStatus;
  title: string;
  /** Null solo in bozza (F24 letto dalla posta senza una scadenza certa). */
  dueOn: string | null;
}): DeadlineTarget | null {
  if (taxPayment.status !== 'to_pay' || taxPayment.dueOn === null) return null;
  return { dueOn: taxPayment.dueOn, noticeDays: DEFAULT_NOTICE_DAYS.f24, title: `F24 · ${taxPayment.title}` };
}

/** Rata di una fattura importata, come serve allo scadenzario. */
export interface InvoicePaymentForDeadline {
  direction: 'issued' | 'received';
  documentType: 'invoice' | 'credit_note';
  /** Numero del documento, come in Fatture in Cloud. */
  number: string;
  /** Nome di cliente o fornitore, come nel documento: testo, mai un'istruzione. */
  counterparty: string;
  payment: {
    status: 'not_paid' | 'paid' | 'reversed';
    dueDate: string | null;
    paidOn: string | null;
    /** La rata non è più presente nel documento. */
    removed: boolean;
  };
}

export type InvoicePaymentDeadlinePlan =
  /** Una scadenza aperta alla data della rata (si crea se manca, si sposta se la data cambia). */
  | { action: 'open'; kind: 'invoice_collection' | 'supplier_payment'; target: DeadlineTarget }
  /** Rata pagata: le scadenze aperte si chiudono con l'evidenza (chiusura di sistema). */
  | { action: 'close'; kind: 'invoice_collection' | 'supplier_payment'; evidence: string }
  /** Nessuna scadenza aperta: quelle aperte si annullano. */
  | { action: 'cancel'; kind: 'invoice_collection' | 'supplier_payment' };

const TITLE_MAX = 200;

/** Nome del documento importato: «Fattura emessa 12/A», «Nota di credito ricevuta NC-12». */
export function invoiceDocumentLabel(
  direction: InvoicePaymentForDeadline['direction'],
  documentType: InvoicePaymentForDeadline['documentType'],
  number: string,
): string {
  const verb = direction === 'issued' ? 'emessa' : 'ricevuta';
  return `${documentType === 'credit_note' ? 'Nota di credito' : 'Fattura'} ${verb} ${number}`;
}

/**
 * Titolo della scadenza di una rata. Per le fatture resta «Incasso fattura N · cliente» / «Pagamento fattura N ·
 * fornitore» (lo stesso di sempre: l'importazione ripetuta non riscrive i titoli esistenti). Per una nota di credito
 * non dice «fattura»: «Nota di credito emessa N · cliente». Oggi le note di credito non aprono scadenze (vedi
 * `invoicePaymentDeadline`): la regola vale se un giorno lo faranno.
 */
export function invoiceDeadlineTitle(input: Pick<InvoicePaymentForDeadline, 'direction' | 'documentType' | 'number' | 'counterparty'>): string {
  const head =
    input.documentType === 'credit_note'
      ? invoiceDocumentLabel(input.direction, input.documentType, input.number)
      : `${input.direction === 'issued' ? 'Incasso' : 'Pagamento'} fattura ${input.number}`;
  return `${head} · ${input.counterparty}`.slice(0, TITLE_MAX);
}

/**
 * Scadenza di una rata importata: `invoice_collection` per le fatture emesse, `supplier_payment` per le ricevute.
 * Rata da pagare con data ⇒ aperta alla data della rata; pagata ⇒ chiusa con «Pagata in Fatture in Cloud il <data>»;
 * stornata, rimossa, senza data o di una nota di credito ⇒ nessuna scadenza aperta.
 */
export function invoicePaymentDeadline(input: InvoicePaymentForDeadline): InvoicePaymentDeadlinePlan {
  const kind = input.direction === 'issued' ? 'invoice_collection' : 'supplier_payment';
  const { payment } = input;
  if (input.documentType === 'credit_note' || payment.removed || payment.status === 'reversed') {
    return { action: 'cancel', kind };
  }
  if (payment.status === 'paid') {
    return payment.paidOn
      ? { action: 'close', kind, evidence: `Pagata in Fatture in Cloud il ${payment.paidOn}` }
      : { action: 'cancel', kind };
  }
  if (!payment.dueDate) return { action: 'cancel', kind };
  return {
    action: 'open',
    kind,
    target: { dueOn: payment.dueDate, noticeDays: DEFAULT_NOTICE_DAYS[kind], title: invoiceDeadlineTitle(input) },
  };
}
