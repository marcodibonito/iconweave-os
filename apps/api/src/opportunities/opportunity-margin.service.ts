import { Inject, Injectable } from '@nestjs/common';
import {
  effectiveProposalItemKind,
  OFFER_ESTIMATE_TASK,
  offerEstimateOutputSchema,
  type OfferEstimateReportOutput,
  type OpportunityMarginResponse,
  parseOfferEstimateChecks,
  type OfferEstimateChecks,
} from '@iconweave/contracts';
import { computeOfferMargin, type MarginInput, type MarginItemInput } from '@iconweave/core';
import { and, asc, desc, eq, inArray, latestInternalCost, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { notFound } from '../common/domain-error.js';
import { type Executor, iso, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { agentReports, opportunities, proposalItems, proposals, serviceCatalogItems } = schema;

const OPPORTUNITY_NOT_FOUND = 'Trattativa non trovata.';
/** Stime completate guardate al più (dalla più recente) per trovare quella usabile. */
const ESTIMATES_SCANNED = 50;

/** Stima completata, ricontrollata: risposta e controlli; fuori forma ⇒ trattata come con errori gravi. */
interface CompletedEstimate {
  reportId: string;
  finishedAt: string;
  output: OfferEstimateReportOutput | null;
  checks: OfferEstimateChecks | null;
}

/**
 * Stima usata per il margine: l'ultima completata con i controlli senza errori gravi. Se ce ne sono di completate ma tutte
 * con errori ⇒ `has_errors`; nessuna ⇒ `missing`. `newerWithErrors`: dopo quella usata c'è una stima con errori gravi.
 */
export function pickEstimate(rows: readonly CompletedEstimate[]):
  | { status: 'ok'; used: CompletedEstimate & { output: OfferEstimateReportOutput; checks: OfferEstimateChecks }; newerWithErrors: boolean }
  | { status: 'missing' }
  | { status: 'has_errors' } {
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

/**
 * Margine di una trattativa, calcolato alla lettura e mai salvato (regola 1: lo calcola il codice, `computeOfferMargin`
 * di core): costo giornaliero interno in vigore, giornate della stima del CTO usata, totale di ogni versione dell'offerta
 * e righe con il loro tipo (prodotto o lavoro; migrazione 0032): il costo del lavoro si confronta con il solo totale del
 * lavoro. Il tipo di una riga è il suo, altrimenti quello attuale della voce del listino collegata, altrimenti da indicare.
 * Letture in una transazione `repeatable read, read only`, così stima, costo e versioni sono dello stesso istante.
 */
@Injectable()
export class OpportunityMarginService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async margin(owner: OwnerContext, id: string): Promise<OpportunityMarginResponse> {
    if (!isUuid(id)) throw notFound(OPPORTUNITY_NOT_FOUND);
    const organizationId = owner.organizationId;
    const now = this.clock.now();
    return this.database.db.transaction(
      async (tx) => {
        const [opportunity] = await tx
          .select({ id: opportunities.id })
          .from(opportunities)
          .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, id)))
          .limit(1);
        if (!opportunity) throw notFound(OPPORTUNITY_NOT_FOUND);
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
        const input: MarginInput = {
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
        const result = computeOfferMargin(input);
        const statusOf = new Map(versions.map((version) => [version.id, version.status]));
        return {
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
            status: statusOf.get(version.id) ?? 'draft',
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
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }
}

/** Righe delle versioni (una lettura), con il tipo come si legge e l'importo di riga. */
async function marginItems(tx: Executor, organizationId: string, proposalIds: readonly string[]): Promise<Map<string, MarginItemInput[]>> {
  const grouped = new Map<string, MarginItemInput[]>();
  if (proposalIds.length === 0) return grouped;
  const rows = await tx
    .select({
      proposalId: proposalItems.proposalId,
      kind: proposalItems.kind,
      catalogKind: serviceCatalogItems.kind,
      lineAmount: proposalItems.lineAmount,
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
    list.push({ kind: effectiveProposalItemKind(row.kind, row.catalogKind).kind, lineAmount: row.lineAmount });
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
    .limit(ESTIMATES_SCANNED);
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
