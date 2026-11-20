import {
  effectiveProposalItemKind,
  OFFER_ESTIMATE_TASK,
  type OfferEstimateChecks,
  offerEstimateOutputSchema,
  type OfferEstimateReportOutput,
  type OpportunityMarginResponse,
  parseOfferEstimateChecks,
} from '@iconweave/contracts';
import { computeOfferMargin, type MarginInput, type MarginItemInput } from '@iconweave/core';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { agentReports, opportunities, proposalItems, proposals, serviceCatalogItems } from './generated/schema.js';
import type { Database } from './index.js';
import { latestInternalCost } from './internal-cost.js';

// Margine di una trattativa (migrazioni 0031 e 0032), calcolato alla lettura e mai salvato (regola 1: lo calcola il
// codice, `computeOfferMargin` di core): costo giornaliero interno in vigore, giornate della stima del CTO usata, totale
// di ogni versione dell'offerta e righe con il loro tipo (prodotto o lavoro). Il tipo di una riga è il suo, altrimenti
// quello attuale della voce del listino collegata, altrimenti da indicare. Una sola funzione per l'API
// (`GET /opportunities/{id}/margin`) e per i dati del parere del CFO (`cfo.offer_review`): gli stessi numeri per
// costruzione. Si chiama dentro una transazione `repeatable read, read only` (stima, costo e versioni dello stesso istante).

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'insert' | 'execute'>;

/** Stime completate guardate al più (dalla più recente) per trovare quella usabile. */
export const MARGIN_ESTIMATES_SCANNED = 50;

/** Stima completata, ricontrollata: risposta e controlli; fuori forma ⇒ trattata come con errori gravi. */
export interface CompletedEstimate {
  reportId: string;
  finishedAt: string;
  output: OfferEstimateReportOutput | null;
  checks: OfferEstimateChecks | null;
}

export type UsedEstimate = CompletedEstimate & { output: OfferEstimateReportOutput; checks: OfferEstimateChecks };

/**
 * Stima usata per il margine: l'ultima completata con i controlli senza errori gravi. Se ce ne sono di completate ma tutte
 * con errori ⇒ `has_errors`; nessuna ⇒ `missing`. `newerWithErrors`: dopo quella usata c'è una stima con errori gravi.
 */
export function pickEstimate(
  rows: readonly CompletedEstimate[],
): { status: 'ok'; used: UsedEstimate; newerWithErrors: boolean } | { status: 'missing' } | { status: 'has_errors' } {
  if (rows.length === 0) return { status: 'missing' };
  let newerWithErrors = false;
  for (const row of rows) {
    if (row.output !== null && row.checks?.passed === true) {
      return { status: 'ok', used: { ...row, output: row.output, checks: row.checks }, newerWithErrors };
    }
    newerWithErrors = true;
  }
  return { status: 'has_errors' };
}

const iso = (value: string | Date): string => new Date(value).toISOString();

/** Margine letto: la risposta dell'API e la stima usata (per i dati del parere del CFO). */
export interface OpportunityMarginRead {
  response: OpportunityMarginResponse;
  usedEstimate: UsedEstimate | null;
}

/**
 * Margine della trattativa dell'azienda, oppure null se la trattativa non si legge (altra azienda o inesistente). Va
 * chiamata dentro una transazione `repeatable read, read only`.
 */
export async function readOpportunityMarginIn(
  tx: Executor,
  input: { organizationId: string; opportunityId: string; now: Date },
): Promise<OpportunityMarginRead | null> {
  const { organizationId, opportunityId: id, now } = input;
  const [opportunity] = await tx
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, id)))
    .limit(1);
  if (!opportunity) return null;
  const cost = await latestInternalCost(tx, organizationId);
  const estimates = await completedEstimates(tx, organizationId, id);
  const picked = pickEstimate(estimates);
  const versions = await tx
    .select({ id: proposals.id, version: proposals.version, status: proposals.status, amount: proposals.amount, currency: proposals.currency })
    .from(proposals)
    .where(and(eq(proposals.organizationId, organizationId), eq(proposals.opportunityId, id)))
    .orderBy(desc(proposals.version));
  const items = await marginItems(
    tx,
    organizationId,
    versions.map((version) => version.id),
  );
  const marginInput: MarginInput = {
    cost: cost ? { dailyCost: cost.dailyCost, currency: cost.currency, marginThresholdPercent: cost.marginThresholdPercent } : null,
    estimate: picked.status === 'ok' ? { status: 'ok', phases: picked.used.output.phases } : picked,
    versions: versions.map((version) => ({
      id: version.id,
      version: version.version,
      amount: version.amount,
      currency: version.currency,
      items: items.get(version.id) ?? [],
    })),
  };
  const result = computeOfferMargin(marginInput);
  const statusOf = new Map(versions.map((version) => [version.id, version.status]));
  const response: OpportunityMarginResponse = {
    opportunityId: id,
    computedAt: now.toISOString(),
    reasons: result.reasons,
    estimate:
      picked.status === 'ok' && result.days
        ? {
            reportId: picked.used.reportId,
            finishedAt: picked.used.finishedAt,
            daysMin: result.days.min,
            daysMax: result.days.max,
            phases: picked.used.output.phases.length,
            confidence: picked.used.output.confidence,
            warnings: picked.used.checks.warnings,
            newerWithErrors: picked.newerWithErrors,
          }
        : null,
    cost: cost
      ? { versionId: cost.id, version: cost.version, dailyCost: cost.dailyCost, currency: cost.currency, marginThresholdPercent: cost.marginThresholdPercent }
      : null,
    estimatedCost: result.cost,
    versions: result.versions.map((version) => ({
      proposalId: version.id,
      version: version.version,
      status: (statusOf.get(version.id) ?? 'draft') as OpportunityMarginResponse['versions'][number]['status'],
      total: version.total,
      currency: version.currency,
      basis: version.basis,
      workTotal: version.workTotal,
      productTotal: version.productTotal,
      itemsKindUnknown: version.itemsKindUnknown,
      marginMin: version.marginMin,
      marginMax: version.marginMax,
      marginMinPercent: version.marginMinPercent,
      marginMaxPercent: version.marginMaxPercent,
      belowThreshold: version.belowThreshold,
      reason: version.reason,
    })),
  };
  return { response, usedEstimate: picked.status === 'ok' ? picked.used : null };
}

/** Righe delle versioni (una lettura), con il tipo come si legge e l'imponibile di riga (dopo lo sconto, senza IVA). */
async function marginItems(tx: Executor, organizationId: string, proposalIds: readonly string[]): Promise<Map<string, MarginItemInput[]>> {
  const grouped = new Map<string, MarginItemInput[]>();
  if (proposalIds.length === 0) return grouped;
  const rows = await tx
    .select({
      proposalId: proposalItems.proposalId,
      kind: proposalItems.kind,
      catalogKind: serviceCatalogItems.kind,
      netAmount: proposalItems.lineNetAmount,
    })
    .from(proposalItems)
    .leftJoin(
      serviceCatalogItems,
      and(eq(serviceCatalogItems.organizationId, proposalItems.organizationId), eq(serviceCatalogItems.id, proposalItems.catalogItemId)),
    )
    .where(and(eq(proposalItems.organizationId, organizationId), inArray(proposalItems.proposalId, [...proposalIds])))
    .orderBy(asc(proposalItems.proposalId), asc(proposalItems.position));
  for (const row of rows) {
    const list = grouped.get(row.proposalId) ?? [];
    list.push({ kind: effectiveProposalItemKind(row.kind, row.catalogKind).kind, netAmount: row.netAmount });
    grouped.set(row.proposalId, list);
  }
  return grouped;
}

/** Stime completate della trattativa, dalla più recente, ricontrollate con lo schema della risposta e dei controlli. */
async function completedEstimates(tx: Executor, organizationId: string, opportunityId: string): Promise<CompletedEstimate[]> {
  const rows = await tx
    .select({ id: agentReports.id, output: agentReports.output, outputChecks: agentReports.outputChecks, finishedAt: agentReports.finishedAt })
    .from(agentReports)
    .where(
      and(
        eq(agentReports.organizationId, organizationId),
        eq(agentReports.taskKey, OFFER_ESTIMATE_TASK),
        eq(agentReports.opportunityId, opportunityId),
        eq(agentReports.status, 'completed'),
      ),
    )
    .orderBy(desc(agentReports.finishedAt), desc(agentReports.id))
    .limit(MARGIN_ESTIMATES_SCANNED);
  return rows.map((row) => {
    const parsed = offerEstimateOutputSchema.safeParse(row.output);
    return {
      reportId: row.id,
      finishedAt: row.finishedAt === null ? '' : iso(row.finishedAt),
      output: parsed.success ? parsed.data : null,
      checks: parseOfferEstimateChecks(row.outputChecks),
    };
  });
}
