import { INTERNAL_TRANSFER_MAX_DAYS, type TransferMovement } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';
import { movementIsExpenseSql } from './expenses.js';

// Coppie candidate di giroconto: un'unica lettura per le proposte di `/internal-transfers/proposals` e per il segnale
// «sembra un giroconto» delle uscite a gruppi (puntata 99), così le due pagine dicono la stessa cosa. Le regole (coppia
// ammessa, punteggio, ambigue) restano in core. Controparti e causali sono dati personali: mai nei log.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type InternalTransferExecutor = Pick<Transaction, 'execute'>;

/** Tetto delle coppie candidate lette: oltre, chi legge lo dice (`truncated`). */
export const INTERNAL_TRANSFER_CANDIDATE_LIMIT = 5000;

/** Un lato di una coppia: il movimento come lo leggono le regole, più il nome del conto. */
export interface TransferSideRow extends TransferMovement {
  accountName: string;
}

/** Colonne di un lato (alias del movimento `o` o `i`, conto `ao` o `ai`), con il prefisso dell'alias. */
export const transferSideSelect = (alias: 'o' | 'i') => sql.raw(`
  ${alias}.id as ${alias}_id, ${alias}.account_id as ${alias}_account_id, a${alias}.name as ${alias}_account_name,
  a${alias}.kind as ${alias}_account_kind, ${alias}.booking_date::text as ${alias}_booking_date, ${alias}.amount::text as ${alias}_amount,
  ${alias}.currency as ${alias}_currency, ${alias}.entry_kind as ${alias}_entry_kind,
  ${alias}.counterparty_name as ${alias}_counterparty_name, ${alias}.remittance as ${alias}_remittance,
  ${alias}.provider_type as ${alias}_provider_type`);

/** Un lato letto con `transferSideSelect`. */
export function toTransferSide(row: Record<string, unknown>, alias: 'o' | 'i'): TransferSideRow {
  const pick = (name: string) => row[`${alias}_${name}`];
  return {
    id: pick('id') as string,
    accountId: pick('account_id') as string,
    accountName: pick('account_name') as string,
    accountKind: pick('account_kind') as 'bank' | 'paypal',
    bookingDate: pick('booking_date') as string,
    amount: pick('amount') as string,
    currency: pick('currency') as string,
    entryKind: pick('entry_kind') as 'transaction' | 'fee',
    counterpartyName: (pick('counterparty_name') as string | null) ?? null,
    remittance: (pick('remittance') as string | null) ?? null,
    providerType: (pick('provider_type') as string | null) ?? null,
  };
}

/**
 * Coppie candidate: uscita ed entrata dello stesso importo e valuta, conti diversi dell'azienda, nessuna commissione,
 * date entro `INTERNAL_TRANSFER_MAX_DAYS` giorni, nessun giroconto confermato sui due lati, coppia mai scartata, nessuno
 * dei due già una spesa. Le ricontrolla e le ordina `proposeTransfers` di core.
 */
export async function readTransferCandidatePairs(
  executor: InternalTransferExecutor,
  organizationId: string,
  filter: { accountId?: string } = {},
): Promise<{ pairs: { outgoing: TransferSideRow; incoming: TransferSideRow }[]; truncated: boolean }> {
  const rows = await executor.execute<Record<string, unknown>>(sql`
    select ${transferSideSelect('o')}, ${transferSideSelect('i')}
    from bank_transactions o
    join bank_accounts ao on ao.organization_id = o.organization_id and ao.id = o.account_id
    join bank_transactions i on i.organization_id = o.organization_id and i.account_id <> o.account_id
      and i.amount = -o.amount and i.currency = o.currency and i.entry_kind = 'transaction'
      and i.booking_date between o.booking_date - ${INTERNAL_TRANSFER_MAX_DAYS}::int and o.booking_date + ${INTERNAL_TRANSFER_MAX_DAYS}::int
    join bank_accounts ai on ai.organization_id = i.organization_id and ai.id = i.account_id
    where o.organization_id = ${organizationId} and o.amount < 0 and o.entry_kind = 'transaction'
      ${filter.accountId ? sql`and (o.account_id = ${filter.accountId} or i.account_id = ${filter.accountId})` : sql``}
      and not exists (select 1 from internal_transfers t where t.organization_id = o.organization_id and t.status = 'confirmed'
        and (t.outgoing_transaction_id in (o.id, i.id) or t.incoming_transaction_id in (o.id, i.id)))
      and not exists (select 1 from internal_transfers t where t.organization_id = o.organization_id and t.status = 'discarded'
        and t.outgoing_transaction_id = o.id and t.incoming_transaction_id = i.id)
      and not ${movementIsExpenseSql('o')} and not ${movementIsExpenseSql('i')}
    order by greatest(o.booking_date, i.booking_date) desc, o.id, i.id
    limit ${INTERNAL_TRANSFER_CANDIDATE_LIMIT + 1}`);
  return {
    pairs: rows.slice(0, INTERNAL_TRANSFER_CANDIDATE_LIMIT).map((row) => ({ outgoing: toTransferSide(row, 'o'), incoming: toTransferSide(row, 'i') })),
    truncated: rows.length > INTERNAL_TRANSFER_CANDIDATE_LIMIT,
  };
}
