// Uscite a gruppi (puntata 99): le uscite da classificare che si ripetono con lo stesso testo si guardano insieme, e ogni
// uscita porta al più un segnale quando sembra già contata altrove (giroconto o fattura ricevuta). Regole pure: gruppi,
// segnali e precedente si calcolano alla lettura e non si salvano mai. Un segnale non blocca nulla e non classifica
// nulla: il codice lo mostra, la decisione è sempre del proprietario. Un falso «già in una fattura» farebbe sparire un
// costo vero: per questo la prova del fornitore chiede parole distintive, mai parole comuni né il nome dell'azienda.
import { createHash } from 'node:crypto';
import { amountToCents, centsToAmount } from './camt053-rules.js';
import { daysApart } from './internal-transfer-rules.js';
import { comparableCents, invoiceIsCited, movementCitations, nameSimilarity, nameTokens } from './payment-match-rules.js';

/** Uscite da classificare lette al più per comporre i gruppi: oltre, la risposta lo dice (`truncated`). */
export const EXPENSE_GROUP_MOVEMENT_LIMIT = 5000;
/** «Sembra già in una fattura»: giorni al più tra il movimento e pagamento, scadenza o emissione (proposto). */
export const EXPENSE_SIGNAL_INVOICE_MAX_DAYS = 15;
/** Stesso importo senza prova del fornitore: giorni al più (proposto). */
export const EXPENSE_SIGNAL_SAME_AMOUNT_MAX_DAYS = 5;
/** Fornitore con fatture emesse entro questi giorni dal movimento (proposto; fatture cumulative). */
export const EXPENSE_SIGNAL_SUPPLIER_MAX_DAYS = 60;
/** Somiglianza minima tra le parole distintive dei due nomi (proposta). */
export const EXPENSE_SIGNAL_NAME_SIMILARITY = 67;

/** Segnali nell'ordine di precedenza: ogni uscita ne ha al più uno. */
export const EXPENSE_SIGNAL_KINDS = ['TRANSFER_CANDIDATE', 'IN_RECEIVED_INVOICE', 'SAME_AMOUNT_INVOICE', 'SUPPLIER_HAS_INVOICES'] as const;
export type ExpenseSignalKind = (typeof EXPENSE_SIGNAL_KINDS)[number];

// ---------------------------------------------------------------------------------------------------------------
// Testo e chiave del gruppo
// ---------------------------------------------------------------------------------------------------------------

/** Nome del gruppo delle uscite senza un testo utile. */
export const EXPENSE_GROUP_NO_TEXT_LABEL = 'Senza descrizione';

export interface GroupableMovement {
  id: string;
  bookingDate: string;
  entryKind: 'transaction' | 'fee';
  counterpartyName: string | null;
  remittance: string | null;
}

/**
 * Testo normalizzato: senza accenti, minuscolo, separato su ciò che non è lettera o cifra, tolte le parole con una cifra
 * (codici, date, numeri di mandato). Per intero, mai i primi caratteri: due beneficiari diversi restano diversi.
 */
export function normalizeGroupText(value: string | null): string {
  if (value === null) return '';
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token !== '' && !/\p{N}/u.test(token))
    .join(' ');
}

/** Il testo che fa il gruppo: la controparte, altrimenti (assente o di soli codici) la causale; null se nessuno dei due. */
function groupSource(movement: Pick<GroupableMovement, 'counterpartyName' | 'remittance'>): { text: string; original: string } | null {
  for (const original of [movement.counterpartyName, movement.remittance]) {
    const text = normalizeGroupText(original);
    if (original !== null && text !== '') return { text, original };
  }
  return null;
}

export const EXPENSE_GROUP_KEY_PATTERN = /^[0-9a-f]{32}$/;

/** Chiave del gruppo: impronta del tipo e del testo normalizzato. Sta nell'indirizzo al posto del nome, che è un dato. */
export function expenseGroupKey(movement: Pick<GroupableMovement, 'entryKind' | 'counterpartyName' | 'remittance'>): string {
  const source = groupSource(movement);
  return createHash('sha256')
    .update(`${movement.entryKind}|${source?.text ?? ''}`, 'utf8')
    .digest('hex')
    .slice(0, 32);
}

/** Nome mostrato: il testo originale senza le parole con una cifra; «Senza descrizione» se non resta nulla. */
export function expenseGroupLabel(movement: Pick<GroupableMovement, 'counterpartyName' | 'remittance'>): string {
  const source = groupSource(movement);
  if (source === null) return EXPENSE_GROUP_NO_TEXT_LABEL;
  const words = source.original.split(/\s+/).filter((word) => word !== '' && !/\p{N}/u.test(word));
  const label = words
    .join(' ')
    .replace(/[\s,;:.\-–—/*#(]+$/u, '')
    .trim();
  // parole tutte attaccate a una cifra («SDD/2026/ACQUA»): vale il testo normalizzato
  return label === '' || normalizeGroupText(label) === '' ? source.text : label;
}

// ---------------------------------------------------------------------------------------------------------------
// Segnali
// ---------------------------------------------------------------------------------------------------------------

export interface SignalMovement extends GroupableMovement {
  /** Importo col segno (negativo). */
  amount: string;
  currency: string;
  originalAmount: string | null;
  originalCurrency: string | null;
  details: string | null;
}

/** Rata valida di una fattura ricevuta (mai nota di credito), senza abbinamenti confermati; pagata o no. */
export interface SignalInstallment {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  supplierId: string | null;
  supplierName: string | null;
  amount: string;
  currency: string;
  paidOn: string | null;
  dueDate: string | null;
  issueDate: string | null;
  /** Imponibile del documento nella valuta della rata; null se il documento è in un'altra valuta. */
  invoiceNet: string | null;
  invoiceTotal: string;
  /** Rate valide del documento. */
  invoiceInstallments: number;
}

/** Su che cosa combacia l'importo: il totale (la rata) o l'imponibile di una fattura in inversione contabile. */
export const EXPENSE_SIGNAL_MATCHED_ON = ['total', 'net'] as const;
export type ExpenseSignalMatchedOn = (typeof EXPENSE_SIGNAL_MATCHED_ON)[number];

/** Fattura ricevuta valida, per il segnale sul fornitore. */
export interface SignalInvoice {
  supplierId: string;
  supplierName: string;
  issueDate: string;
}

export interface ExpenseSignal {
  kind: ExpenseSignalKind;
  /** Fattura che spiega l'uscita (`IN_RECEIVED_INVOICE`, `SAME_AMOUNT_INVOICE`). */
  invoice: { id: string; number: string; supplierName: string | null; issueDate: string | null; daysApart: number; matchedOn: ExpenseSignalMatchedOn } | null;
  /** Fornitore con fatture vicine (`SUPPLIER_HAS_INVOICES`): quante ne ha emesse entro i giorni proposti. */
  supplier: { id: string; name: string; invoiceCount: number } | null;
}

/** Parole che non distinguono un fornitore da un altro: da sole non sono mai una prova. */
const GENERIC_NAME_WORDS: ReadonlySet<string> = new Set([
  // banca e pagamenti
  'paypal', 'pagamento', 'pagamenti', 'payment', 'payments', 'pay', 'addebito', 'addebiti', 'diretto', 'disposto', 'favore', 'bonifico', 'bonifici',
  'istantaneo', 'sepa', 'sdd', 'mandato', 'carta', 'carte', 'card', 'pos', 'visa', 'mastercard', 'banca', 'banco', 'bank', 'commissione', 'commissioni',
  'spesa', 'spese', 'costo', 'costi', 'canone', 'rata', 'saldo', 'acconto', 'fattura', 'fatture', 'invoice', 'ordine', 'order', 'rinnovo',
  'abbonamento', 'acquisto', 'acquisti', 'prelievo', 'versamento', 'delega', 'imposta', 'imposte', 'tributi',
  // attività e forme comuni
  'servizi', 'servizio', 'service', 'services', 'group', 'gruppo', 'holding', 'solutions', 'solution', 'soluzioni', 'consulting', 'consulenza',
  'consulenze', 'software', 'system', 'systems', 'sistemi', 'digital', 'digitale', 'tech', 'technology', 'technologies', 'tecnologie', 'informatica',
  'cloud', 'web', 'online', 'internet', 'media', 'marketing', 'studio', 'studi', 'associati', 'associato', 'agenzia', 'impresa', 'societa', 'azienda',
  'ditta', 'fornitura', 'forniture', 'commerciale', 'trading', 'store', 'shop', 'negozio', 'business', 'energia', 'energy', 'assicurazioni',
  'responsabilita', 'limitata', 'semplificata', 'partners', 'partner', 'platform', 'platforms', 'nuova', 'nuovo', 'new',
  // forme e sedi: solo qui, non tra le parole escluse dalla riconciliazione
  'pbc', 'succursale', 'branch', 'filiale', 'sede', 'unico', 'uninominale', 'rl', 'sca', 'cie',
  // luoghi
  'italia', 'italy', 'italiana', 'italiane', 'italiani', 'italiano', 'europa', 'europe', 'european', 'emea', 'ireland', 'irlanda', 'luxembourg', 'international',
  'internazionale', 'eu', 'ue', 'uk', 'us', 'usa', 'global', 'world', 'milano', 'roma', 'napoli', 'torino', 'nord', 'sud', 'san', 'santa',
  // parole vuote che il confronto dei nomi non toglie
  'da', 'per', 'con', 'su', 'al', 'alla', 'dal', 'dalla', 'nel', 'nella', 'in', 'ed', 'et', 'via', 'gli', 'vostra', 'vostro', 'www',
]);

/** Nome senza il dominio: «Alfaweb.it» e «www.alfaweb.com» sono «alfaweb», non «alfawebit». */
const withoutDomain = (value: string): string =>
  value.replace(/\bwww\./gi, '').replace(/([\p{L}\p{N}])\.(?:it|com|eu|net|org|io|cloud|ie|de|fr|es)(?![\p{L}\p{N}.])/giu, '$1');

/** Parole di un testo che non sono generiche, né del nome dell'azienda, né codici: anche quelle di due lettere. */
const ownWords = (value: string | null, company: ReadonlySet<string>): string[] =>
  value === null ? [] : nameTokens(withoutDomain(value)).filter((token) => !/\d/.test(token) && !GENERIC_NAME_WORDS.has(token) && !company.has(token));

/** Un nome scritto attaccato o staccato si confronta solo se, tutto attaccato, ha almeno queste lettere. */
const COMPACT_NAME_MIN_LENGTH = 5;

interface ComparableName {
  /** Parole distintive: almeno tre lettere. */
  tokens: string[];
  /** Parole di due lettere («ai»): da sole non provano nulla, ma distinguono «Open AI» da «Open Bar». */
  short: string[];
  /** Tutte le parole attaccate, nell'ordine: «open ai» ⇒ «openai». */
  compact: string;
}

function comparableName(value: string | null, company: ReadonlySet<string>): ComparableName {
  const words = ownWords(value, company);
  return { tokens: words.filter((word) => word.length >= 3), short: words.filter((word) => word.length < 3), compact: words.join('') };
}

const hasName = (name: ComparableName): boolean => name.tokens.length > 0 || name.compact.length >= COMPACT_NAME_MIN_LENGTH;

interface MovementNames {
  counterparty: ComparableName;
  /** Parole della causale e dei dettagli, anche di due lettere. */
  texts: ReadonlySet<string>;
}

/** Tutte le parole di `name` stanno in `words`; se la parola distintiva è una sola contano anche quelle di due lettere. */
const coveredBy = (name: ComparableName, words: ReadonlySet<string>): boolean =>
  name.tokens.length > 0 && name.tokens.every((token) => words.has(token)) && (name.tokens.length > 1 || name.short.every((word) => words.has(word)));

const wordsOf = (name: ComparableName): ReadonlySet<string> => new Set([...name.tokens, ...name.short]);

/** Stesso nome scritto attaccato o staccato («OpenAI», «OPEN AI»): uguaglianza intera, mai una sottostringa. */
function sameCompactName(a: ComparableName, b: ComparableName): boolean {
  if (a.compact.length < COMPACT_NAME_MIN_LENGTH) return false;
  return a.compact === b.compact || b.tokens.includes(a.compact);
}

/**
 * Il fornitore è riconosciuto nel movimento, solo sulle parole distintive: tutte quelle di un nome stanno nell'altro,
 * oppure i due nomi sono molto simili, oppure sono lo stesso nome scritto attaccato o staccato, oppure tutte quelle del
 * fornitore stanno in causale e dettagli (una sola parola vale nel testo libero solo se ha almeno quattro lettere).
 * «Mario Rossi» e «Mario Bianchi» non bastano.
 */
function supplierNamed({ counterparty, texts }: MovementNames, supplier: ComparableName): boolean {
  if (sameCompactName(supplier, counterparty)) return true;
  if (coveredBy(supplier, wordsOf(counterparty)) || coveredBy(counterparty, wordsOf(supplier))) return true;
  const several = supplier.tokens.length > 1 && counterparty.tokens.length > 1;
  if (several && nameSimilarity(counterparty.tokens.join(' '), supplier.tokens.join(' ')) >= EXPENSE_SIGNAL_NAME_SIMILARITY) return true;
  return coveredBy(supplier, texts) && (supplier.tokens.length > 1 || (supplier.tokens[0] as string).length >= 4);
}

/** Come `supplierNamed`, a partire dai testi: per le prove e per chi ha un solo movimento da guardare. */
export function supplierIsNamed(
  movement: Pick<SignalMovement, 'counterpartyName' | 'remittance' | 'details'>,
  supplierName: string | null,
  companyName: string | null,
): boolean {
  const company = new Set(nameTokens(companyName));
  return supplierNamed(movementNames(movement, company), comparableName(supplierName, company));
}

const movementNames = (movement: Pick<SignalMovement, 'counterpartyName' | 'remittance' | 'details'>, company: ReadonlySet<string>): MovementNames => ({
  counterparty: comparableName(movement.counterpartyName, company),
  texts: new Set([...ownWords(movement.remittance, company), ...ownWords(movement.details, company)]),
});

/**
 * Imponibile da confrontare oltre alla rata: i fornitori esteri fatturano senza IVA e in Fatture in Cloud il totale ha
 * l'IVA integrata, che dalla banca non passa. Solo con una rata unica uguale al totale e un imponibile diverso.
 */
function reverseChargeNet(installment: SignalInstallment): bigint | null {
  if (installment.invoiceNet === null || installment.invoiceInstallments !== 1) return null;
  const net = amountToCents(installment.invoiceNet);
  const total = amountToCents(installment.invoiceTotal);
  return net > 0n && net !== total && amountToCents(installment.amount) === total ? net : null;
}

/** Giorni tra il movimento e la data più vicina della rata; `paid` è la distanza dal pagamento, se c'è, e rompe le parità. */
function installmentDistance(movement: SignalMovement, installment: SignalInstallment): { days: number; paid: number } {
  const distance = (date: string | null) => (date === null ? Number.MAX_SAFE_INTEGER : daysApart(movement.bookingDate, date));
  const paid = distance(installment.paidOn ?? installment.dueDate);
  return { days: Math.min(distance(installment.paidOn), distance(installment.dueDate), distance(installment.issueDate)), paid };
}

interface Candidate {
  movement: SignalMovement;
  installment: SignalInstallment;
  days: number;
  paid: number;
  matchedOn: ExpenseSignalMatchedOn;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Assegnazione uno a uno: una rata spiega una sola uscita e un'uscita ha una sola rata. Prima le coppie più vicine; a
 * parità quella sul totale, poi la più vicina al pagamento, poi gli identificativi, così il risultato non dipende dall'ordine di lettura.
 */
function assign(candidates: Candidate[], usedMovements: Set<string>, usedInstallments: Set<string>): Candidate[] {
  const chosen: Candidate[] = [];
  const ordered = [...candidates].sort(
    (a, b) => a.days - b.days || Number(a.matchedOn === 'net') - Number(b.matchedOn === 'net') || a.paid - b.paid || byText(a.movement.id, b.movement.id) || byText(a.installment.id, b.installment.id),
  );
  for (const candidate of ordered) {
    if (usedMovements.has(candidate.movement.id) || usedInstallments.has(candidate.installment.id)) continue;
    usedMovements.add(candidate.movement.id);
    usedInstallments.add(candidate.installment.id);
    chosen.push(candidate);
  }
  return chosen;
}

export interface ExpenseSignalInput {
  /** Uscite da classificare: TUTTE, prima di ogni filtro, così un segnale non cambia con il filtro. */
  movements: readonly SignalMovement[];
  /**
   * Uscite che il proprietario ha già detto «non è una spesa»: non ricevono un segnale ma tengono la loro fattura, così
   * una seconda uscita uguale non eredita la fattura della prima quando la prima è stata classificata.
   */
  settled: readonly SignalMovement[];
  /** Uscite con una proposta di giroconto. */
  transferCandidates: ReadonlySet<string>;
  installments: readonly SignalInstallment[];
  invoices: readonly SignalInvoice[];
  /** Nome dell'azienda: le sue parole non provano mai un fornitore. */
  companyName: string | null;
}

/** Segnale di ogni uscita, per identificativo; un'uscita senza segnale non c'è. Le commissioni non hanno segnali. */
export function expenseSignals(input: ExpenseSignalInput): Map<string, ExpenseSignal> {
  const signals = new Map<string, ExpenseSignal>();
  const company = new Set(nameTokens(input.companyName));
  const open: SignalMovement[] = [];
  for (const movement of input.movements) {
    if (movement.entryKind === 'fee') continue;
    if (input.transferCandidates.has(movement.id)) signals.set(movement.id, { kind: 'TRANSFER_CANDIDATE', invoice: null, supplier: null });
    else open.push(movement);
  }

  const supplierNames = new Map<string | null, ComparableName>();
  const nameOf = (name: string | null): ComparableName => {
    const known = supplierNames.get(name);
    if (known) return known;
    const comparable = comparableName(name, company);
    supplierNames.set(name, comparable);
    return comparable;
  };

  // rate per valuta e importo: ogni uscita guarda solo quelle del suo importo, sul totale o sull'imponibile
  const byAmount = new Map<string, Array<{ installment: SignalInstallment; matchedOn: ExpenseSignalMatchedOn }>>();
  const index = (installment: SignalInstallment, cents: bigint, matchedOn: ExpenseSignalMatchedOn) => {
    const key = `${installment.currency}|${cents}`;
    const list = byAmount.get(key);
    if (list) list.push({ installment, matchedOn });
    else byAmount.set(key, [{ installment, matchedOn }]);
  };
  for (const installment of input.installments) {
    const cents = amountToCents(installment.amount);
    if (cents <= 0n) continue;
    index(installment, cents, 'total');
    const net = reverseChargeNet(installment);
    if (net !== null) index(installment, net, 'net');
  }

  const openIds = new Set(open.map((movement) => movement.id));
  const names = new Map<string, MovementNames>();
  const proven: Candidate[] = [];
  const sameAmount: Candidate[] = [];
  for (const movement of [...open, ...input.settled.filter((row) => row.entryKind !== 'fee' && !openIds.has(row.id))]) {
    const own = movementNames(movement, company);
    names.set(movement.id, own);
    const citations = movementCitations(movement).filter((citation) => citation.strength === 'strong');
    for (const currency of new Set([movement.currency, ...(movement.originalCurrency === null ? [] : [movement.originalCurrency])])) {
      const cents = comparableCents(movement, currency);
      if (cents === null) continue;
      for (const { installment, matchedOn } of byAmount.get(`${currency}|${cents}`) ?? []) {
        const { days, paid } = installmentDistance(movement, installment);
        const cited = invoiceIsCited(installment, citations);
        // un movimento che cita un'altra fattura non è spiegato da questa, anche se il fornitore è lo stesso
        const proof = cited || (citations.length === 0 && supplierNamed(own, nameOf(installment.supplierName)));
        if (proof && days <= EXPENSE_SIGNAL_INVOICE_MAX_DAYS) proven.push({ movement, installment, days, paid, matchedOn });
        // sull'imponibile serve sempre la prova: senza, un importo simile non dice nulla
        else if (matchedOn === 'total' && days <= EXPENSE_SIGNAL_SAME_AMOUNT_MAX_DAYS && openIds.has(movement.id)) sameAmount.push({ movement, installment, days, paid, matchedOn });
      }
    }
  }

  const usedMovements = new Set<string>();
  const usedInstallments = new Set<string>();
  const register = (kind: 'IN_RECEIVED_INVOICE' | 'SAME_AMOUNT_INVOICE', chosen: Candidate[]) => {
    for (const { movement, installment, days, matchedOn } of chosen) {
      if (!openIds.has(movement.id)) continue;
      signals.set(movement.id, {
        kind,
        invoice: {
          id: installment.invoiceId,
          number: installment.invoiceNumber,
          supplierName: installment.supplierName,
          issueDate: installment.issueDate,
          daysApart: days,
          matchedOn,
        },
        supplier: null,
      });
    }
  };
  register('IN_RECEIVED_INVOICE', assign(proven, usedMovements, usedInstallments));
  // solo le uscite e le rate rimaste libere: una rata già spiegata non vale una seconda volta
  register('SAME_AMOUNT_INVOICE', assign(sameAmount, usedMovements, usedInstallments));

  const suppliers = new Map<string, { id: string; name: string; comparable: ComparableName; dates: string[] }>();
  for (const invoice of input.invoices) {
    const known = suppliers.get(invoice.supplierId);
    if (known) known.dates.push(invoice.issueDate);
    else {
      const comparable = nameOf(invoice.supplierName);
      if (hasName(comparable)) suppliers.set(invoice.supplierId, { id: invoice.supplierId, name: invoice.supplierName, comparable, dates: [invoice.issueDate] });
    }
  }
  const orderedSuppliers = [...suppliers.values()].sort((a, b) => byText(a.id, b.id));
  for (const movement of open) {
    if (signals.has(movement.id)) continue;
    const own = names.get(movement.id) as MovementNames;
    let best: ExpenseSignal['supplier'] = null;
    for (const supplier of orderedSuppliers) {
      if (!supplierNamed(own, supplier.comparable)) continue;
      const invoiceCount = supplier.dates.filter((date) => daysApart(movement.bookingDate, date) <= EXPENSE_SIGNAL_SUPPLIER_MAX_DAYS).length;
      if (invoiceCount > (best?.invoiceCount ?? 0)) best = { id: supplier.id, name: supplier.name, invoiceCount };
    }
    if (best) signals.set(movement.id, { kind: 'SUPPLIER_HAS_INVOICES', invoice: null, supplier: best });
  }
  return signals;
}

// ---------------------------------------------------------------------------------------------------------------
// Gruppi e precedente
// ---------------------------------------------------------------------------------------------------------------

/** Classificazione in vigore (l'ultima versione, non annullata) di un'uscita. */
export interface ClassifiedMovement extends GroupableMovement {
  outcome: 'expense' | 'not_expense';
  categoryId: string | null;
  categoryName: string | null;
  /** La categoria è ancora nell'elenco di Fatture in Cloud: si può scegliere. */
  categorySelectable: boolean;
  reason: string | null;
  classifiedAt: string;
}

/** Che cosa ha deciso il proprietario l'ultima volta per uscite con la stessa chiave, e quante per esito. */
export interface ExpenseGroupPrecedent {
  outcome: 'expense' | 'not_expense';
  categoryId: string | null;
  categoryName: string | null;
  categorySelectable: boolean;
  reason: string | null;
  classifiedAt: string;
  expenseCount: number;
  notExpenseCount: number;
}

export function expensePrecedents(classified: readonly ClassifiedMovement[]): Map<string, ExpenseGroupPrecedent> {
  const latest = new Map<string, { row: ClassifiedMovement; expense: number; notExpense: number }>();
  for (const row of classified) {
    const key = expenseGroupKey(row);
    const known = latest.get(key);
    const entry = known ?? { row, expense: 0, notExpense: 0 };
    if (row.outcome === 'expense') entry.expense += 1;
    else entry.notExpense += 1;
    const newer = byText(row.classifiedAt, entry.row.classifiedAt) || byText(row.id, entry.row.id);
    if (newer > 0) entry.row = row;
    if (!known) latest.set(key, entry);
  }
  return new Map(
    [...latest].map(([key, { row, expense, notExpense }]) => [
      key,
      {
        outcome: row.outcome,
        categoryId: row.categoryId,
        categoryName: row.categoryName,
        categorySelectable: row.categorySelectable,
        reason: row.reason,
        classifiedAt: row.classifiedAt,
        expenseCount: expense,
        notExpenseCount: notExpense,
      },
    ]),
  );
}

export interface ExpenseGroupTotals {
  count: number;
  /** Somma in euro col segno (negativa), in centesimi esatti. */
  amount: string;
  otherCurrencies: { currency: string; count: number; total: string }[];
  bySignal: Record<ExpenseSignalKind, number>;
  withoutSignal: number;
}

/** Conteggio, somme e segnali di un insieme di uscite. `count` comprende anche le altre valute, sommate a parte. */
export function expenseGroupTotals(movements: readonly SignalMovement[], signals: ReadonlyMap<string, ExpenseSignal>): ExpenseGroupTotals {
  const sums = new Map<string, { count: number; cents: bigint }>();
  const bySignal: Record<ExpenseSignalKind, number> = { TRANSFER_CANDIDATE: 0, IN_RECEIVED_INVOICE: 0, SAME_AMOUNT_INVOICE: 0, SUPPLIER_HAS_INVOICES: 0 };
  let withoutSignal = 0;
  for (const movement of movements) {
    const sum = sums.get(movement.currency) ?? { count: 0, cents: 0n };
    sums.set(movement.currency, { count: sum.count + 1, cents: sum.cents + amountToCents(movement.amount) });
    const signal = signals.get(movement.id);
    if (signal) bySignal[signal.kind] += 1;
    else withoutSignal += 1;
  }
  return {
    count: movements.length,
    amount: centsToAmount(sums.get('EUR')?.cents ?? 0n),
    otherCurrencies: [...sums]
      .filter(([currency]) => currency !== 'EUR')
      .sort(([a], [b]) => byText(a, b))
      .map(([currency, sum]) => ({ currency, count: sum.count, total: centsToAmount(sum.cents) })),
    bySignal,
    withoutSignal,
  };
}

export interface ExpenseGroup<Movement extends SignalMovement = SignalMovement> extends ExpenseGroupTotals {
  key: string;
  label: string;
  entryKind: 'transaction' | 'fee';
  /** Nessun testo utile: il gruppo «Senza descrizione». */
  withoutText: boolean;
  firstDate: string;
  lastDate: string;
  /** Dalla più recente. */
  movements: Movement[];
}

/** Gruppi delle uscite date: prima i più numerosi, poi la somma in euro più alta, poi nome e chiave. */
export function composeExpenseGroups<Movement extends SignalMovement>(movements: readonly Movement[], signals: ReadonlyMap<string, ExpenseSignal>): ExpenseGroup<Movement>[] {
  const byKey = new Map<string, Movement[]>();
  for (const movement of movements) {
    const key = expenseGroupKey(movement);
    const list = byKey.get(key);
    if (list) list.push(movement);
    else byKey.set(key, [movement]);
  }
  return [...byKey]
    .map(([key, rows]) => {
      const ordered = [...rows].sort((a, b) => byText(b.bookingDate, a.bookingDate) || byText(b.id, a.id));
      const last = ordered[0] as Movement;
      return {
        key,
        label: expenseGroupLabel(last),
        entryKind: last.entryKind,
        withoutText: groupSource(last) === null,
        firstDate: (ordered.at(-1) as Movement).bookingDate,
        lastDate: last.bookingDate,
        movements: ordered,
        ...expenseGroupTotals(ordered, signals),
      };
    })
    .sort((a, b) => {
      if (a.count !== b.count) return b.count - a.count;
      const amounts = amountToCents(a.amount) - amountToCents(b.amount);
      if (amounts !== 0n) return amounts < 0n ? -1 : 1;
      return byText(a.label, b.label) || byText(a.key, b.key);
    });
}
