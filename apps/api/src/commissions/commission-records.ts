import type {
  CommissionAnomalyCode,
  CommissionKind,
  CommissionResponse,
  CommissionStatus,
  CommissionSummaryItem,
  CommissionTotals,
} from '@iconweave/contracts';
import {
  CommissionRuleError,
  commissionResidual,
  commissionState,
  formatCents,
  parseCents,
  reversibleResidual,
} from '@iconweave/core';
import { and, commissionTotals, eq, schema } from '@iconweave/database';
import { DomainError } from '../common/domain-error.js';
import { type Executor, iso, isoOrNull } from '../common/persistence.js';

// Lettura e forma delle righe di provvigione, comuni ai servizi dell'area. I totali (stornato, pagato, residui) si
// ricostruiscono sempre dalle righe collegate, mai da colonne salvate.

const { commissions, suppliers } = schema;

export const commissionColumns = {
  row: commissions,
  supplierName: suppliers.name,
  reversed: commissionTotals.reversed,
  paid: commissionTotals.paid,
};

export interface CommissionRecord {
  row: typeof commissions.$inferSelect;
  supplierName: string;
  reversed: string;
  paid: string;
}

/** Righe con il nome dell'agente e i totali. Il chiamante aggiunge il filtro sull'azienda. */
export function selectCommissions(executor: Executor) {
  return executor
    .select(commissionColumns)
    .from(commissions)
    .innerJoin(suppliers, and(eq(suppliers.id, commissions.supplierId), eq(suppliers.organizationId, commissions.organizationId)));
}

/** Importi della riga in centesimi: maturato, stornato, pagato e i residui. */
export function amountsOf(record: CommissionRecord) {
  const amount = parseCents(record.row.amount);
  const reversed = parseCents(record.reversed);
  const paid = parseCents(record.paid);
  return {
    amount,
    reversed,
    paid,
    residual: commissionResidual({ amount, reversed, paid }),
    reversible: reversibleResidual({ amount, reversed }),
  };
}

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

/** Totali di un insieme di righe di maturato (gli storni sono già dentro i totali di ciascuna). */
export function totalsOf(records: readonly CommissionRecord[]): CommissionTotals {
  let accrued = 0n;
  let reversed = 0n;
  let paid = 0n;
  let payable = 0n;
  let pending = 0n;
  for (const record of records) {
    if (record.row.kind !== 'accrual') continue;
    const amounts = amountsOf(record);
    accrued += amounts.amount;
    reversed += amounts.reversed;
    paid += amounts.paid;
    if (record.row.status === 'payable') payable += amounts.residual;
    if (record.row.status === 'accrued') pending += amounts.residual;
  }
  return {
    accrued: formatCents(accrued),
    reversed: formatCents(reversed),
    paid: formatCents(paid),
    payable: formatCents(payable),
    pending: formatCents(pending),
    residual: formatCents(accrued - reversed - paid),
  };
}

/** Voce del riepilogo per agente e valuta, con i conteggi delle righe liquidabili e in attesa (per il cruscotto). */
export interface CommissionSummaryGroup {
  item: CommissionSummaryItem;
  payableRows: number;
  pendingRows: number;
}

/** Confronto per codice dei caratteri, indipendente dalla lingua: spareggio stabile su chiavi uniche. */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Riepilogo per agente (e valuta): maturato, stornato, pagato, liquidabile, in attesa, residuo. Unica lettura e unica
 * regola, condivise da `GET /commissions/summary` e dal cruscotto dell'amministrazione (`GET /finance/dashboard`),
 * così i numeri coincidono per costruzione. Solo l'azienda indicata.
 */
export async function readCommissionSummary(
  executor: Executor,
  organizationId: string,
  supplierId?: string,
): Promise<CommissionSummaryGroup[]> {
  const rows = await selectCommissions(executor).where(
    and(
      eq(commissions.organizationId, organizationId),
      eq(commissions.kind, 'accrual'),
      supplierId ? eq(commissions.supplierId, supplierId) : undefined,
    ),
  );
  const groups = new Map<string, CommissionRecord[]>();
  for (const record of rows) {
    const key = `${record.row.supplierId}|${record.row.currency}`;
    const list = groups.get(key) ?? [];
    list.push(record);
    groups.set(key, list);
  }
  const items = [...groups.values()].map((records) => {
    const first = records[0] as CommissionRecord;
    return {
      item: {
        supplierId: first.row.supplierId,
        supplierName: first.supplierName,
        currency: first.row.currency,
        ...totalsOf(records),
        rows: records.length,
        anomalies: records.filter((record) => record.row.anomalyCode !== null).length,
      },
      payableRows: records.filter((record) => record.row.status === 'payable').length,
      pendingRows: records.filter((record) => record.row.status === 'accrued').length,
    };
  });
  // ordine totale: nome dell'agente, id, valuta (un agente può avere righe in più valute)
  items.sort(
    ({ item: a }, { item: b }) =>
      a.supplierName.localeCompare(b.supplierName, 'it') || compareText(a.supplierId, b.supplierId) || compareText(a.currency, b.currency),
  );
  return items;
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
