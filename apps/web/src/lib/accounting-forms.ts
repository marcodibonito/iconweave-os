// Moduli di contratti, abbonamenti, F24 e scadenze: come si leggono i campi e con quale schema dei contratti si
// controllano. Le regole sono solo quelle di @iconweave/contracts; qui si traduce il modulo HTML nel corpo della
// richiesta. Stesso schema di crm-forms.ts. Provato in accounting-forms.test.ts.
import {
  type ContractCreateInput,
  contractCreateSchema,
  type ContractStatusChangeInput,
  contractStatusChangeSchema,
  type ContractUpdateInput,
  contractUpdateSchema,
  type DeadlineCloseInput,
  deadlineCloseSchema,
  type DeadlineCreateInput,
  deadlineCreateSchema,
  type DeadlineUpdateInput,
  deadlineUpdateSchema,
  type SubscriptionCancelInput,
  subscriptionCancelSchema,
  type SubscriptionCreateInput,
  subscriptionCreateSchema,
  type SubscriptionRenewInput,
  subscriptionRenewSchema,
  type SubscriptionUpdateInput,
  subscriptionUpdateSchema,
  type TaxPaymentCreateInput,
  taxPaymentCreateSchema,
  type TaxPaymentPayInput,
  taxPaymentPaySchema,
  type TaxPaymentUpdateInput,
  taxPaymentUpdateSchema,
} from '@iconweave/contracts';
import { checked, type FormSpec, text } from './crm-forms';
import { normalizeAmountInput } from './format';

/** Testo facoltativo non azzerabile: assente se vuoto. */
function optional(form: FormData, name: string): string | undefined {
  const value = text(form, name).trim();
  return value === '' ? undefined : value;
}

/**
 * Numero intero scritto in un campo di testo. Cifre ⇒ numero; vuoto ⇒ `empty`; altro testo resta com'è, così lo
 * schema dei contratti lo respinge con il suo messaggio ("numero intero").
 */
export function integerField<E>(form: FormData, name: string, empty: E): number | string | E {
  const value = text(form, name).trim();
  if (value === '') return empty;
  return /^\d+$/.test(value) ? Number(value) : value;
}

/** Il tipo del valore numerico è verificato dallo schema: qui serve solo a costruire il corpo. */
const asNumber = <T>(value: unknown): T => value as T;

const amount = (form: FormData, name: string): string => normalizeAmountInput(text(form, name));

// ——— Contratti ———

const CONTRACT_DATA_FIELDS = [
  'code',
  'title',
  'kind',
  'signedOn',
  'startsOn',
  'endsOn',
  'autoRenew',
  'renewalNoticeDays',
  'totalAmount',
  'currency',
  'documentRef',
  'proposalId',
] as const;

export const CONTRACT_CREATE_FIELDS = ['clientId', 'status', ...CONTRACT_DATA_FIELDS] as const;

function contractData(form: FormData, emptyNotice: null | undefined) {
  const currency = optional(form, 'currency');
  return {
    code: text(form, 'code'),
    title: text(form, 'title'),
    kind: text(form, 'kind') as ContractCreateInput['kind'],
    signedOn: text(form, 'signedOn'),
    startsOn: text(form, 'startsOn'),
    endsOn: text(form, 'endsOn'),
    autoRenew: checked(form, 'autoRenew'),
    renewalNoticeDays: asNumber<number | null | undefined>(integerField(form, 'renewalNoticeDays', emptyNotice)),
    totalAmount: amount(form, 'totalAmount'),
    ...(currency === undefined ? {} : { currency }),
    documentRef: text(form, 'documentRef'),
    // Solo se il modulo mostra la scelta dell'offerta: un campo assente non scollega l'offerta già collegata.
    ...(form.has('proposalId') ? { proposalId: text(form, 'proposalId') } : {}),
  };
}

export const contractCreateSpec: FormSpec<ContractCreateInput> = {
  fields: CONTRACT_CREATE_FIELDS,
  schema: contractCreateSchema,
  read: (form) => {
    const { renewalNoticeDays, ...data } = contractData(form, undefined);
    return {
      clientId: text(form, 'clientId'),
      status: (optional(form, 'status') ?? 'draft') as NonNullable<ContractCreateInput['status']>,
      ...data,
      ...(renewalNoticeDays === undefined ? {} : { renewalNoticeDays }),
    };
  },
};

/** Modifica: il modulo mostra tutti i campi, quindi li invia tutti (un campo svuotato si azzera). */
export const contractUpdateSpec: FormSpec<ContractUpdateInput> = {
  fields: CONTRACT_DATA_FIELDS,
  schema: contractUpdateSchema,
  read: (form) => contractData(form, null),
};

/** Cambio di stato: lo stato arriva dal pulsante; la data di firma solo se il modulo la chiede. */
export const contractStatusSpec: FormSpec<ContractStatusChangeInput> = {
  fields: ['status', 'signedOn'],
  schema: contractStatusChangeSchema,
  read: (form) => {
    const signedOn = optional(form, 'signedOn');
    return {
      status: text(form, 'status') as ContractStatusChangeInput['status'],
      ...(signedOn === undefined ? {} : { signedOn }),
    };
  },
};

// ——— Abbonamenti ———

const SUBSCRIPTION_DATA_FIELDS = [
  'serviceName',
  'period',
  'amount',
  'currency',
  'startsOn',
  'nextRenewalOn',
  'autoRenew',
  'renewalNoticeDays',
] as const;

export const SUBSCRIPTION_CREATE_FIELDS = ['clientId', 'supplierId', 'contractId', ...SUBSCRIPTION_DATA_FIELDS] as const;

/**
 * Contratto di un abbonamento venduto: la scelta porta insieme cliente e contratto ("cliente:contratto"), perché il
 * contratto appartiene già a un cliente. Un valore senza ":" vale come solo contratto.
 */
export function splitSoldContract(value: string): { clientId: string; contractId: string } {
  const index = value.indexOf(':');
  return index < 0 ? { clientId: '', contractId: value } : { clientId: value.slice(0, index), contractId: value.slice(index + 1) };
}

export const soldContractValue = (clientId: string, contractId: string): string => `${clientId}:${contractId}`;

function subscriptionData(form: FormData) {
  const currency = optional(form, 'currency');
  const nextRenewalOn = optional(form, 'nextRenewalOn');
  return {
    serviceName: text(form, 'serviceName'),
    period: text(form, 'period') as SubscriptionCreateInput['period'],
    amount: amount(form, 'amount'),
    ...(currency === undefined ? {} : { currency }),
    startsOn: text(form, 'startsOn'),
    ...(nextRenewalOn === undefined ? {} : { nextRenewalOn }),
    autoRenew: checked(form, 'autoRenew'),
  };
}

export const subscriptionCreateSpec: FormSpec<SubscriptionCreateInput> = {
  fields: SUBSCRIPTION_CREATE_FIELDS,
  schema: subscriptionCreateSchema,
  read: (form) => {
    const notice = asNumber<number | undefined>(integerField(form, 'renewalNoticeDays', undefined));
    const common = { ...subscriptionData(form), ...(notice === undefined ? {} : { renewalNoticeDays: notice }) };
    if (text(form, 'direction') === 'sold') {
      return { direction: 'sold', ...splitSoldContract(text(form, 'contractId')), ...common };
    }
    return { direction: 'purchased', supplierId: text(form, 'supplierId'), contractId: text(form, 'contractId'), ...common };
  },
};

/**
 * Modifica. Il contratto si invia solo per gli acquistati (vuoto lo scollega); per i venduti resta quello di origine.
 */
export const subscriptionUpdateSpec: FormSpec<SubscriptionUpdateInput> = {
  fields: [...SUBSCRIPTION_DATA_FIELDS, 'contractId'],
  schema: subscriptionUpdateSchema,
  read: (form) => {
    const currency = optional(form, 'currency');
    const nextRenewalOn = optional(form, 'nextRenewalOn');
    return {
      serviceName: text(form, 'serviceName'),
      period: text(form, 'period') as NonNullable<SubscriptionUpdateInput['period']>,
      amount: amount(form, 'amount'),
      ...(currency === undefined ? {} : { currency }),
      startsOn: text(form, 'startsOn'),
      ...(nextRenewalOn === undefined ? {} : { nextRenewalOn }),
      autoRenew: checked(form, 'autoRenew'),
      renewalNoticeDays: asNumber<number | null>(integerField(form, 'renewalNoticeDays', null)),
      ...(text(form, 'direction') === 'purchased' ? { contractId: text(form, 'contractId') } : {}),
    };
  },
};

/** Rinnovo: evidenza obbligatoria e il rinnovo che si registra (contro il doppio invio). */
export const subscriptionRenewSpec: FormSpec<SubscriptionRenewInput> = {
  fields: ['evidence', 'renewalOn'],
  schema: subscriptionRenewSchema,
  read: (form) => {
    const renewalOn = optional(form, 'renewalOn');
    return { evidence: text(form, 'evidence'), ...(renewalOn === undefined ? {} : { renewalOn }) };
  },
};

/** Disdetta: data facoltativa (predefinita oggi, la decide l'API). */
export const subscriptionCancelSpec: FormSpec<SubscriptionCancelInput> = {
  fields: ['cancelledOn'],
  schema: subscriptionCancelSchema,
  read: (form) => {
    const cancelledOn = optional(form, 'cancelledOn');
    return cancelledOn === undefined ? {} : { cancelledOn };
  },
};

// ——— F24 ———

export const TAX_PAYMENT_FIELDS = ['title', 'referenceYear', 'referencePeriod', 'dueOn', 'amount', 'currency', 'documentRef', 'note'] as const;

function taxPaymentData(form: FormData) {
  const currency = optional(form, 'currency');
  return {
    title: text(form, 'title'),
    referenceYear: asNumber<number>(integerField(form, 'referenceYear', '')),
    referencePeriod: text(form, 'referencePeriod'),
    dueOn: text(form, 'dueOn'),
    amount: amount(form, 'amount'),
    ...(currency === undefined ? {} : { currency }),
    // Un F24 arrivato per email non mostra il campo: il nome del PDF resta quello letto dalla posta.
    ...(form.has('documentRef') ? { documentRef: text(form, 'documentRef') } : {}),
    note: text(form, 'note'),
  };
}

/**
 * Completamento di una bozza arrivata per email: importo e scadenza si possono lasciare vuoti (restano da compilare,
 * e la conferma li chiederà); scritti, passano dallo stesso controllo degli altri F24.
 */
function taxPaymentDraftData(form: FormData) {
  const { dueOn, amount: value, ...rest } = taxPaymentData(form);
  return { ...rest, ...(dueOn.trim() === '' ? {} : { dueOn }), ...(value === '' ? {} : { amount: value }) };
}

export const taxPaymentCreateSpec: FormSpec<TaxPaymentCreateInput> = {
  fields: TAX_PAYMENT_FIELDS,
  schema: taxPaymentCreateSchema,
  read: taxPaymentData,
};

export const taxPaymentUpdateSpec: FormSpec<TaxPaymentUpdateInput> = {
  fields: TAX_PAYMENT_FIELDS,
  schema: taxPaymentUpdateSchema,
  read: taxPaymentData,
};

export const taxPaymentDraftUpdateSpec: FormSpec<TaxPaymentUpdateInput> = {
  fields: TAX_PAYMENT_FIELDS,
  schema: taxPaymentUpdateSchema,
  read: taxPaymentDraftData,
};

/** Pagamento già eseguito dal proprietario: data e quietanza. */
export const taxPaymentPaySpec: FormSpec<TaxPaymentPayInput> = {
  fields: ['paidOn', 'receiptRef'],
  schema: taxPaymentPaySchema,
  read: (form) => ({ paidOn: text(form, 'paidOn'), receiptRef: text(form, 'receiptRef') }),
};

// ——— Scadenze ———

export const DEADLINE_FIELDS = ['title', 'dueOn', 'noticeDays'] as const;

function deadlineData(form: FormData) {
  const noticeDays = asNumber<number | undefined>(integerField(form, 'noticeDays', undefined));
  return { title: text(form, 'title'), dueOn: text(form, 'dueOn'), ...(noticeDays === undefined ? {} : { noticeDays }) };
}

/** Scadenza manuale; senza preavviso vale quello predefinito dell'API. */
export const deadlineCreateSpec: FormSpec<DeadlineCreateInput> = {
  fields: DEADLINE_FIELDS,
  schema: deadlineCreateSchema,
  read: deadlineData,
};

export const deadlineUpdateSpec: FormSpec<DeadlineUpdateInput> = {
  fields: DEADLINE_FIELDS,
  schema: deadlineUpdateSchema,
  read: deadlineData,
};

export const deadlineCloseSpec: FormSpec<DeadlineCloseInput> = {
  fields: ['evidence'],
  schema: deadlineCloseSchema,
  read: (form) => ({ evidence: text(form, 'evidence') }),
};

/** Moduli che una pagina (componente server) può indicare per nome al modulo nel browser. */
export const ACCOUNTING_FORM_SPECS = {
  contractCreate: contractCreateSpec,
  contractUpdate: contractUpdateSpec,
  contractStatus: contractStatusSpec,
  subscriptionCreate: subscriptionCreateSpec,
  subscriptionUpdate: subscriptionUpdateSpec,
  subscriptionRenew: subscriptionRenewSpec,
  subscriptionCancel: subscriptionCancelSpec,
  taxPaymentCreate: taxPaymentCreateSpec,
  taxPaymentUpdate: taxPaymentUpdateSpec,
  taxPaymentDraftUpdate: taxPaymentDraftUpdateSpec,
  taxPaymentPay: taxPaymentPaySpec,
  deadlineCreate: deadlineCreateSpec,
  deadlineUpdate: deadlineUpdateSpec,
  deadlineClose: deadlineCloseSpec,
} as const;
