import type { CommissionAnomalyCode, CommissionKind, CommissionResponse, CommissionStatus } from '@iconweave/contracts';
import { CommissionRuleError, commissionState, formatCents } from '@iconweave/core';
import { amountsOf, type CommissionRecord } from '@iconweave/database';
import { DomainError } from '../common/domain-error.js';
import { iso, isoOrNull } from '../common/persistence.js';

// Forma delle righe di provvigione ed errori di dominio, comuni ai servizi dell'area. Lettura e riepilogo per agente
// stanno in `@iconweave/database` (`commission-summary.ts`), condivisi con il worker, e si riesportano da qui.
export {
  amountsOf,
  type CommissionRecord,
  type CommissionSummaryGroup,
  commissionColumns,
  readCommissionSummary,
  selectCommissions,
  totalsOf,
} from '@iconweave/database';

export function toCommissionResponse(record: CommissionRecord): CommissionResponse {
  const { row } = record;
  const accrual = row.kind === 'accrual';
  const amounts = amountsOf(record);
  const status = row.status as CommissionStatus;
  return {
    id: row.id,
    agreementId: row.agreementId,
    supplierId: row.supplierId,
    supplierName: record.supplierName,
    kind: row.kind as CommissionKind,
    reversesId: row.reversesId,
    creditNoteReviewId: row.creditNoteReviewId,
    invoiceId: row.invoiceId,
    invoicePaymentId: row.invoicePaymentId,
    contractId: row.contractId,
    baseAmount: row.baseAmount,
    amount: row.amount,
    currency: row.currency,
    accruedOn: row.accruedOn,
    status,
    state: accrual ? commissionState({ status, amount: amounts.amount, reversed: amounts.reversed }) : 'reversed',
    reversedAmount: formatCents(accrual ? amounts.reversed : 0n),
    paidAmount: formatCents(accrual ? amounts.paid : 0n),
    residual: formatCents(accrual ? amounts.residual : 0n),
    reversible: formatCents(accrual ? amounts.reversible : 0n),
    anomaly:
      row.anomalyCode && row.anomalySince
        ? { code: row.anomalyCode as CommissionAnomalyCode, since: iso(row.anomalySince) }
        : null,
    payableDeclaredAt: isoOrNull(row.payableDeclaredAt),
    payableDeclaredBy: row.payableDeclaredBy,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/** Esegue un controllo delle regole: la violazione diventa un errore di dominio con il suo codice e il campo. */
export function applyRule<T>(field: string, check: () => T): T {
  try {
    return check();
  } catch (error) {
    if (error instanceof CommissionRuleError) throw new DomainError(error.code, error.message, field);
    throw error;
  }
}
