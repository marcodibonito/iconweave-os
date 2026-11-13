// Moduli delle provvigioni: accordi, chiusura dell'esame di una nota di credito, pagamento registrato. Le regole sono
// solo quelle di @iconweave/contracts; qui si traduce il modulo HTML nel corpo della richiesta e si dicono in parole i
// messaggi pensati per l'API (per esempio «indica contractId»). L'autorità resta la risposta dell'API.
// Gli importi riga per riga hanno nomi che dipendono dai dati («item.<id>»): il modulo li dichiara come famiglia
// «item.*» (vedi hasField in form-state.ts). Gli aiuti alla compilazione sommano in centesimi interi (BigInt), mai
// in virgola mobile. Provato in commission-forms.test.ts.
import {
  COMMISSION_BASES,
  COMMISSION_SCOPES,
  type CommissionAgreementCreateInput,
  commissionAgreementCreateSchema,
  type CommissionAgreementEnd,
  commissionAgreementEndSchema,
  commissionAgreementIssues,
  type CommissionAgreementUpdateInput,
  commissionAgreementUpdateSchema,
  type CommissionBase,
  type CommissionPaymentCreateInput,
  commissionPaymentCreateSchema,
  type CommissionReviewCloseInput,
  commissionReviewCloseSchema,
  type CommissionScope,
  scopeField,
} from '@iconweave/contracts';
import { type ContractSchema, type FormSpec, text } from './crm-forms';
import { normalizeAmountInput } from './format';
import type { SchemaIssue } from './form-state';

// ——— Importi esatti ———

const INPUT_AMOUNT = /^(\d{1,12})(?:\.(\d{1,2}))?$/;
const API_AMOUNT = /^(-?)(\d{1,12})(?:\.(\d{1,2}))?$/;

/** Importo scritto da una persona («1.250,50», «1250.5») in centesimi; `null` se vuoto o non valido. */
export function inputCents(value: string): bigint | null {
  const match = INPUT_AMOUNT.exec(normalizeAmountInput(value.trim()));
  if (!match) return null;
  return BigInt(match[1] ?? '0') * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
}

/** Importo dell'API («-200.00») in centesimi; `null` se non è un importo. */
export function apiCents(value: string): bigint | null {
  const match = API_AMOUNT.exec(value.trim());
  if (!match) return null;
  const cents = BigInt(match[2] ?? '0') * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
  return match[1] === '-' ? -cents : cents;
}

/** Centesimi nel formato dell'API: «1250.50», «-0.05». */
export function centsDecimal(cents: bigint): string {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  return `${negative ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

/** Importo dell'API come valore iniziale di un campo («1250.50» ⇒ «1250,50»). */
export const amountInputOf = (amount: string): string => amount.replace('.', ',');

/** Somma degli importi scritti nei campi: i campi vuoti o non validi si contano a parte. */
export function sumInputs(values: readonly string[]): { cents: bigint; invalid: number } {
  let cents = 0n;
  let invalid = 0;
  for (const value of values) {
    const parsed = inputCents(value);
    if (parsed === null) invalid += 1;
    else cents += parsed;
  }
  return { cents, invalid };
}

// ——— Lettura dei campi ———

const isScope = (value: string): value is CommissionScope => (COMMISSION_SCOPES as readonly string[]).includes(value);
const isBase = (value: string): value is CommissionBase => (COMMISSION_BASES as readonly string[]).includes(value);

/** Percentuale scritta da una persona («12,5 %») nel formato dell'API («12.5»). */
const percent = (value: string): string => value.replace(/[\s%]/g, '').replace(',', '.');

const amount = (form: FormData, name: string): string => normalizeAmountInput(text(form, name));

/** Valori dei campi di più righe: identificativi scelti (caselle) e importo di ciascuno («item.<id>»). */
function rowItems(form: FormData, checkbox: string): Array<{ commissionId: string; amount: string }> {
  return form
    .getAll(checkbox)
    .filter((value): value is string => typeof value === 'string' && value !== '')
    .map((commissionId) => ({ commissionId, amount: amount(form, `item.${commissionId}`) }));
}

// ——— Messaggi in parole ———

/** Schema dei contratti con i problemi riscritti per il modulo (percorso e messaggio). */
function withIssues<Input>(
  schema: ContractSchema,
  rewrite: (issues: ReadonlyArray<SchemaIssue>, input: Input) => SchemaIssue[],
  extra?: (input: Input) => SchemaIssue[],
): ContractSchema {
  return {
    safeParse(value: unknown) {
      const input = value as Input;
      const result = schema.safeParse(value);
      const issues = [...(result.success ? [] : result.error.issues), ...(extra ? extra(input) : [])];
      if (issues.length === 0) return { success: true };
      return { success: false, error: { issues: rewrite(issues, input) } };
    },
  };
}

const blank = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

export const AMOUNT_ROW_MESSAGE = 'Importo non valido: per esempio 120,50 (al massimo 2 decimali)';
const POSITIVE_MESSAGE = "L'importo deve essere maggiore di zero";

/** Importo di una riga («item.<id>»): vuoto, zero, malformato. */
function rowAmountIssue(issue: SchemaIssue, items: ReadonlyArray<{ commissionId: string; amount: string }> | undefined, list: string): SchemaIssue {
  const [head, index] = issue.path;
  if (head !== list) return issue;
  if (typeof index !== 'number') return { path: [list], message: issue.message };
  const item = items?.[index];
  if (!item) return { path: [list], message: issue.message };
  const path = ['item', item.commissionId];
  if (blank(item.amount)) return { path, message: "Indica l'importo" };
  return { path, message: issue.message === POSITIVE_MESSAGE ? POSITIVE_MESSAGE : AMOUNT_ROW_MESSAGE };
}

// ——— Accordi ———

export const AGREEMENT_FIELDS = [
  'supplierId',
  'scope',
  'contractId',
  'subscriptionId',
  'clientId',
  'base',
  'measure',
  'ratePercent',
  'fixedAmount',
  'currency',
  'validFrom',
  'validTo',
] as const;

const OBJECT_MESSAGE: Record<'contractId' | 'subscriptionId' | 'clientId', string> = {
  contractId: 'Scegli il contratto',
  subscriptionId: "Scegli l'abbonamento venduto",
  clientId: 'Scegli il cliente',
};

type AgreementInput = Partial<Record<(typeof AGREEMENT_FIELDS)[number], string | null>>;

/** Misura scelta nel modulo: importo fisso se il corpo porta l'importo, altrimenti percentuale. */
const measureOf = (input: AgreementInput): 'ratePercent' | 'fixedAmount' =>
  input.fixedAmount !== undefined && input.fixedAmount !== null ? 'fixedAmount' : 'ratePercent';

function agreementIssues(issues: ReadonlyArray<SchemaIssue>, input: AgreementInput): SchemaIssue[] {
  return issues.map((issue) => {
    const field = String(issue.path[0] ?? '');
    const value = input[field as keyof AgreementInput];
    switch (field) {
      case 'supplierId':
        return { path: [field], message: blank(value) ? "Scegli l'agente di vendita" : issue.message };
      case 'scope':
        return { path: [field], message: "Scegli l'ambito" };
      case 'contractId':
      case 'subscriptionId':
      case 'clientId':
        return { path: [field], message: blank(value) || issue.message.startsWith("Con l'ambito") ? OBJECT_MESSAGE[field] : issue.message };
      case 'base':
        return {
          path: [field],
          message: issue.message.startsWith('Il valore del contratto')
            ? "Il valore del contratto vale solo con l'ambito Contratto"
            : 'Scegli il momento di maturazione',
        };
      case 'ratePercent':
      case 'fixedAmount': {
        // «percentuale oppure importo fisso, non entrambi»: va sul campo della misura scelta
        if (issue.message.startsWith('Indica la percentuale')) {
          const chosen = measureOf(input);
          return { path: [chosen], message: chosen === 'fixedAmount' ? "Indica l'importo fisso" : 'Indica la percentuale' };
        }
        if (blank(value)) return { path: [field], message: field === 'fixedAmount' ? "Indica l'importo fisso" : 'Indica la percentuale' };
        if (field === 'fixedAmount') {
          return { path: [field], message: issue.message === POSITIVE_MESSAGE ? POSITIVE_MESSAGE : 'Importo non valido: per esempio 500,00 (al massimo 2 decimali)' };
        }
        return {
          path: [field],
          message: issue.message.startsWith('Percentuale non valida') ? 'Percentuale non valida: per esempio 12,5 (al massimo 2 decimali)' : issue.message,
        };
      }
      case 'validFrom':
        return { path: [field], message: blank(value) ? "Indica la data d'inizio" : issue.message };
      case 'currency':
        return { path: [field], message: issue.message };
      default:
        return issue;
    }
  });
}

/** Ambito e oggetto: per l'ambito scelto il suo oggetto; gli altri assenti (nuovo) o azzerati (modifica). */
function agreementObject(form: FormData, scope: string, others: null | undefined): AgreementInput {
  const input: AgreementInput = {};
  for (const candidate of COMMISSION_SCOPES) {
    const field = scopeField(candidate);
    if (candidate === scope) input[field] = text(form, field);
    else if (others === null) input[field] = null;
  }
  return input;
}

function agreementMeasure(form: FormData, others: null | undefined): AgreementInput {
  const fixed = text(form, 'measure') === 'fixed';
  const input: AgreementInput = fixed ? { fixedAmount: amount(form, 'fixedAmount') } : { ratePercent: percent(text(form, 'ratePercent')) };
  if (others === null) {
    if (fixed) input.ratePercent = null;
    else input.fixedAmount = null;
  }
  return input;
}

export const agreementCreateSpec: FormSpec<CommissionAgreementCreateInput> = {
  fields: AGREEMENT_FIELDS,
  schema: withIssues(commissionAgreementCreateSchema, agreementIssues),
  read: (form) => {
    const scope = text(form, 'scope');
    const validTo = text(form, 'validTo').trim();
    return {
      supplierId: text(form, 'supplierId'),
      scope: scope as CommissionScope,
      ...agreementObject(form, scope, undefined),
      base: text(form, 'base') as CommissionBase,
      ...agreementMeasure(form, undefined),
      currency: text(form, 'currency'),
      validFrom: text(form, 'validFrom'),
      ...(validTo === '' ? {} : { validTo }),
    } as CommissionAgreementCreateInput;
  },
};

/**
 * Modifica completa, prima della prima riga di maturato: il modulo invia tutti i campi (gli oggetti degli altri ambiti
 * e l'altra misura come null). Oltre allo schema della modifica si controlla la coerenza dell'accordo risultante.
 */
export const agreementUpdateSpec: FormSpec<CommissionAgreementUpdateInput> = {
  fields: AGREEMENT_FIELDS,
  schema: withIssues(commissionAgreementUpdateSchema, agreementIssues, (input: AgreementInput) => {
    const { scope, base, validFrom } = input;
    if (!scope || !isScope(scope) || !base || !isBase(base) || !validFrom) return [];
    return commissionAgreementIssues({ ...input, scope, base, validFrom }).map((issue) => ({
      path: [issue.field],
      message: issue.message,
    }));
  }),
  read: (form) => {
    const scope = text(form, 'scope');
    const validTo = text(form, 'validTo').trim();
    return {
      supplierId: text(form, 'supplierId'),
      scope: scope as CommissionScope,
      ...agreementObject(form, scope, null),
      base: text(form, 'base') as CommissionBase,
      ...agreementMeasure(form, null),
      currency: text(form, 'currency'),
      validFrom: text(form, 'validFrom'),
      validTo: validTo === '' ? null : validTo,
    } as CommissionAgreementUpdateInput;
  },
};

/** Dopo la prima riga di maturato si cambia solo la fine della validità; vuota = senza fine. */
export const agreementValidToSpec: FormSpec<CommissionAgreementUpdateInput> = {
  fields: ['validTo'],
  schema: commissionAgreementUpdateSchema,
  read: (form) => {
    const validTo = text(form, 'validTo').trim();
    return { validTo: validTo === '' ? null : validTo };
  },
};

/** Chiusura: l'accordo resta, con la fine della validità. */
export const agreementEndSpec: FormSpec<CommissionAgreementEnd> = {
  fields: ['validTo'],
  schema: withIssues(commissionAgreementEndSchema, (issues, input: { validTo: string }) =>
    issues.map((issue) => (blank(input.validTo) ? { path: ['validTo'], message: 'Indica la data di fine' } : issue)),
  ),
  read: (form) => ({ validTo: text(form, 'validTo').trim() }),
};

// ——— Esame di una nota di credito ———

export const REVIEW_CLOSE_FIELDS = ['outcome', 'note', 'reversals', 'item.*'] as const;

type ReviewInput = { outcome?: string; note?: string; reversals?: Array<{ commissionId: string; amount: string }> };

export const reviewCloseSpec: FormSpec<CommissionReviewCloseInput> = {
  fields: REVIEW_CLOSE_FIELDS,
  schema: withIssues(commissionReviewCloseSchema, (issues, input: ReviewInput) => {
    if (input.outcome !== 'reversed' && input.outcome !== 'no_effect') return [{ path: ['outcome'], message: "Scegli l'esito dell'esame" }];
    return issues.map((issue) => {
      if (issue.path[0] === 'reversals') {
        if (issue.path.length === 1) return { path: ['reversals'], message: 'Scegli almeno una riga da stornare' };
        return rowAmountIssue(issue, input.reversals, 'reversals');
      }
      if (issue.path[0] === 'note' && input.outcome === 'no_effect' && blank(input.note)) {
        return { path: ['note'], message: "Scrivi il motivo: è obbligatorio quando l'esame si chiude senza effetto" };
      }
      return issue;
    });
  }),
  read: (form) => {
    const outcome = text(form, 'outcome');
    if (outcome === 'no_effect') return { outcome, note: text(form, 'note') };
    if (outcome === 'reversed') return { outcome, reversals: rowItems(form, 'reverse'), note: text(form, 'note') };
    return { outcome } as unknown as CommissionReviewCloseInput;
  },
};

// ——— Pagamento registrato ———

/**
 * L'importo del pagamento sta nel campo «total»: «amount» nei moduli condivisi ha già un messaggio suo (crm-forms.ts),
 * e qui ci sono anche gli importi di riga. Gli errori dell'API su «amount» vanno su «total» (paymentField).
 */
export const PAYMENT_FIELDS = ['supplierId', 'paidOn', 'total', 'currency', 'proofRef', 'supplierInvoiceId', 'items', 'item.*'] as const;

type PaymentInput = Partial<Omit<CommissionPaymentCreateInput, 'items'>> & { items?: Array<{ commissionId: string; amount: string }> };

export const paymentCreateSpec: FormSpec<CommissionPaymentCreateInput> = {
  fields: PAYMENT_FIELDS,
  schema: withIssues(commissionPaymentCreateSchema, (issues, input: PaymentInput) =>
    issues.map((issue) => {
      const field = String(issue.path[0] ?? '');
      if (field === 'items') {
        if (issue.path.length === 1) return { path: ['items'], message: 'Scegli almeno una riga coperta dal pagamento' };
        return rowAmountIssue(issue, input.items, 'items');
      }
      if (field === 'proofRef' && blank(input.proofRef)) return { path: [field], message: 'Indica la prova del pagamento' };
      if (field === 'paidOn' && blank(input.paidOn)) return { path: [field], message: 'Indica la data del pagamento' };
      if (field === 'amount') {
        if (blank(input.amount)) return { path: ['total'], message: "Indica l'importo pagato" };
        return { path: ['total'], message: issue.message === POSITIVE_MESSAGE ? POSITIVE_MESSAGE : 'Importo non valido: per esempio 1.250,00 (al massimo 2 decimali)' };
      }
      if (field === 'supplierId') return { path: [field], message: "Scegli l'agente di vendita" };
      return issue;
    }),
  ),
  read: (form) => {
    const invoice = text(form, 'supplierInvoiceId').trim();
    return {
      supplierId: text(form, 'supplierId'),
      paidOn: text(form, 'paidOn'),
      amount: amount(form, 'total'),
      currency: text(form, 'currency'),
      proofRef: text(form, 'proofRef'),
      ...(invoice === '' ? {} : { supplierInvoiceId: invoice }),
      items: rowItems(form, 'cover'),
    };
  },
};

/** Campo dell'API ⇒ campo del modulo del pagamento. */
export const paymentField = (field: string): string => (field === 'amount' ? 'total' : field);

export const COMMISSION_FORM_SPECS = {
  commissionAgreementCreate: agreementCreateSpec,
  commissionAgreementUpdate: agreementUpdateSpec,
  commissionAgreementValidTo: agreementValidToSpec,
  commissionAgreementEnd: agreementEndSpec,
  commissionReviewClose: reviewCloseSpec,
  commissionPaymentCreate: paymentCreateSpec,
} as const;
