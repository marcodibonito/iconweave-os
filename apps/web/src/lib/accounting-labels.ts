// Nomi in italiano, colori e azioni mostrate per contratti, abbonamenti, F24 e scadenze.
// Stati e transizioni vengono dai contratti (CONTRACT_TRANSITIONS, stato calcolato delle scadenze): qui non si
// decide nulla, si sceglie solo come mostrarlo. Provato in accounting-labels.test.ts.
import {
  CONTRACT_TRANSITIONS,
  type ContractKind,
  type ContractStatus,
  type DeadlineKind,
  type DeadlineOrigin,
  type DeadlineState,
  type SubscriptionDirection,
  type SubscriptionPeriod,
  type SubscriptionStatus,
  type TaxPaymentResponse,
  type TaxPaymentSource,
  type TaxPaymentStatus,
} from '@iconweave/contracts';
import type { DayMark } from './calendar';
import type { Label } from './crm-labels';

// ——— Scadenze ———

/**
 * Stato calcolato dall'API, come si mostra: scaduta rosa-rosso, in scadenza arancione, aperta neutra, chiusa verde.
 * Il testo c'è sempre: il colore non è l'unico segnale.
 */
export const DEADLINE_STATE: Record<DeadlineState, Label> = {
  overdue: { label: 'Scaduta', tone: 'danger' },
  due_soon: { label: 'In scadenza', tone: 'orange' },
  open: { label: 'Aperta', tone: 'neutral' },
  closed: { label: 'Chiusa', tone: 'success' },
  cancelled: { label: 'Annullata', tone: 'neutral' },
};

export const DEADLINE_KIND: Record<DeadlineKind, string> = {
  contract_renewal: 'Rinnovo contratto',
  subscription_renewal: 'Rinnovo abbonamento',
  invoice_collection: 'Incasso fattura',
  supplier_payment: 'Pagamento fornitore',
  commission_payment: 'Pagamento provvigione',
  f24: 'F24',
  tax: 'Imposta',
  manual: 'Manuale',
};

/** Viste dello scadenzario mostrate, nell'ordine dei filtri; `open` è la predefinita (fuori dall'indirizzo). */
export const DEADLINE_VIEW_TABS = [
  { view: 'open', label: 'Aperte' },
  { view: 'due_soon', label: 'In scadenza' },
  { view: 'overdue', label: 'Scadute' },
  { view: 'closed', label: 'Chiuse' },
  { view: 'cancelled', label: 'Annullate' },
] as const;

export type DeadlineViewTab = (typeof DEADLINE_VIEW_TABS)[number]['view'];

const DAY_MS = 86_400_000;

/** Giorni tra due date `AAAA-MM-GG` (positivo se `to` è dopo `from`); `null` se una data è malformata. */
export function daysBetween(from: string, to: string): number | null {
  const parse = (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
  };
  const a = parse(from);
  const b = parse(to);
  return a === null || b === null ? null : Math.round((b - a) / DAY_MS);
}

/**
 * Giorni mancanti o di ritardo, rispetto alla data di oggi indicata dall'API. Solo per le scadenze aperte
 * (aperta, in scadenza, scaduta): per chiuse e annullate `null`. Non decide lo stato: lo descrive.
 */
export function dueText(dueOn: string, today: string, state: DeadlineState): string | null {
  if (state === 'closed' || state === 'cancelled') return null;
  const days = daysBetween(today, dueOn);
  if (days === null) return null;
  if (days === 0) return 'Scade oggi';
  if (days === 1) return 'Scade domani';
  if (days > 1) return `Tra ${days} giorni`;
  if (days === -1) return 'Scaduta da 1 giorno';
  return `Scaduta da ${-days} giorni`;
}

/** Pagina del record che ha generato la scadenza; `null` se il record non si trova o non ha ancora una pagina. */
export function originHref(origin: DeadlineOrigin | null): string | null {
  if (!origin || !origin.found) return null;
  const id = encodeURIComponent(origin.id);
  switch (origin.table) {
    case 'contracts':
      return `/contratti/${id}`;
    case 'subscriptions':
      return `/abbonamenti/${id}`;
    case 'tax_payments':
      return `/f24/${id}`;
    case 'invoice_payments':
      // L'origine è la rata: si va alla scheda della fattura a cui appartiene.
      return origin.invoiceId ? `/fatture/${encodeURIComponent(origin.invoiceId)}` : null;
    default:
      return null;
  }
}

/** Una scadenza si modifica e si annulla dallo scadenzario solo se è manuale (senza origine) e aperta. */
export const isManualDeadline = (deadline: { kind: DeadlineKind; origin: DeadlineOrigin | null }): boolean =>
  deadline.kind === 'manual' && deadline.origin === null;

/**
 * Giorni del calendario con almeno una scadenza aperta (aperta, in scadenza o scaduta, come dice l'API).
 * Il punto prende il colore della più urgente; la descrizione conta le scadenze del giorno.
 */
export function deadlineDayMarks(
  deadlines: ReadonlyArray<{ dueOn: string; state: DeadlineState }>,
  href?: (iso: string) => string,
): DayMark[] {
  const days = new Map<string, { overdue: number; due: number; open: number }>();
  for (const deadline of deadlines) {
    const key = deadline.state === 'overdue' ? 'overdue' : deadline.state === 'due_soon' ? 'due' : deadline.state === 'open' ? 'open' : null;
    if (!key) continue;
    const day = days.get(deadline.dueOn) ?? { overdue: 0, due: 0, open: 0 };
    day[key] += 1;
    days.set(deadline.dueOn, day);
  }
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([iso, day]) => {
      const total = day.overdue + day.due + day.open;
      const parts = [day.overdue ? `${day.overdue} scadut${day.overdue === 1 ? 'a' : 'e'}` : '', day.due ? `${day.due} in scadenza` : ''].filter(Boolean);
      const label = `${total} ${total === 1 ? 'scadenza aperta' : 'scadenze aperte'}${parts.length ? ` (${parts.join(', ')})` : ''}`;
      const tone: DayMark['tone'] = day.overdue ? 'overdue' : day.due ? 'due' : 'open';
      return href ? { iso, tone, label, href: href(iso) } : { iso, tone, label };
    });
}

// ——— Contratti ———

export const CONTRACT_STATUS: Record<ContractStatus, Label> = {
  draft: { label: 'Bozza', tone: 'accent' },
  active: { label: 'Attivo', tone: 'success' },
  suspended: { label: 'Sospeso', tone: 'warning' },
  terminated: { label: 'Cessato', tone: 'neutral' },
  expired: { label: 'Scaduto', tone: 'neutral' },
};

export const CONTRACT_STATUS_FILTER: Record<ContractStatus, string> = {
  draft: 'Bozze',
  active: 'Attivi',
  suspended: 'Sospesi',
  terminated: 'Cessati',
  expired: 'Scaduti',
};

export const CONTRACT_KIND: Record<ContractKind, string> = { one_off: 'Una tantum', recurring: 'Ricorrente' };

/** Cambio di stato di un contratto come lo mostra l'interfaccia: pulsante, testo della conferma, campi richiesti. */
export interface ContractMove {
  status: ContractStatus;
  label: string;
  confirm: string;
  /** Il modulo chiede la data di firma (attivazione di una bozza). */
  askSignedOn: boolean;
}

/**
 * Cambi di stato offerti: quelli di `CONTRACT_TRANSITIONS`. La firma, la sospensione e la cessazione avvengono
 * fuori dal sistema: i testi dicono che qui si registrano.
 */
export function contractMoves(status: ContractStatus): ContractMove[] {
  return CONTRACT_TRANSITIONS[status].map((target) => {
    switch (target) {
      case 'active':
        return status === 'draft'
          ? {
              status: target,
              label: 'Registra la firma',
              confirm: 'Il contratto diventa attivo dalla data di firma. Il sistema non firma nulla: registra una firma già avvenuta.',
              askSignedOn: true,
            }
          : { status: target, label: 'Registra la ripresa', confirm: 'Il contratto torna attivo.', askSignedOn: false };
      case 'suspended':
        return { status: target, label: 'Registra la sospensione', confirm: 'Il contratto risulta sospeso; si può riprendere.', askSignedOn: false };
      case 'terminated':
        return {
          status: target,
          label: status === 'draft' ? 'Segna come mai firmato' : 'Registra la cessazione',
          confirm: 'Il contratto risulta cessato: è uno stato finale, non si modifica più e la scadenza aperta si annulla.',
          askSignedOn: false,
        };
      case 'expired':
        return {
          status: target,
          label: 'Segna come scaduto',
          confirm: 'Il contratto risulta scaduto alla data di fine (deve essere indicata): è uno stato finale.',
          askSignedOn: false,
        };
      default:
        return { status: target, label: CONTRACT_STATUS[target].label, confirm: '', askSignedOn: false };
    }
  });
}

// ——— Abbonamenti ———

export const SUBSCRIPTION_DIRECTION: Record<SubscriptionDirection, { label: string; plural: string; tone: Label['tone'] }> = {
  sold: { label: 'Venduto', plural: 'Venduti', tone: 'high' },
  purchased: { label: 'Acquistato', plural: 'Acquistati', tone: 'medium' },
};

export const SUBSCRIPTION_PERIOD: Record<SubscriptionPeriod, string> = {
  monthly: 'Mensile',
  quarterly: 'Trimestrale',
  semiannual: 'Semestrale',
  yearly: 'Annuale',
};

export const SUBSCRIPTION_STATUS: Record<SubscriptionStatus, Label> = {
  active: { label: 'Attivo', tone: 'success' },
  suspended: { label: 'Sospeso', tone: 'warning' },
  cancelled: { label: 'Disdetto', tone: 'neutral' },
};

export const SUBSCRIPTION_STATUS_FILTER: Record<SubscriptionStatus, string> = {
  active: 'Attivi',
  suspended: 'Sospesi',
  cancelled: 'Disdetti',
};

// ——— F24 ———

export const TAX_PAYMENT_STATUS: Record<TaxPaymentStatus, Label> = {
  draft: { label: 'Bozza da confermare', tone: 'accent' },
  to_pay: { label: 'Da pagare', tone: 'orange' },
  paid: { label: 'Pagato', tone: 'success' },
  cancelled: { label: 'Annullato', tone: 'neutral' },
};

export const TAX_PAYMENT_STATUS_FILTER: Record<TaxPaymentStatus, string> = {
  draft: 'Bozze da confermare',
  to_pay: 'Da pagare',
  paid: 'Pagati',
  cancelled: 'Annullati',
};

export const TAX_PAYMENT_SOURCE: Record<TaxPaymentSource, string> = { manual: 'Inserito a mano', email: 'Da email' };

export const TAX_PAYMENT_SOURCE_FILTER: Record<TaxPaymentSource, string> = { manual: 'Inseriti a mano', email: 'Arrivati per email' };

/** Dato che manca a una bozza (arrivata per email, non letto con certezza dal PDF): nome del campo del modulo. */
export type TaxPaymentGap = 'amount' | 'dueOn';

/** Ciò che manca a una bozza per essere confermata; nulla fuori dalla bozza (l'API lo garantisce). */
export function taxPaymentGaps(taxPayment: Pick<TaxPaymentResponse, 'status' | 'amount' | 'dueOn'>): TaxPaymentGap[] {
  if (taxPayment.status !== 'draft') return [];
  const gaps: TaxPaymentGap[] = [];
  if (taxPayment.amount === null) gaps.push('amount');
  if (taxPayment.dueOn === null) gaps.push('dueOn');
  return gaps;
}

/** Ciò che manca, in una frase: «mancano importo e scadenza», «manca l'importo», «manca la scadenza». */
export function taxPaymentMissingText(gaps: readonly TaxPaymentGap[]): string {
  if (gaps.length > 1) return 'mancano importo e scadenza';
  return gaps[0] === 'amount' ? "manca l'importo" : 'manca la scadenza';
}

/** Stato mostrato: una bozza a cui manca qualcosa è «da compilare», non ancora «da confermare». */
export function taxPaymentStatusLabel(taxPayment: Pick<TaxPaymentResponse, 'status' | 'amount' | 'dueOn'>): Label {
  return taxPaymentGaps(taxPayment).length > 0 ? { label: 'Bozza da compilare', tone: 'warning' } : TAX_PAYMENT_STATUS[taxPayment.status];
}

/** Impronta SHA-256 del PDF, abbreviata ai primi 12 caratteri (quella intera resta nel titolo dell'elemento). */
export function shortChecksum(value: string | null): string | null {
  if (value === null) return null;
  return value.length > 12 ? `${value.slice(0, 12)}…` : value;
}

/** Anno e periodo di riferimento: "2026 · novembre". */
export function referenceLabel(year: number, period: string | null): string {
  return period ? `${year} · ${period}` : String(year);
}
