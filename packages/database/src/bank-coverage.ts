import { type BankAccountCoverage, bankAccountCoverage, type StatementPeriod } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';

// Fino a che giorno arrivano gli estratti caricati (puntata 104): l'unica lettura da cui partono l'API, le fasce e i
// solleciti. Solo i conti attivi; mai IBAN, saldi o importi. Le regole sono in `bank-coverage-rules.ts` di core.

export interface BankAccountCoverageRow extends BankAccountCoverage {
  id: string;
  name: string;
  kind: 'bank' | 'paypal';
  /** Periodi dei caricamenti, per la copertura di una scadenza (`dueDateCoverage`). */
  periods: StatementPeriod[];
}

/** Conti attivi dell'azienda, nell'ordine della pagina «Banca»; `today` nel fuso Europe/Rome. */
export async function readBankCoverage(executor: Pick<Database, 'execute'>, organizationId: string, today: string): Promise<BankAccountCoverageRow[]> {
  const rows = await executor.execute<{ id: string; name: string; kind: 'bank' | 'paypal'; periods: StatementPeriod[] }>(sql`
    select a.id, a.name, a.kind,
      coalesce(json_agg(json_build_object('from', s.period_from, 'to', s.period_to) order by s.period_from, s.id)
        filter (where s.id is not null), '[]'::json) as periods
    from bank_accounts a
    left join bank_statement_imports s on s.organization_id = a.organization_id and s.account_id = a.id
    where a.organization_id = ${organizationId} and a.active
    group by a.id, a.name, a.kind
    order by a.kind, a.name, a.id`);
  return rows.map((row) => ({ id: row.id, name: row.name, kind: row.kind, periods: row.periods, ...bankAccountCoverage(row.periods, today) }));
}
