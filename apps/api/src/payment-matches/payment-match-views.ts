import type {
  BankTransactionReconciliation,
  InvoicePaymentReconciliation,
  PaymentMatchCitation,
  PaymentMatchInstallmentView,
  PaymentMatchMovementView,
} from '@iconweave/contracts';
import {
  amountToCents,
  centsToAmount,
  comparableCents,
  counterpartyNamedInMovement,
  expectedMovementSign,
  invoiceIsCited,
  movementCitations,
  installmentOpenBlockers,
  installmentResidualCents,
  installmentSituation,
  isInstallmentOpen,
  movementSituation,
} from '@iconweave/core';
import {
  type PaymentMatchExecutor,
  type PaymentMatchInstallmentRow,
  type PaymentMatchMovementRow,
  readPaymentMatchAllocations,
  readPaymentMatchInstallments,
  readPaymentMatchInvoices,
  readPaymentMatchMovements,
} from '@iconweave/database';
import { iso } from '../common/persistence.js';

// Riconciliazione vista da un movimento o da una rata: la usano la riconciliazione, i movimenti e le fatture. Le
// situazioni le calcola `payment-match-rules.ts` di core dalle somme lette dal database, mai salvate.

export function movementView(row: PaymentMatchMovementRow): PaymentMatchMovementView {
  return {
    transactionId: row.id,
    accountId: row.accountId,
    accountName: row.accountName,
    accountKind: row.accountKind,
    bookingDate: row.bookingDate,
    amount: row.amount,
    currency: 'EUR',
    originalAmount: row.originalAmount,
    originalCurrency: row.originalCurrency,
    counterpartyName: row.counterpartyName,
    remittance: row.remittance,
    reference: row.transactionId,
    details: row.details,
  };
}

export function installmentView(row: PaymentMatchInstallmentRow): PaymentMatchInstallmentView {
  return {
    installmentId: row.id,
    invoiceId: row.invoiceId,
    invoiceNumber: row.invoiceNumber,
    direction: row.direction,
    documentType: row.documentType,
    counterpartyId: row.counterpartyId,
    counterpartyName: row.counterpartyName,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    paidOn: row.paidOn,
    dueDate: row.dueDate,
    removed: row.removed,
    documentMissing: row.documentMissing,
    documentReversed: row.documentReversed,
    issueDate: row.issueDate,
    allocated: row.allocated,
    residual: centsToAmount(installmentResidualCents(row)),
    situation: installmentSituation(row),
    open: isInstallmentOpen(row),
    notOpenReasons: installmentOpenBlockers(row),
  };
}

/** Importo confrontabile del movimento nella valuta delle sue assegnazioni; null senza assegnazioni. */
export function movementComparable(row: PaymentMatchMovementRow): string | null {
  if (row.allocatedCurrency === null) return null;
  const cents = comparableCents(row, row.allocatedCurrency);
  return cents === null ? null : centsToAmount(cents);
}

const normalized = (value: string) => centsToAmount(amountToCents(value));

/**
 * Fatture citate nella causale e nei dettagli di ogni movimento (regola pura `movementCitations` di core), con le
 * fatture che hanno quel numero nel verso del movimento: una sola lettura per tutti i movimenti. Le commissioni non
 * citano nulla. Una citazione senza fatture vuol dire «non risulta».
 */
export async function readMovementCitations(
  executor: PaymentMatchExecutor,
  organizationId: string,
  movements: readonly PaymentMatchMovementRow[],
): Promise<Map<string, PaymentMatchCitation[]>> {
  const result = new Map<string, PaymentMatchCitation[]>();
  const cited = movements.map((movement) => ({ movement, citations: movement.entryKind === 'transaction' ? movementCitations(movement) : [] }));
  const keys = [...new Set(cited.flatMap((item) => item.citations.map((citation) => citation.number)))];
  const invoices = keys.length === 0 ? [] : await readPaymentMatchInvoices(executor, organizationId, { numberKeys: keys });
  for (const { movement, citations } of cited) {
    const sign = amountToCents(movement.amount) > 0n ? 1 : -1;
    result.set(
      movement.id,
      citations.map((citation) => ({
        number: citation.number,
        year: citation.year,
        strength: citation.strength,
        invoices: invoices
          .filter((invoice) => expectedMovementSign(invoice.direction, invoice.documentType) === sign && invoiceIsCited(invoice, [citation]))
          .map((invoice) => ({
            invoiceId: invoice.invoiceId,
            invoiceNumber: invoice.invoiceNumber,
            direction: invoice.direction,
            documentType: invoice.documentType,
            issueDate: invoice.issueDate,
            counterpartyId: invoice.counterpartyId,
            counterpartyName: invoice.counterpartyName,
            state: invoice.state,
            counterpartyInMovement: counterpartyNamedInMovement(movement, invoice.counterpartyName),
          })),
      })),
    );
  }
  return result;
}

/** Riconciliazione dei movimenti indicati (abbinamenti confermati con le loro rate, fatture citate): quattro letture. */
export async function readMovementReconciliations(
  executor: PaymentMatchExecutor,
  organizationId: string,
  ids: readonly string[],
): Promise<Map<string, BankTransactionReconciliation>> {
  const result = new Map<string, BankTransactionReconciliation>();
  if (ids.length === 0) return result;
  const movements = await readPaymentMatchMovements(executor, organizationId, { ids });
  const allocations = await readPaymentMatchAllocations(executor, organizationId, { transactionIds: ids, onlyConfirmed: true });
  const installments = new Map(
    (await readPaymentMatchInstallments(executor, organizationId, { ids: [...new Set(allocations.map((a) => a.invoicePaymentId))] })).map((row) => [row.id, row]),
  );
  const citations = await readMovementCitations(executor, organizationId, movements);
  for (const movement of movements) {
    result.set(movement.id, {
      citations: citations.get(movement.id) ?? [],
      situation: movementSituation(movement),
      allocated: normalized(movement.allocated),
      allocatedCurrency: movement.allocatedCurrency,
      comparable: movementComparable(movement),
      matches: allocations
        .filter((allocation) => allocation.bankTransactionId === movement.id)
        .flatMap((allocation) => {
          const installment = installments.get(allocation.invoicePaymentId);
          return installment
            ? [{ matchId: allocation.matchId, confirmedAt: iso(allocation.confirmedAt), amount: allocation.amount, currency: allocation.currency, installment: installmentView(installment) }]
            : [];
        }),
    });
  }
  return result;
}

/** Riconciliazione delle rate indicate (abbinamenti confermati con i loro movimenti): tre letture. */
export async function readInstallmentReconciliations(
  executor: PaymentMatchExecutor,
  organizationId: string,
  ids: readonly string[],
): Promise<Map<string, InvoicePaymentReconciliation>> {
  const result = new Map<string, InvoicePaymentReconciliation>();
  if (ids.length === 0) return result;
  const installments = await readPaymentMatchInstallments(executor, organizationId, { ids });
  const allocations = await readPaymentMatchAllocations(executor, organizationId, { installmentIds: ids, onlyConfirmed: true });
  const movements = new Map(
    (await readPaymentMatchMovements(executor, organizationId, { ids: [...new Set(allocations.map((a) => a.bankTransactionId))] })).map((row) => [row.id, row]),
  );
  for (const installment of installments) {
    const view = installmentView(installment);
    result.set(installment.id, {
      situation: view.situation,
      open: view.open,
      notOpenReasons: view.notOpenReasons,
      allocated: normalized(installment.allocated),
      residual: view.residual,
      matches: allocations
        .filter((allocation) => allocation.invoicePaymentId === installment.id)
        .flatMap((allocation) => {
          const movement = movements.get(allocation.bankTransactionId);
          return movement
            ? [{ matchId: allocation.matchId, confirmedAt: iso(allocation.confirmedAt), amount: allocation.amount, currency: allocation.currency, movement: movementView(movement) }]
            : [];
        }),
    });
  }
  return result;
}

/** Riconciliazione vuota (movimento non trovato nella lettura: non dovrebbe succedere). */
export const EMPTY_MOVEMENT_RECONCILIATION: BankTransactionReconciliation = {
  situation: 'unmatched',
  allocated: '0.00',
  allocatedCurrency: null,
  comparable: null,
  matches: [],
  citations: [],
};
