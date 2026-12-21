import { addDays, PAYMENT_MATCH_CANDIDATE_LIMIT, PAYMENT_MATCH_MAX_DAYS, type PaymentMatchProposalResult, proposePaymentMatches } from '@iconweave/core';
import {
  type PaymentMatchExecutor,
  type PaymentMatchInstallmentRow,
  type PaymentMatchMovementRow,
  readPaymentMatchDiscardKeys,
  readPaymentMatchInstallments,
  readPaymentMatchInvoices,
  readPaymentMatchMovements,
} from './payment-matches.js';

// Proposte di abbinamento: una sola lettura per la pagina della riconciliazione e per i solleciti (puntata 104).

export interface PaymentMatchProposalFilter {
  accountId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  direction?: 'issued' | 'received' | undefined;
}

export interface LoadedPaymentMatchProposals extends PaymentMatchProposalResult {
  movementRows: Map<string, PaymentMatchMovementRow>;
  installmentRows: Map<string, PaymentMatchInstallmentRow>;
}

/**
 * Tutte le proposte dell'azienda, mai le scartate. Il grado di una proposta dice se è unica, quindi si calcola su tutti i
 * movimenti e le rate aperti: il database legge al più `PAYMENT_MATCH_CANDIDATE_LIMIT` movimenti lordi fuori dai giroconti
 * con qualcosa ancora da assegnare e altrettante rate aperte. Solo se la lettura completa supera il tetto si rilegge con
 * `filter`, e nessuna proposta è sicura (`SEARCH_INCOMPLETE`): `truncated` lo dice. I filtri sulle proposte li applica chi
 * chiama. Le citazioni si confrontano con tutte le fatture delle controparti delle rate lette, anche chiuse.
 */
export async function loadPaymentMatchProposals(
  executor: PaymentMatchExecutor,
  organizationId: string,
  filter: PaymentMatchProposalFilter = {},
): Promise<LoadedPaymentMatchProposals> {
  const discarded = await readPaymentMatchDiscardKeys(executor, organizationId);
  const read = async (filtered: boolean) => {
    const movements = await readPaymentMatchMovements(executor, organizationId, {
      onlyOpen: true,
      ...(filtered && filter.accountId ? { accountId: filter.accountId } : {}),
      ...(filtered && filter.from ? { from: filter.from } : {}),
      ...(filtered && filter.to ? { to: filter.to } : {}),
      limit: PAYMENT_MATCH_CANDIDATE_LIMIT + 1,
    });
    const installments = await readPaymentMatchInstallments(executor, organizationId, {
      onlyOpen: true,
      ...(filtered && filter.direction ? { direction: filter.direction } : {}),
      ...(filtered && filter.from ? { referenceFrom: addDays(filter.from, -PAYMENT_MATCH_MAX_DAYS) } : {}),
      ...(filtered && filter.to ? { referenceTo: addDays(filter.to, PAYMENT_MATCH_MAX_DAYS) } : {}),
      limit: PAYMENT_MATCH_CANDIDATE_LIMIT + 1,
    });
    const over = movements.length > PAYMENT_MATCH_CANDIDATE_LIMIT || installments.length > PAYMENT_MATCH_CANDIDATE_LIMIT;
    return { movements: movements.slice(0, PAYMENT_MATCH_CANDIDATE_LIMIT), installments: installments.slice(0, PAYMENT_MATCH_CANDIDATE_LIMIT), over };
  };
  let rows = await read(false);
  const truncatedRead = rows.over;
  if (rows.over && (filter.accountId || filter.from || filter.to || filter.direction)) rows = await read(true);
  const counterpartyIds = [...new Set(rows.installments.map((row) => row.counterpartyId).filter((id): id is string => id !== null))];
  const invoices = counterpartyIds.length === 0 ? [] : await readPaymentMatchInvoices(executor, organizationId, { counterpartyIds });
  const result = proposePaymentMatches(rows.movements, rows.installments, { discarded, complete: !truncatedRead, invoices });
  return {
    ...result,
    truncated: result.truncated || truncatedRead,
    movementRows: new Map(rows.movements.map((row) => [row.id, row])),
    installmentRows: new Map(rows.installments.map((row) => [row.id, row])),
  };
}
