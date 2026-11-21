import {
  effectiveProposalItemKind,
  isVatNature,
  type MarginReasonCodeValue,
  modelItemKind,
  OFFER_REVIEW_INPUT_LIMITS,
  type OfferReviewFacts,
  offerReviewFactsSchema,
  type OpportunityMarginResponse,
  vatRateOf,
} from '@iconweave/contracts';
import { formatCents, overdueReminderInstallments, parseCents, redactForModel, romeDate, truncateText } from '@iconweave/core';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { opportunities, proposalItems, proposals, serviceCatalogItems } from './generated/schema.js';
import type { Database } from './index.js';
import { type OpportunityMarginRead, readOpportunityMarginIn } from './opportunity-margin.js';

// Dati in ingresso del parere del CFO sull'offerta (`cfo.offer_review`, dati riservati): i numeri GIÀ CALCOLATI dal
// codice per l'ultima versione dell'offerta di una trattativa aperta. Della trattativa titolo, stadio, valuta, chiusura
// prevista e valore stimato; dell'ultima versione (numero più alto) numero, stato, totale, validità e voci con codice,
// descrizione ripulita e troncata, tipo effettivo, quantità, unità e importi; il margine di quella versione dalla STESSA
// funzione di `GET /opportunities/{id}/margin` (`readOpportunityMarginIn`, mai ricalcolato qui); la stima del CTO usata
// per il margine (soluzione, fasi, dipendenze, rischi, ipotesi ripulite da `redactForModel`); del cliente SOLO conteggi e
// somme esatte in euro delle rate scadute non pagate (stessa regola dei solleciti, `overdueReminderInstallments`) e le
// fatture emesse negli ultimi 12 mesi. Mai nomi del cliente, email, telefoni, partite IVA, note o testi liberi del cliente.
//
// Una transazione `repeatable read, read only`; la forma chiusa `offerReviewFactsSchema` (`.strict()`) ricontrolla tutto
// prima di uscire. Trattativa sparita, chiusa, senza versioni o con il margine dell'ultima non calcolato: errori propri,
// nessun dato esce.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface OfferReviewFactsInput {
  organizationId: string;
  opportunityId: string;
  /** Istante di riferimento (orologio iniettabile). */
  now: Date;
}

export const OFFER_REVIEW_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** La trattativa non è (più) leggibile nell'azienda indicata. */
export class OfferReviewSubjectMissing extends Error {
  constructor() {
    super('Trattativa non trovata in questa azienda');
    this.name = 'OfferReviewSubjectMissing';
  }
}

/** La trattativa è chiusa (vinta o persa): niente parere. */
export class OfferReviewSubjectClosed extends Error {
  constructor() {
    super('Trattativa chiusa');
    this.name = 'OfferReviewSubjectClosed';
  }
}

/** Il margine dell'ultima versione si calcola? Se no, perché (nessuna versione: `version` null). */
export interface OfferReviewMarginState {
  available: boolean;
  version: number | null;
  reasons: MarginReasonCodeValue[];
}

/** Nessuna versione dell'offerta, o il margine dell'ultima non si calcola: niente parere. */
export class OfferReviewMarginNotAvailable extends Error {
  constructor(readonly state: OfferReviewMarginState) {
    super('Margine dell’ultima versione non disponibile');
    this.name = 'OfferReviewMarginNotAvailable';
  }
}

/**
 * Margine dell'ultima versione (la prima della risposta, dalla più recente): disponibile se calcolato. Altrimenti i motivi
 * globali (costo non dichiarato, stima mancante o con errori) e quello della versione, senza ripetizioni.
 */
export function offerReviewMarginState(margin: OpportunityMarginResponse): OfferReviewMarginState {
  const latest = margin.versions[0];
  if (!latest) return { available: false, version: null, reasons: [...margin.reasons] };
  if (latest.reason === null && latest.marginMin !== null && latest.marginMax !== null && latest.belowThreshold !== null) {
    return { available: true, version: latest.version, reasons: [] };
  }
  const reasons: MarginReasonCodeValue[] = [...margin.reasons];
  if (latest.reason !== null && !reasons.includes(latest.reason)) reasons.push(latest.reason);
  return { available: false, version: latest.version, reasons };
}

/** Margine dell'ultima versione nella transazione indicata; trattativa sparita ⇒ `OfferReviewSubjectMissing`. */
export async function readOfferReviewMarginStateIn(
  tx: Transaction,
  input: OfferReviewFactsInput,
): Promise<{ state: OfferReviewMarginState; read: OpportunityMarginRead }> {
  const read = await readOpportunityMarginIn(tx, input);
  if (!read) throw new OfferReviewSubjectMissing();
  return { state: offerReviewMarginState(read.response), read };
}

/** Legge i dati del parere in una transazione di sola lettura. */
export async function readOfferReviewFacts(db: Database, input: OfferReviewFactsInput): Promise<OfferReviewFacts> {
  return db.transaction((tx) => readOfferReviewFactsIn(tx, input), OFFER_REVIEW_READ_TRANSACTION);
}

const OPEN_STAGES = new Set(['open', 'proposal']);

/** Testo scritto da un modello (la stima) o dal proprietario (descrizione di una voce): ripulito, su una riga, troncato. */
function cleanLine(value: string, max: number): string {
  const safe = redactForModel(value).text.replace(/\s+/g, ' ').trim();
  return truncateText(safe === '' ? '-' : safe, max).text;
}

/** Ripulito e troncato, a capo conservati (la soluzione della stima). */
function cleanText(value: string, max: number): string {
  const safe = redactForModel(value).text.replace(/\n{3,}/g, '\n\n').trim();
  return truncateText(safe === '' ? '-' : safe, max).text;
}

type OverdueRow = {
  invoice_id: string;
  invoice_number: string;
  issue_date: string;
  document_type: string;
  currency: string;
  installment_id: string;
  due_date: string | null;
  amount: string;
};

/** Pagamenti del cliente: soli conteggi e somme in euro (stessa regola dello scaduto dei solleciti e del cruscotto). */
async function clientFacts(tx: Transaction, organizationId: string, clientId: string, today: string): Promise<NonNullable<OfferReviewFacts['client']>> {
  const rows = await tx.execute<OverdueRow>(sql`
    select i.id as invoice_id, i.number as invoice_number, i.issue_date::text as issue_date, i.document_type,
      p.currency::text as currency, p.id as installment_id, p.due_date::text as due_date, p.amount::text as amount
    from invoice_payments p
    join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
    where p.organization_id = ${organizationId} and i.client_id = ${clientId} and i.direction = 'issued'
      and p.status = 'not_paid' and p.removed_at is null and i.missing_since is null and p.due_date < ${today}::date`);
  const overdue = overdueReminderInstallments(
    [...rows].map((row) => ({
      invoiceId: row.invoice_id,
      installmentId: row.installment_id,
      invoiceNumber: row.invoice_number,
      issueDate: row.issue_date,
      documentType: row.document_type,
      currency: row.currency,
      dueDate: row.due_date,
      amountCents: parseCents(row.amount),
    })),
    today,
  );
  const [issued] = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from invoices i
    where i.organization_id = ${organizationId} and i.client_id = ${clientId} and i.direction = 'issued'
      and i.document_type = 'invoice' and i.missing_since is null
      and i.issue_date > (${today}::date - interval '12 months')::date and i.issue_date <= ${today}::date`);
  return {
    overdueInstallments: overdue.length,
    overdueInvoices: new Set(overdue.map((item) => item.invoiceId)).size,
    overdueAmount: formatCents(overdue.reduce((sum, item) => sum + item.amountCents, 0n)),
    maxDaysLate: overdue.length === 0 ? null : Math.max(...overdue.map((item) => item.daysOverdue)),
    invoicesLast12Months: Number(issued?.n ?? 0),
  };
}

export async function readOfferReviewFactsIn(tx: Transaction, input: OfferReviewFactsInput): Promise<OfferReviewFacts> {
  return (await readOfferReviewFactsWithMarginIn(tx, input)).facts;
}

/**
 * Dati del parere e margine letto (con la stima usata), nella stessa transazione: la valutazione del CEO
 * (`offer-assessment-facts.ts`) riparte da qui, così trattativa, offerta, margine e scaduto sono gli stessi per costruzione.
 */
export async function readOfferReviewFactsWithMarginIn(
  tx: Transaction,
  input: OfferReviewFactsInput,
): Promise<{ facts: OfferReviewFacts; read: OpportunityMarginRead }> {
  const { organizationId, opportunityId, now } = input;
  const today = romeDate(now);
  const [opportunity] = await tx
    .select({
      id: opportunities.id,
      title: opportunities.title,
      stage: opportunities.stage,
      currency: opportunities.currency,
      expectedCloseDate: opportunities.expectedCloseDate,
      estimatedValue: opportunities.estimatedValue,
      clientId: opportunities.clientId,
    })
    .from(opportunities)
    .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, opportunityId)))
    .limit(1);
  if (!opportunity) throw new OfferReviewSubjectMissing();
  if (!OPEN_STAGES.has(opportunity.stage)) throw new OfferReviewSubjectClosed();

  // --- margine dell'ultima versione: la stessa funzione dell'API, mai ricalcolato qui ---
  const { state, read } = await readOfferReviewMarginStateIn(tx, input);
  const margin = read.response;
  const latestMargin = margin.versions[0];
  const used = read.usedEstimate;
  if (
    !state.available ||
    !latestMargin ||
    !used ||
    !margin.cost ||
    !margin.estimatedCost ||
    !margin.estimate ||
    latestMargin.marginMin === null ||
    latestMargin.marginMax === null ||
    latestMargin.belowThreshold === null
  ) {
    throw new OfferReviewMarginNotAvailable(state);
  }

  // --- ultima versione: totale, validità e voci con gli importi ---
  const [latest] = await tx
    .select({
      id: proposals.id,
      version: proposals.version,
      status: proposals.status,
      amount: proposals.amount,
      vatAmount: proposals.vatAmount,
      grossAmount: proposals.grossAmount,
      currency: proposals.currency,
      validUntil: proposals.validUntil,
    })
    .from(proposals)
    .where(and(eq(proposals.organizationId, organizationId), eq(proposals.opportunityId, opportunity.id)))
    .orderBy(desc(proposals.version))
    .limit(1);
  if (!latest || latest.id !== latestMargin.proposalId) throw new OfferReviewMarginNotAvailable(state);
  const items = await tx
    .select({
      code: proposalItems.code,
      description: proposalItems.description,
      kind: proposalItems.kind,
      catalogKind: serviceCatalogItems.kind,
      quantity: proposalItems.quantity,
      unit: proposalItems.unit,
      unitAmount: proposalItems.unitAmount,
      lineAmount: proposalItems.lineAmount,
      discountPercent: proposalItems.discountPercent,
      lineNetAmount: proposalItems.lineNetAmount,
      vatRate: proposalItems.vatRate,
      vatNature: proposalItems.vatNature,
    })
    .from(proposalItems)
    .leftJoin(
      serviceCatalogItems,
      and(eq(serviceCatalogItems.organizationId, proposalItems.organizationId), eq(serviceCatalogItems.id, proposalItems.catalogItemId)),
    )
    .where(and(eq(proposalItems.organizationId, organizationId), eq(proposalItems.proposalId, latest.id)))
    .orderBy(asc(proposalItems.position))
    .limit(OFFER_REVIEW_INPUT_LIMITS.items);

  type Offer = OfferReviewFacts['offer'];
  const output = used.output;
  const facts: OfferReviewFacts = {
    schemaVersion: 2,
    generatedAt: now.toISOString(),
    today,
    opportunity: {
      title: cleanLine(opportunity.title, OFFER_REVIEW_INPUT_LIMITS.title),
      stage: opportunity.stage as OfferReviewFacts['opportunity']['stage'],
      currency: opportunity.currency,
      expectedCloseDate: opportunity.expectedCloseDate,
      estimatedValue: opportunity.estimatedValue,
    },
    offer: {
      version: latest.version,
      status: latest.status as Offer['status'],
      total: latest.amount,
      vatAmount: latest.vatAmount,
      grossAmount: latest.grossAmount,
      currency: latest.currency,
      validUntil: latest.validUntil,
      items: items.map((item) => ({
        code: item.code,
        description: cleanLine(item.description, OFFER_REVIEW_INPUT_LIMITS.itemDescription),
        kind: modelItemKind(effectiveProposalItemKind(item.kind, item.catalogKind).kind),
        quantity: item.quantity,
        unit: item.unit as Offer['items'][number]['unit'],
        unitAmount: item.unitAmount,
        lineAmount: item.lineAmount,
        discountPercent: item.discountPercent,
        lineNetAmount: item.lineNetAmount,
        vatRate: vatRateOf(item.vatRate),
        vatNature: isVatNature(item.vatNature) ? item.vatNature : null,
      })),
    },
    previousVersions: Math.max(0, margin.versions.length - 1),
    margin: {
      basis: latestMargin.basis,
      workTotal: latestMargin.workTotal,
      productTotal: latestMargin.productTotal,
      daysMin: margin.estimate.daysMin,
      daysMax: margin.estimate.daysMax,
      costMin: margin.estimatedCost.min,
      costMax: margin.estimatedCost.max,
      marginMin: latestMargin.marginMin,
      marginMax: latestMargin.marginMax,
      marginMinPercent: latestMargin.marginMinPercent?.value ?? null,
      marginMaxPercent: latestMargin.marginMaxPercent?.value ?? null,
      thresholdPercent: margin.cost.marginThresholdPercent,
      belowThreshold: latestMargin.belowThreshold,
      dailyCost: margin.cost.dailyCost,
      costVersion: margin.cost.version,
    },
    estimate: {
      completedAt: used.finishedAt,
      solution: cleanText(output.solution, OFFER_REVIEW_INPUT_LIMITS.solution),
      phases: output.phases.map((phase) => ({
        name: cleanLine(phase.name, OFFER_REVIEW_INPUT_LIMITS.phaseName),
        daysMin: phase.daysMin,
        daysMax: phase.daysMax,
      })),
      dependencies: output.dependencies.map((text) => cleanLine(text, OFFER_REVIEW_INPUT_LIMITS.dependency)),
      risks: output.risks.map((risk) => ({ text: cleanLine(risk.text, OFFER_REVIEW_INPUT_LIMITS.risk), impact: risk.impact })),
      assumptions: output.assumptions.map((text) => cleanLine(text, OFFER_REVIEW_INPUT_LIMITS.assumption)),
      confidence: output.confidence,
      warnings: [...used.checks.warnings],
    },
    client: await clientFacts(tx, organizationId, opportunity.clientId, today),
  };
  // Forma chiusa: nessun campo in più, nessun testo oltre i tetti.
  return { facts: offerReviewFactsSchema.parse(facts), read };
}
