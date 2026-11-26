import { z } from 'zod';
import {
  amountSchema,
  currencySchema,
  dateSchema,
  idSchema,
  listQueryShape,
  optionalNotNull,
  requiredText,
} from './common.js';
import type { InvoicePaymentStatus } from './invoices.js';

// ---------------------------------------------------------------------------------------------------------------
// Provvigioni degli agenti umani di vendita: accordi, maturato, storni (esami delle note di credito), pagamenti.
// Gli agenti sono fornitori (`suppliers.kind = 'sales_agent'`), mai agenti AI. Calcoli e controlli sono codice puro
// in `@iconweave/core`; pagare un agente è L3 e lo fa il proprietario fuori dal sistema: qui si registra dopo.
// ---------------------------------------------------------------------------------------------------------------

export const COMMISSION_SCOPES = ['contract', 'subscription', 'client_invoices'] as const;
export type CommissionScope = (typeof COMMISSION_SCOPES)[number];

/** Momento di maturazione: valore del contratto, emissione della fattura, incasso della rata. */
export const COMMISSION_BASES = ['contract_value', 'invoiced', 'collected'] as const;
export type CommissionBase = (typeof COMMISSION_BASES)[number];

export const COMMISSION_AGREEMENT_STATUSES = ['active', 'ended'] as const;
export type CommissionAgreementStatus = (typeof COMMISSION_AGREEMENT_STATUSES)[number];

export const COMMISSION_KINDS = ['accrual', 'reversal'] as const;
export type CommissionKind = (typeof COMMISSION_KINDS)[number];

/** Stato salvato di una riga di maturato. */
export const COMMISSION_STATUSES = ['accrued', 'payable', 'paid'] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];

/** Stato esposto: quello salvato, oppure `reversed` quando non resta nulla da stornare. */
export const COMMISSION_STATES = ['accrued', 'payable', 'paid', 'reversed'] as const;
export type CommissionState = (typeof COMMISSION_STATES)[number];

/** Anomalie: copia di `COMMISSION_ANOMALY_CODES` di `@iconweave/core` (un test dell'API controlla che coincidano). */
export const COMMISSION_ANOMALY_CODES = [
  'INVOICE_MISSING',
  'OUT_OF_SCOPE',
  'INVOICE_NO_LONGER_PAID',
  'PAYMENT_NOT_VALID',
  'CONTRACT_NOT_ACTIVE',
  'BASE_CHANGED',
] as const;
export type CommissionAnomalyCode = (typeof COMMISSION_ANOMALY_CODES)[number];

/** Segnalazioni del ricalcolo: copia di `COMMISSION_NOTICE_CODES` di `@iconweave/core`. */
export const COMMISSION_NOTICE_CODES = ['CONTRACT_VALUE_MISSING', 'CURRENCY_MISMATCH', 'BASE_NOT_POSITIVE'] as const;
export type CommissionNoticeCode = (typeof COMMISSION_NOTICE_CODES)[number];

export const COMMISSION_REVIEW_STATUSES = ['open', 'reversed', 'no_effect'] as const;
export type CommissionReviewStatus = (typeof COMMISSION_REVIEW_STATUSES)[number];

const isZero = (value: string) => /^0+(\.0+)?$/.test(value);

/** Importo strettamente positivo (stringa decimale, due decimali al massimo). */
export const positiveAmountSchema = amountSchema.refine((value) => !isZero(value), 'L\'importo deve essere maggiore di zero');

/** Percentuale con al massimo due decimali, tra 0 escluso e 100 compreso: «12.5». */
export const ratePercentSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Percentuale non valida: numero con il punto, al massimo 2 decimali (per esempio "12.5")')
  .refine((value) => {
    const [integer = '0', decimals = ''] = value.split('.');
    const hundredths = Number(integer) * 100 + Number(decimals.padEnd(2, '0'));
    return hundredths > 0 && hundredths <= 10000;
  }, 'La percentuale è tra 0 (escluso) e 100');

const scopeSchema = z.enum(COMMISSION_SCOPES, 'Ambito non valido: contract, subscription o client_invoices');
const baseSchema = z.enum(COMMISSION_BASES, 'Base non valida: contract_value, invoiced o collected');

/** Forma completa di un accordo (dopo una modifica, con i valori risultanti). */
export interface CommissionAgreementShape {
  scope: CommissionScope;
  contractId?: string | null | undefined;
  subscriptionId?: string | null | undefined;
  clientId?: string | null | undefined;
  base: CommissionBase;
  ratePercent?: string | null | undefined;
  fixedAmount?: string | null | undefined;
  validFrom: string;
  validTo?: string | null | undefined;
}

const SCOPE_FIELD: Record<CommissionScope, 'contractId' | 'subscriptionId' | 'clientId'> = {
  contract: 'contractId',
  subscription: 'subscriptionId',
  client_invoices: 'clientId',
};

/** Campo dell'oggetto dell'accordo per l'ambito: contratto, abbonamento o cliente. */
export const scopeField = (scope: CommissionScope) => SCOPE_FIELD[scope];

/**
 * Coerenza di un accordo: l'oggetto giusto per l'ambito (e solo quello), percentuale oppure importo fisso, valore del
 * contratto solo sull'ambito contratto, fine non prima dell'inizio. Restituisce i problemi con il campo.
 */
export function commissionAgreementIssues(shape: CommissionAgreementShape): Array<{ field: string; message: string }> {
  const issues: Array<{ field: string; message: string }> = [];
  const wanted = SCOPE_FIELD[shape.scope];
  for (const field of ['contractId', 'subscriptionId', 'clientId'] as const) {
    const value = shape[field];
    if (field === wanted && !value) issues.push({ field, message: `Con l'ambito ${shape.scope} indica ${field}` });
    if (field !== wanted && value) issues.push({ field, message: `Con l'ambito ${shape.scope} non si indica ${field}` });
  }
  if (!shape.ratePercent === !shape.fixedAmount) {
    issues.push({ field: 'ratePercent', message: 'Indica la percentuale (ratePercent) oppure l\'importo fisso (fixedAmount), non entrambi' });
  }
  if (shape.base === 'contract_value' && shape.scope !== 'contract') {
    issues.push({ field: 'base', message: 'Il valore del contratto si usa solo con l\'ambito contract' });
  }
  if (shape.validTo && shape.validTo < shape.validFrom) {
    issues.push({ field: 'validTo', message: 'La fine della validità non può precedere l\'inizio' });
  }
  return issues;
}

const agreementFields = {
  supplierId: idSchema,
  scope: scopeSchema,
  contractId: idSchema.nullable().optional(),
  subscriptionId: idSchema.nullable().optional(),
  clientId: idSchema.nullable().optional(),
  base: baseSchema,
  ratePercent: ratePercentSchema.nullable().optional(),
  fixedAmount: positiveAmountSchema.nullable().optional(),
  validFrom: dateSchema,
  validTo: dateSchema.nullable().optional(),
};

/** Accordo nuovo: senza accordo non matura nulla. */
export const commissionAgreementCreateSchema = z
  .strictObject({
    ...agreementFields,
    currency: optionalNotNull(currencySchema).transform((value) => value ?? 'EUR'),
  })
  .superRefine((value, ctx) => {
    for (const issue of commissionAgreementIssues(value)) ctx.addIssue({ code: 'custom', message: issue.message, path: [issue.field] });
  });

/**
 * Modifica parziale. Prima della prima riga di maturato si cambia tutto; dopo, solo la fine della validità (e non
 * prima dell'ultimo fatto maturato): per cambiare il resto si chiude l'accordo e se ne crea uno nuovo.
 */
export const commissionAgreementUpdateSchema = z
  .strictObject({
    supplierId: idSchema.optional(),
    scope: scopeSchema.optional(),
    contractId: agreementFields.contractId,
    subscriptionId: agreementFields.subscriptionId,
    clientId: agreementFields.clientId,
    base: baseSchema.optional(),
    ratePercent: agreementFields.ratePercent,
    fixedAmount: agreementFields.fixedAmount,
    currency: optionalNotNull(currencySchema),
    validFrom: dateSchema.optional(),
    validTo: agreementFields.validTo,
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), { message: 'Indica almeno un campo' });

/** Chiusura: l'accordo resta, con la fine della validità. */
export const commissionAgreementEndSchema = z.strictObject({ validTo: dateSchema });

const page = { limit: listQueryShape.limit, offset: listQueryShape.offset };

export const commissionAgreementListQuerySchema = z.strictObject({
  ...page,
  supplierId: idSchema.optional(),
  scope: scopeSchema.optional(),
  base: baseSchema.optional(),
  status: z.enum(COMMISSION_AGREEMENT_STATUSES, 'Stato non valido: active o ended').optional(),
  contractId: idSchema.optional(),
  subscriptionId: idSchema.optional(),
  clientId: idSchema.optional(),
});

const booleanQuery = z.enum(['true', 'false'], 'Valore non valido: true o false').transform((value) => value === 'true');

const periodRefine = <T extends { from?: string | undefined; to?: string | undefined }>(value: T) =>
  !value.from || !value.to || value.from <= value.to;

/** Righe di maturato e storni. Il periodo è sulla data di maturazione (`accruedOn`). */
export const commissionListQuerySchema = z
  .strictObject({
    ...page,
    supplierId: idSchema.optional(),
    agreementId: idSchema.optional(),
    status: z.enum(COMMISSION_STATUSES, 'Stato non valido: accrued, payable o paid').optional(),
    kind: z.enum(COMMISSION_KINDS, 'Tipo non valido: accrual o reversal').optional(),
    invoiceId: idSchema.optional(),
    contractId: idSchema.optional(),
    anomaly: booleanQuery.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine(periodRefine, { message: 'Intervallo non valido: from deve precedere to', path: ['to'] });

export const commissionSummaryQuerySchema = z.strictObject({ supplierId: idSchema.optional() });

export const commissionReviewListQuerySchema = z.strictObject({
  ...page,
  status: z.enum(COMMISSION_REVIEW_STATUSES, 'Stato non valido: open, reversed o no_effect').optional(),
  clientId: idSchema.optional(),
});

/**
 * Chiusura dell'esame di una nota di credito: storno di una o più righe (totale o parziale, entro il residuo
 * stornabile) oppure «nessun effetto» con il motivo. Nessuno storno automatico.
 */
export const commissionReviewCloseSchema = z.discriminatedUnion(
  'outcome',
  [
    z.strictObject({
      outcome: z.literal('reversed'),
      reversals: z
        .array(z.strictObject({ commissionId: idSchema, amount: positiveAmountSchema }), 'Indica le righe da stornare')
        .min(1, 'Indica almeno una riga da stornare')
        .max(100, 'Al massimo 100 righe'),
      note: optionalNotNull(z.string().trim().max(1000, 'Al massimo 1000 caratteri')),
    }),
    z.strictObject({ outcome: z.literal('no_effect'), note: requiredText(1000) }),
  ],
  'Esito non valido: reversed o no_effect',
);

/** Pagamento già eseguito dal proprietario (L3, fuori dal sistema), registrato con la prova. */
export const commissionPaymentCreateSchema = z
  .strictObject({
    supplierId: idSchema,
    paidOn: dateSchema,
    amount: positiveAmountSchema,
    currency: optionalNotNull(currencySchema).transform((value) => value ?? 'EUR'),
    proofRef: requiredText(200),
    supplierInvoiceId: idSchema.nullable().optional(),
    items: z
      .array(z.strictObject({ commissionId: idSchema, amount: positiveAmountSchema }), 'Indica le righe coperte')
      .min(1, 'Indica almeno una riga coperta')
      .max(200, 'Al massimo 200 righe'),
  });

export const commissionPaymentListQuerySchema = z
  .strictObject({
    ...page,
    supplierId: idSchema.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine(periodRefine, { message: 'Intervallo non valido: from deve precedere to', path: ['to'] });

export type CommissionAgreementCreate = z.output<typeof commissionAgreementCreateSchema>;
export type CommissionAgreementCreateInput = z.input<typeof commissionAgreementCreateSchema>;
export type CommissionAgreementUpdate = z.output<typeof commissionAgreementUpdateSchema>;
export type CommissionAgreementUpdateInput = z.input<typeof commissionAgreementUpdateSchema>;
export type CommissionAgreementEnd = z.output<typeof commissionAgreementEndSchema>;
export type CommissionAgreementListQuery = z.output<typeof commissionAgreementListQuerySchema>;
export type CommissionListQuery = z.output<typeof commissionListQuerySchema>;
export type CommissionSummaryQuery = z.output<typeof commissionSummaryQuerySchema>;
export type CommissionReviewListQuery = z.output<typeof commissionReviewListQuerySchema>;
export type CommissionReviewClose = z.output<typeof commissionReviewCloseSchema>;
export type CommissionReviewCloseInput = z.input<typeof commissionReviewCloseSchema>;
export type CommissionPaymentCreate = z.output<typeof commissionPaymentCreateSchema>;
export type CommissionPaymentCreateInput = z.input<typeof commissionPaymentCreateSchema>;
export type CommissionPaymentListQuery = z.output<typeof commissionPaymentListQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

/** Totali ricostruiti dalle righe (mai salvati). Importi con due decimali. */
export interface CommissionTotals {
  /** Somma del maturato. */
  accrued: string;
  /** Somma degli storni, positiva. */
  reversed: string;
  /** Somma dei pagamenti registrati. */
  paid: string;
  /** Residuo delle righe liquidabili. */
  payable: string;
  /** Residuo delle righe maturate non ancora liquidabili. */
  pending: string;
  /** Maturato − stornato − pagato. Negativo = credito verso l'agente (storno di righe già pagate). */
  residual: string;
}

export interface CommissionNotice {
  code: CommissionNoticeCode;
  agreementId: string;
  invoiceId: string | null;
  contractId: string | null;
  message: string;
}

export interface CommissionAgreementResponse {
  id: string;
  supplierId: string;
  supplierName: string;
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
  status: CommissionAgreementStatus;
  /** Ha almeno una riga di maturato: si modifica solo la fine della validità. */
  locked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CommissionAgreementDetailResponse extends CommissionAgreementResponse {
  totals: CommissionTotals;
  /** Fatti in ambito che oggi non maturano (per esempio un contratto senza valore). */
  notices: CommissionNotice[];
}

export interface CommissionResponse {
  id: string;
  agreementId: string;
  supplierId: string;
  supplierName: string;
  kind: CommissionKind;
  /** Riga stornata (solo per gli storni). */
  reversesId: string | null;
  /** Esame della nota di credito che ha deciso lo storno. */
  creditNoteReviewId: string | null;
  invoiceId: string | null;
  invoicePaymentId: string | null;
  contractId: string | null;
  baseAmount: string;
  /** Negativo per gli storni. */
  amount: string;
  currency: string;
  accruedOn: string;
  /** Stato salvato; per uno storno non ha significato (sempre `accrued`). */
  status: CommissionStatus;
  /** Per il maturato: stato salvato o `reversed`; per uno storno: `reversed`. */
  state: CommissionState;
  /** Per il maturato: stornato (positivo), pagato, residuo da pagare, residuo stornabile. Per uno storno: zero. */
  reversedAmount: string;
  paidAmount: string;
  residual: string;
  reversible: string;
  anomaly: { code: CommissionAnomalyCode; since: string } | null;
  /** Liquidabilità dichiarata dal proprietario (solo valore del contratto). */
  payableDeclaredAt: string | null;
  payableDeclaredBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CommissionOrigin {
  invoice: {
    id: string;
    number: string;
    documentType: 'invoice' | 'credit_note';
    issueDate: string;
    clientId: string | null;
    netAmount: string;
    totalAmount: string;
    currency: string;
    paymentStatus: InvoicePaymentStatus;
    contractId: string | null;
    subscriptionId: string | null;
    missingSince: string | null;
  } | null;
  installment: {
    id: string;
    amount: string;
    status: 'not_paid' | 'paid' | 'reversed';
    dueDate: string | null;
    paidOn: string | null;
    removedAt: string | null;
  } | null;
  contract: { id: string; code: string; title: string; status: string; signedOn: string | null; totalAmount: string | null } | null;
}

export interface CommissionDetailResponse extends CommissionResponse {
  origin: CommissionOrigin;
  /** Storni di questa riga. */
  reversals: CommissionResponse[];
  /** Pagamenti che la coprono, con l'importo coperto. */
  payments: Array<{ paymentId: string; paidOn: string; proofRef: string; amount: string }>;
}

export interface CommissionSummaryItem extends CommissionTotals {
  supplierId: string;
  supplierName: string;
  currency: string;
  /** Righe di maturato. */
  rows: number;
  /** Righe con un'anomalia da esaminare. */
  anomalies: number;
}

export interface CommissionSummaryResponse {
  items: CommissionSummaryItem[];
}

export interface CommissionRecalcResponse {
  created: number;
  madePayable: number;
  revertedToAccrued: number;
  anomaliesFlagged: number;
  anomaliesCleared: number;
  reviewsOpened: number;
  notices: CommissionNotice[];
}

export interface CommissionReviewResponse {
  id: string;
  status: CommissionReviewStatus;
  clientId: string;
  clientName: string;
  creditNote: {
    id: string;
    number: string;
    issueDate: string;
    netAmount: string;
    totalAmount: string;
    currency: string;
    missingSince: string | null;
  };
  openedAt: string;
  closedAt: string | null;
  closedBy: string | null;
  resolutionNote: string | null;
}

export interface CommissionReviewDetailResponse extends CommissionReviewResponse {
  /**
   * Righe stornabili: maturato dello stesso cliente con il fatto d'origine non successivo alla nota e residuo
   * stornabile positivo (vuoto a esame chiuso).
   */
  reversibleCommissions: CommissionResponse[];
  /** Storni decisi con questo esame. */
  reversals: CommissionResponse[];
}

export interface CommissionPaymentResponse {
  id: string;
  supplierId: string;
  supplierName: string;
  paidOn: string;
  amount: string;
  currency: string;
  proofRef: string;
  supplierInvoiceId: string | null;
  confirmedBy: string;
  confirmedAt: string;
  items: Array<{ commissionId: string; amount: string }>;
}
