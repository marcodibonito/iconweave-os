import { sql } from 'drizzle-orm';
import type { Database } from './index.js';

// Lettura dei fatti del cruscotto dell'amministrazione: poche letture aggregate (una per area, mai una per mese o per
// cliente), somme esatte in `numeric` nel database, restituite come testo. Nessun calcolo di regole qui: fasce, medie,
// quote, finestre e segnali sono codice puro in `@iconweave/core` (`finance-rules.ts`), e la risposta si compone
// nell'API. Tutte le letture avvengono in UNA transazione `repeatable read, read only`: i numeri dei blocchi vengono
// dalla stessa fotografia del database e la lettura non può scrivere nulla.
//
// Gli importi delle fatture sono SENZA segno (somme per tipo di documento): il segno delle note di credito lo mette
// chi compone, così la regola «note di credito sottratte» resta in un posto solo.

export type FinanceDirection = 'issued' | 'received';
export type FinanceDocumentType = 'invoice' | 'credit_note';

/** Documenti per verso, anno e mese della data del documento, valuta e tipo. */
export type FinanceInvoiceMonthFact = {
  direction: FinanceDirection;
  year: number;
  month: number;
  currency: string;
  documentType: FinanceDocumentType;
  count: number;
  /** Di cui non più presenti in Fatture in Cloud (`missing_since`). */
  missing: number;
  net: string;
  vat: string;
};

/** Documenti dell'anno scelto per controparte (cliente per le emesse, fornitore per le ricevute). */
export type FinanceCounterpartyFact = {
  direction: FinanceDirection;
  counterpartyId: string;
  name: string;
  currency: string;
  documentType: FinanceDocumentType;
  count: number;
  missing: number;
  net: string;
};

/** Rate valide (non rimosse, non stornate) non pagate, raggruppate per controparte e scadenza. */
export type FinanceOpenInstallmentFact = {
  direction: FinanceDirection;
  currency: string;
  documentType: FinanceDocumentType;
  counterpartyId: string;
  name: string;
  dueDate: string | null;
  count: number;
  missing: number;
  amount: string;
};

/** Documenti senza nessuna rata non rimossa: nessuna scadenza, fuori da scaduto e finestre (contati a parte); gli stornati no. */
export type FinanceNoInstallmentFact = {
  direction: FinanceDirection;
  currency: string;
  documentType: FinanceDocumentType;
  count: number;
  total: string;
};

/** Rate valide pagate nel periodo richiesto, per data del documento e data di pagamento. */
export type FinancePaidInstallmentFact = {
  direction: FinanceDirection;
  currency: string;
  documentType: FinanceDocumentType;
  issueDate: string;
  paidOn: string;
  count: number;
  amount: string;
};

/** F24 non pagati e non annullati (bozze e da pagare). */
export type FinanceTaxPaymentFact = {
  status: 'draft' | 'to_pay';
  dueOn: string | null;
  hasAmount: boolean;
  currency: string;
  count: number;
  amount: string;
};

export type FinanceSubscriptionFact = {
  direction: 'sold' | 'purchased';
  status: 'active' | 'suspended' | 'cancelled';
  period: 'monthly' | 'quarterly' | 'semiannual' | 'yearly';
  currency: string;
  nextRenewalOn: string;
  count: number;
  amount: string;
};

export type FinanceOpportunityFact = {
  stage: 'open' | 'proposal' | 'won' | 'lost';
  currency: string;
  /** Per le chiuse: giorno (a Roma) dell'ultimo aggiornamento, che per una trattativa chiusa è la chiusura. */
  closedOn: string | null;
  count: number;
  /** Di cui con valore stimato. */
  valued: number;
  value: string;
};

export type FinanceLeadFact = {
  status: 'new' | 'qualifying';
  count: number;
};

export interface FinanceFacts {
  invoiceMonths: FinanceInvoiceMonthFact[];
  counterparties: FinanceCounterpartyFact[];
  openInstallments: FinanceOpenInstallmentFact[];
  withoutInstallments: FinanceNoInstallmentFact[];
  paidInstallments: FinancePaidInstallmentFact[];
  taxPayments: FinanceTaxPaymentFact[];
  /**
   * Esami di note di credito sulle provvigioni ancora aperti. Le provvigioni stesse non sono un fatto di questa lettura:
   * l'API le legge con la stessa funzione del riepilogo per agente (`GET /commissions/summary`), nella stessa
   * transazione (`readFinanceFacts`), così i numeri coincidono per costruzione.
   */
  openCommissionReviews: number;
  subscriptions: FinanceSubscriptionFact[];
  opportunities: FinanceOpportunityFact[];
  leads: FinanceLeadFact[];
}

export interface FinanceFactsRange {
  /** Anno scelto: controparti di quest'anno. */
  year: number;
  /** Documenti per mese con data del documento in questo intervallo (estremi compresi). */
  invoicesFrom: string;
  invoicesTo: string;
  /** Rate pagate con data di pagamento in questo intervallo. */
  paidFrom: string;
  paidTo: string;
}

/** Transazione (o connessione) su cui leggere: basta `execute`. */
export type FinanceFactsExecutor = Pick<Database, 'execute'>;

/** Opzioni della transazione del cruscotto: una fotografia sola e nessuna scrittura possibile. */
export const FINANCE_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/**
 * Legge i fatti dell'azienda indicata (e solo di quella: ogni lettura filtra su `organization_id`) in una transazione
 * di sola lettura (`FINANCE_READ_TRANSACTION`).
 */
export async function loadFinanceFacts(db: Database, organizationId: string, range: FinanceFactsRange): Promise<FinanceFacts> {
  return db.transaction((tx) => readFinanceFacts(tx, organizationId, range), FINANCE_READ_TRANSACTION);
}

/**
 * Le dieci letture aggregate, dentro una transazione già aperta dal chiamante (con `FINANCE_READ_TRANSACTION`): l'API
 * ci aggiunge, nella stessa fotografia, la lettura del riepilogo delle provvigioni.
 */
export async function readFinanceFacts(tx: FinanceFactsExecutor, organizationId: string, range: FinanceFactsRange): Promise<FinanceFacts> {
  const yearFrom = `${range.year}-01-01`;
  const yearTo = `${range.year}-12-31`;
  const invoiceMonths = await tx.execute<FinanceInvoiceMonthFact>(sql`
    select i.direction, extract(year from i.issue_date)::int as year, extract(month from i.issue_date)::int as month,
           i.currency::text as currency, i.document_type as "documentType", count(*)::int as count,
           (count(*) filter (where i.missing_since is not null))::int as missing,
           sum(i.net_amount)::numeric(18,2)::text as net, sum(i.vat_amount)::numeric(18,2)::text as vat
    from invoices i
    where i.organization_id = ${organizationId} and i.issue_date between ${range.invoicesFrom} and ${range.invoicesTo}
    group by 1, 2, 3, 4, 5`);

  const counterparties = await tx.execute<FinanceCounterpartyFact>(sql`
    select i.direction, coalesce(i.client_id, i.supplier_id)::text as "counterpartyId",
           coalesce(c.name, s.name, '') as name, i.currency::text as currency, i.document_type as "documentType",
           count(*)::int as count, (count(*) filter (where i.missing_since is not null))::int as missing,
           sum(i.net_amount)::numeric(18,2)::text as net
    from invoices i
    left join clients c on c.organization_id = i.organization_id and c.id = i.client_id
    left join suppliers s on s.organization_id = i.organization_id and s.id = i.supplier_id
    where i.organization_id = ${organizationId} and i.issue_date between ${yearFrom} and ${yearTo}
    group by 1, 2, 3, 4, 5`);

  const openInstallments = await tx.execute<FinanceOpenInstallmentFact>(sql`
    select i.direction, i.currency::text as currency, i.document_type as "documentType",
           coalesce(i.client_id, i.supplier_id)::text as "counterpartyId", coalesce(c.name, s.name, '') as name,
           p.due_date::text as "dueDate", count(*)::int as count,
           (count(*) filter (where i.missing_since is not null))::int as missing,
           sum(p.amount)::numeric(18,2)::text as amount
    from invoice_payments p
    join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
    left join clients c on c.organization_id = i.organization_id and c.id = i.client_id
    left join suppliers s on s.organization_id = i.organization_id and s.id = i.supplier_id
    where p.organization_id = ${organizationId} and p.removed_at is null and p.status = 'not_paid'
    group by 1, 2, 3, 4, 5, 6`);

  // Documenti senza nessuna rata non rimossa: fuori da scaduto e finestre, contati a parte. Un documento con tutte le
  // rate stornate non è qui: è «stornato» (vista `invoice_balances`, 0057), non aperto, e non va contato con il totale.
  const withoutInstallments = await tx.execute<FinanceNoInstallmentFact>(sql`
    select i.direction, i.currency::text as currency, i.document_type as "documentType", count(*)::int as count,
           sum(i.total_amount)::numeric(18,2)::text as total
    from invoices i
    where i.organization_id = ${organizationId}
      and not exists (
        select 1 from invoice_payments p
        where p.organization_id = i.organization_id and p.invoice_id = i.id
          and p.removed_at is null)
    group by 1, 2, 3`);

  const paidInstallments = await tx.execute<FinancePaidInstallmentFact>(sql`
    select i.direction, i.currency::text as currency, i.document_type as "documentType",
           i.issue_date::text as "issueDate", p.paid_on::text as "paidOn", count(*)::int as count,
           sum(p.amount)::numeric(18,2)::text as amount
    from invoice_payments p
    join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
    where p.organization_id = ${organizationId} and p.removed_at is null and p.status = 'paid'
      and p.paid_on between ${range.paidFrom} and ${range.paidTo}
    group by 1, 2, 3, 4, 5`);

  const taxPayments = await tx.execute<FinanceTaxPaymentFact>(sql`
    select t.status, t.due_on::text as "dueOn", (t.amount is not null) as "hasAmount", t.currency::text as currency,
           count(*)::int as count, coalesce(sum(t.amount), 0)::numeric(18,2)::text as amount
    from tax_payments t
    where t.organization_id = ${organizationId} and t.status in ('draft', 'to_pay')
    group by 1, 2, 3, 4`);

  const reviews = await tx.execute<{ open: number }>(sql`
    select count(*)::int as open
    from commission_credit_note_reviews r
    where r.organization_id = ${organizationId} and r.status = 'open'`);

  const subscriptions = await tx.execute<FinanceSubscriptionFact>(sql`
    select s.direction, s.status, s.period, s.currency::text as currency, s.next_renewal_on::text as "nextRenewalOn",
           count(*)::int as count, sum(s.amount)::numeric(18,2)::text as amount
    from subscriptions s
    where s.organization_id = ${organizationId}
    group by 1, 2, 3, 4, 5`);

  const opportunities = await tx.execute<FinanceOpportunityFact>(sql`
    select o.stage, o.currency::text as currency,
           case when o.stage in ('won', 'lost') then (o.updated_at at time zone 'Europe/Rome')::date::text end as "closedOn",
           count(*)::int as count, count(o.estimated_value)::int as valued,
           coalesce(sum(o.estimated_value), 0)::numeric(18,2)::text as value
    from opportunities o
    where o.organization_id = ${organizationId}
    group by 1, 2, 3`);

  const leads = await tx.execute<FinanceLeadFact>(sql`
    select l.status, count(*)::int as count
    from leads l
    where l.organization_id = ${organizationId} and l.status in ('new', 'qualifying')
    group by 1`);

  return {
    invoiceMonths: [...invoiceMonths],
    counterparties: [...counterparties],
    openInstallments: [...openInstallments],
    withoutInstallments: [...withoutInstallments],
    paidInstallments: [...paidInstallments],
    taxPayments: [...taxPayments],
    openCommissionReviews: [...reviews][0]?.open ?? 0,
    subscriptions: [...subscriptions],
    opportunities: [...opportunities],
    leads: [...leads],
  };
}
