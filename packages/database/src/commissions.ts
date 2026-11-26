import {
  COMMISSION_ANOMALY_CODES,
  type CommissionAnomalyCode,
  type CommissionBase,
  type CommissionScope,
  type CommissionStatus,
  planCommissionRecalc,
  type RecalcInput,
  type RecalcNotice,
  type RecalcPlan,
} from '@iconweave/core';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from './index.js';
import {
  commissionAgreements,
  commissionCreditNoteReviews,
  commissions,
  contracts,
  invoiceBalances,
  invoicePayments,
  invoices,
} from './generated/schema.js';

// Ricalcolo delle provvigioni per azienda, condiviso da API e worker. Le regole (cosa matura, base, importo,
// liquidabilità, anomalie, esami) sono codice puro in `@iconweave/core` (`planCommissionRecalc`); qui si leggono i fatti,
// si applica il piano e basta. Ripetibile: rifarlo non crea doppioni (indici unici e `on conflict do nothing`), non
// tocca importi né righe pagate o stornate, non storna mai da solo.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Una transazione aperta: il ricalcolo e le scritture sulle provvigioni si fanno sempre in transazione. */
export type CommissionExecutor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

/**
 * Blocco delle provvigioni dell'azienda fino alla fine della transazione. Lo prendono il ricalcolo e ogni scrittura
 * sulle righe (pagamento, storno, liquidabilità dichiarata): così un ricalcolo e un pagamento non si incrociano.
 */
export async function lockCommissions(executor: CommissionExecutor, organizationId: string): Promise<void> {
  await executor.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`commissions:${organizationId}`}, 0))`);
}

const isAnomalyCode = (value: string | null): value is CommissionAnomalyCode =>
  value !== null && (COMMISSION_ANOMALY_CODES as readonly string[]).includes(value);

/** Totali ricostruiti dalle righe: stornato (positivo) e pagato di ogni riga di maturato. */
export const commissionTotals = {
  reversed: sql<string>`(coalesce((select sum(-r.amount) from commissions r
    where r.organization_id = ${commissions.organizationId} and r.reverses_id = ${commissions.id}
      and r.kind = 'reversal'), 0))::numeric(14,2)::text`,
  paid: sql<string>`(coalesce((select sum(i.amount) from commission_payment_items i
    where i.organization_id = ${commissions.organizationId} and i.commission_id = ${commissions.id}), 0))::numeric(14,2)::text`,
};

/** I fatti dell'azienda come servono alle regole. */
export async function loadCommissionFacts(executor: CommissionExecutor, organizationId: string): Promise<RecalcInput> {
  const agreementRows = await executor
    .select()
    .from(commissionAgreements)
    .where(eq(commissionAgreements.organizationId, organizationId));

  const invoiceRows = await executor
    .select({ invoice: invoices, paymentStatus: invoiceBalances.paymentStatus })
    .from(invoices)
    .innerJoin(invoiceBalances, eq(invoiceBalances.invoiceId, invoices.id))
    .where(and(eq(invoices.organizationId, organizationId), eq(invoices.direction, 'issued')));
  const ids = invoiceRows.map((row) => row.invoice.id);
  const installmentRows = ids.length
    ? await executor
        .select()
        .from(invoicePayments)
        .where(and(eq(invoicePayments.organizationId, organizationId), inArray(invoicePayments.invoiceId, ids)))
    : [];
  const installmentsByInvoice = new Map<string, (typeof installmentRows)[number][]>();
  for (const installment of installmentRows) {
    const list = installmentsByInvoice.get(installment.invoiceId) ?? [];
    list.push(installment);
    installmentsByInvoice.set(installment.invoiceId, list);
  }

  const contractRows = await executor.select().from(contracts).where(eq(contracts.organizationId, organizationId));

  const accrualRows = await executor
    .select({
      row: commissions,
      reversed: commissionTotals.reversed,
      paid: commissionTotals.paid,
      originDate: sql<string>`coalesce(
        (select i.issue_date from invoices i where i.organization_id = ${commissions.organizationId} and i.id = ${commissions.invoiceId}),
        (select c.signed_on from contracts c where c.organization_id = ${commissions.organizationId} and c.id = ${commissions.contractId}),
        ${commissions.accruedOn})::text`,
      clientId: sql<string | null>`coalesce(
        (select i.client_id from invoices i where i.organization_id = ${commissions.organizationId} and i.id = ${commissions.invoiceId}),
        (select c.client_id from contracts c where c.organization_id = ${commissions.organizationId} and c.id = ${commissions.contractId}))`,
    })
    .from(commissions)
    .where(and(eq(commissions.organizationId, organizationId), eq(commissions.kind, 'accrual')));

  const reviewed = await executor
    .select({ creditNoteId: commissionCreditNoteReviews.creditNoteId })
    .from(commissionCreditNoteReviews)
    .where(eq(commissionCreditNoteReviews.organizationId, organizationId));

  return {
    agreements: agreementRows.map((agreement) => ({
      id: agreement.id,
      supplierId: agreement.supplierId,
      scope: agreement.scope as CommissionScope,
      contractId: agreement.contractId,
      subscriptionId: agreement.subscriptionId,
      clientId: agreement.clientId,
      base: agreement.base as CommissionBase,
      ratePercent: agreement.ratePercent,
      fixedAmount: agreement.fixedAmount,
      currency: agreement.currency,
      validFrom: agreement.validFrom,
      validTo: agreement.validTo,
    })),
    invoices: invoiceRows.map(({ invoice, paymentStatus }) => ({
      id: invoice.id,
      documentType: invoice.documentType === 'credit_note' ? 'credit_note' : 'invoice',
      clientId: invoice.clientId,
      contractId: invoice.contractId,
      subscriptionId: invoice.subscriptionId,
      issueDate: invoice.issueDate,
      netAmount: invoice.netAmount,
      totalAmount: invoice.totalAmount,
      currency: invoice.currency,
      missing: invoice.missingSince !== null,
      // Un documento stornato (`reversed`, 0057) per le regole conta come non pagato: il maturato resta tale e non
      // diventa mai liquidabile, come prima della 0057; gli storni delle provvigioni restano decisi dal proprietario.
      paymentStatus: paymentStatus === 'paid' ? 'paid' : paymentStatus === 'partial' ? 'partial' : 'unpaid',
      installments: (installmentsByInvoice.get(invoice.id) ?? []).map((installment) => ({
        id: installment.id,
        ficPaymentId: installment.ficPaymentId,
        dueDate: installment.dueDate,
        amount: installment.amount,
        status: installment.status === 'paid' ? 'paid' : installment.status === 'reversed' ? 'reversed' : 'not_paid',
        paidOn: installment.paidOn,
        removed: installment.removedAt !== null,
      })),
    })),
    contracts: contractRows.map((contract) => ({
      id: contract.id,
      clientId: contract.clientId,
      status: contract.status as RecalcInput['contracts'][number]['status'],
      signedOn: contract.signedOn,
      totalAmount: contract.totalAmount,
      currency: contract.currency,
    })),
    commissions: accrualRows.map(({ row, reversed, paid, originDate, clientId }) => ({
      id: row.id,
      agreementId: row.agreementId,
      invoiceId: row.invoiceId,
      invoicePaymentId: row.invoicePaymentId,
      contractId: row.contractId,
      baseAmount: row.baseAmount,
      amount: row.amount,
      status: row.status as CommissionStatus,
      anomalyCode: isAnomalyCode(row.anomalyCode) ? row.anomalyCode : null,
      reversed,
      paid,
      originDate,
      clientId,
    })),
    reviewedCreditNoteIds: reviewed.map((row) => row.creditNoteId),
  };
}

/** Esito di un ricalcolo: quante scritture e le segnalazioni (fatti in ambito che non maturano). */
export interface CommissionRecalcResult {
  created: number;
  madePayable: number;
  revertedToAccrued: number;
  anomaliesFlagged: number;
  anomaliesCleared: number;
  reviewsOpened: number;
  notices: RecalcNotice[];
}

/** Piano senza scritture: serve a mostrare le segnalazioni (per esempio nel dettaglio di un accordo). */
export async function previewCommissionRecalc(executor: CommissionExecutor, organizationId: string): Promise<RecalcPlan> {
  return planCommissionRecalc(await loadCommissionFacts(executor, organizationId));
}

/**
 * Ricalcolo dell'azienda, dentro la transazione del chiamante (che la apre e la chiude): blocco, fatti, piano,
 * scritture. `now` è l'istante dell'orologio del chiamante (ISO), per i tempi delle righe e delle anomalie.
 */
export async function recalculateCommissions(
  executor: CommissionExecutor,
  organizationId: string,
  now: string,
): Promise<CommissionRecalcResult> {
  await lockCommissions(executor, organizationId);
  const plan = planCommissionRecalc(await loadCommissionFacts(executor, organizationId));
  const result: CommissionRecalcResult = {
    created: 0,
    madePayable: 0,
    revertedToAccrued: 0,
    anomaliesFlagged: 0,
    anomaliesCleared: 0,
    reviewsOpened: 0,
    notices: plan.notices,
  };

  if (plan.create.length) {
    const inserted = await executor
      .insert(commissions)
      .values(
        plan.create.map((row) => ({
          organizationId,
          agreementId: row.agreementId,
          supplierId: row.supplierId,
          kind: 'accrual',
          invoiceId: row.invoiceId,
          invoicePaymentId: row.invoicePaymentId,
          contractId: row.contractId,
          baseAmount: row.baseAmount,
          amount: row.amount,
          currency: row.currency,
          accruedOn: row.accruedOn,
          status: row.status,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: commissions.id });
    result.created = inserted.length;
  }

  for (const change of plan.statusChanges) {
    const updated = await executor
      .update(commissions)
      .set({ status: change.to, updatedAt: now })
      .where(
        and(eq(commissions.organizationId, organizationId), eq(commissions.id, change.commissionId), eq(commissions.status, change.from)),
      )
      .returning({ id: commissions.id });
    if (updated.length === 0) continue;
    if (change.to === 'payable') result.madePayable++;
    else result.revertedToAccrued++;
  }

  for (const anomaly of plan.anomalies) {
    const updated = await executor
      .update(commissions)
      .set({ anomalyCode: anomaly.code, anomalySince: anomaly.code ? now : null, updatedAt: now })
      .where(
        and(
          eq(commissions.organizationId, organizationId),
          eq(commissions.id, anomaly.commissionId),
          sql`${commissions.anomalyCode} is distinct from ${anomaly.code}`,
        ),
      )
      .returning({ id: commissions.id });
    if (updated.length === 0) continue;
    if (anomaly.code) result.anomaliesFlagged++;
    else result.anomaliesCleared++;
  }

  if (plan.openReviews.length) {
    const opened = await executor
      .insert(commissionCreditNoteReviews)
      .values(
        plan.openReviews.map((review) => ({
          organizationId,
          creditNoteId: review.creditNoteId,
          clientId: review.clientId,
          status: 'open',
          openedAt: now,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: commissionCreditNoteReviews.id });
    result.reviewsOpened = opened.length;
  }
  return result;
}

/** Ricalcolo in una transazione propria (per il worker, a fine importazione). */
export function recalculateCommissionsFor(db: Database, organizationId: string, now: string): Promise<CommissionRecalcResult> {
  return db.transaction((tx) => recalculateCommissions(tx, organizationId, now));
}
