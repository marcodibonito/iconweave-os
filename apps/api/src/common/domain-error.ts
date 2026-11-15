import type { CommissionRuleCode } from '@iconweave/core';

/**
 * Errori di dominio. Il codice decide la risposta HTTP. Le violazioni delle regole delle provvigioni
 * (`CommissionRuleError` di `@iconweave/core`) arrivano con il loro codice.
 */
export type DomainErrorCode =
  | 'NOT_FOUND'
  | 'DUPLICATE'
  | 'REFERENCE_INVALID'
  | 'DATA_INVALID'
  | 'STATE_CONFLICT'
  | 'PROPOSAL_STATUS_RESERVED'
  | 'SUPPLIER_KIND_IN_USE'
  | CommissionRuleCode;

const statusByCode: Record<DomainErrorCode, number> = {
  NOT_FOUND: 404,
  DUPLICATE: 409,
  REFERENCE_INVALID: 422,
  DATA_INVALID: 422,
  STATE_CONFLICT: 409,
  PROPOSAL_STATUS_RESERVED: 422,
  // l'agente di vendita ha ancora accordi, provvigioni, pagamenti o trattative: non torna fornitore
  SUPPLIER_KIND_IN_USE: 409,
  AMOUNT_INVALID: 422,
  RATE_INVALID: 422,
  MEASURE_INVALID: 422,
  REVERSALS_EMPTY: 422,
  COMMISSION_REPEATED: 422,
  COMMISSION_NOT_REVERSIBLE: 422,
  REVERSAL_EXCEEDS_RESIDUAL: 422,
  PAYMENT_ITEMS_EMPTY: 422,
  // la riga c'è ma, nel suo stato, non si paga: conflitto di stato
  COMMISSION_NOT_PAYABLE: 409,
  COMMISSION_OTHER_AGENT: 422,
  CURRENCY_MISMATCH: 422,
  PAYMENT_EXCEEDS_RESIDUAL: 422,
  PAYMENT_TOTAL_MISMATCH: 422,
};

export class DomainError extends Error {
  readonly status: number;

  constructor(
    readonly code: DomainErrorCode,
    message: string,
    /** Campo della richiesta coinvolto, se c'è. */
    readonly field?: string,
    /** Conteggi che spiegano il rifiuto (`ErrorResponse.counts`), se ci sono. */
    readonly counts?: Readonly<Record<string, number>>,
  ) {
    super(message);
    this.name = 'DomainError';
    this.status = statusByCode[code];
  }
}

/** Record assente, oppure di un'altra azienda: le due cose non si distinguono. */
export const notFound = (message: string) => new DomainError('NOT_FOUND', message);

/** Riferimento nel corpo della richiesta a un record inesistente (o di un'altra azienda). */
export const invalidReference = (field: string, message: string) =>
  new DomainError('REFERENCE_INVALID', message, field);
