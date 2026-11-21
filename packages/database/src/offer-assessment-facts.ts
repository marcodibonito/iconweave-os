import {
  LEAD_QUALIFICATION_TASK,
  leadQualificationOutputSchema,
  OFFER_ASSESSMENT_CLOSING_WINDOW_DAYS,
  OFFER_ASSESSMENT_INPUT_LIMITS,
  OFFER_ESTIMATE_TASK,
  OFFER_REVIEW_TASK,
  type OfferAssessmentFacts,
  offerAssessmentFactsSchema,
  offerReviewBasis,
  offerReviewOutputSchema,
  offerReviewStaleCodes,
  parseLeadQualificationChecks,
  parseOfferReviewChecks,
} from '@iconweave/contracts';
import { redactForModel, truncateText } from '@iconweave/core';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { agentReports, opportunities } from './generated/schema.js';
import type { Database } from './index.js';
import { type OfferReviewFactsInput, readOfferReviewFactsWithMarginIn } from './offer-review-facts.js';

// Dati in ingresso della valutazione del CEO sull'offerta (`ceo.offer_assessment`, dati riservati). Riparte dai dati del
// parere del CFO letti nella STESSA transazione (`readOfferReviewFactsWithMarginIn`): trattativa, ultima versione con le
// voci, margine di `GET /opportunities/{id}/margin` e scaduto del cliente sono gli stessi numeri per costruzione, con gli
// stessi errori (trattativa sparita `OfferReviewSubjectMissing`, chiusa `OfferReviewSubjectClosed`, margine non
// calcolato `OfferReviewMarginNotAvailable`). Aggiunge, ognuno SOLO se completato con i controlli superati: la stima del
// CTO usata (se è stata scritta sull'ultima versione), l'ultima qualificazione del lead (adeguatezza, bisogno, contesto,
// lacune, prossimo passo) e l'ultimo parere del CFO (valutazione, rilievi, domande, e se riguarda ancora i dati di
// adesso); assenti ⇒ null con il motivo in `missing`. Per la priorità le ALTRE trattative aperte dell'azienda solo come
// conteggi e somme in euro, e le versioni d'offerta in attesa di consenso. Il testo degli altri agenti è un dato (regola
// 11): ripulito con `redactForModel` e troncato. Mai nome del cliente, email, telefono, partita IVA, indirizzo, oggetto o
// testo dell'offerta; delle altre trattative mai titoli, nomi o identificativi.
//
// Una transazione `repeatable read, read only`; la forma chiusa `offerAssessmentFactsSchema` (`.strict()`) ricontrolla
// tutto prima di uscire.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export type OfferAssessmentFactsInput = OfferReviewFactsInput;

export const OFFER_ASSESSMENT_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Rapporti completati guardati al più (dal più recente) per trovarne uno con i controlli superati. */
export const OFFER_ASSESSMENT_REPORTS_SCANNED = 20;

/** Legge i dati della valutazione in una transazione di sola lettura. */
export async function readOfferAssessmentFacts(db: Database, input: OfferAssessmentFactsInput): Promise<OfferAssessmentFacts> {
  return db.transaction((tx) => readOfferAssessmentFactsIn(tx, input), OFFER_ASSESSMENT_READ_TRANSACTION);
}

const iso = (value: string | Date): string => new Date(value).toISOString();

/** Testo di un altro agente: ripulito, su una riga, troncato. */
function cleanLine(value: string, max: number): string {
  const safe = redactForModel(value).text.replace(/\s+/g, ' ').trim();
  return truncateText(safe === '' ? '-' : safe, max).text;
}

type CompletedRow = { input: unknown; output: unknown; outputChecks: unknown; finishedAt: string | null };

async function completedReports(
  tx: Transaction,
  organizationId: string,
  taskKey: string,
  subject: { leadId: string } | { opportunityId: string },
): Promise<CompletedRow[]> {
  const subjectFilter = 'leadId' in subject ? eq(agentReports.leadId, subject.leadId) : eq(agentReports.opportunityId, subject.opportunityId);
  return tx
    .select({ input: agentReports.input, output: agentReports.output, outputChecks: agentReports.outputChecks, finishedAt: agentReports.finishedAt })
    .from(agentReports)
    .where(
      and(
        eq(agentReports.organizationId, organizationId),
        eq(agentReports.taskKey, taskKey),
        subjectFilter,
        eq(agentReports.status, 'completed'),
        isNotNull(agentReports.finishedAt),
      ),
    )
    .orderBy(desc(agentReports.finishedAt), desc(agentReports.id))
    .limit(OFFER_ASSESSMENT_REPORTS_SCANNED);
}

type PipelineRow = {
  n: number;
  open: number;
  proposal: number;
  eur: string;
  without_value: number;
  other_currencies: number;
  closing: number;
};

export async function readOfferAssessmentFactsIn(tx: Transaction, input: OfferAssessmentFactsInput): Promise<OfferAssessmentFacts> {
  const { organizationId, opportunityId } = input;
  // Trattativa, offerta, margine, stima usata e scaduto: gli stessi del parere del CFO (e degli stessi errori).
  const { facts: base, read } = await readOfferReviewFactsWithMarginIn(tx, input);
  const today = base.today;

  const [opportunity] = await tx
    .select({ leadId: opportunities.leadId })
    .from(opportunities)
    .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, opportunityId)))
    .limit(1);

  // --- stima del CTO: quella usata per il margine; attuale se scritta sull'ultima versione ---
  let estimate: OfferAssessmentFacts['estimate'] = null;
  let estimateMissing: OfferAssessmentFacts['missing']['estimate'] = null;
  const used = read.usedEstimate;
  if (used) {
    const [row] = await tx
      .select({ input: agentReports.input })
      .from(agentReports)
      .where(and(eq(agentReports.organizationId, organizationId), eq(agentReports.id, used.reportId), eq(agentReports.taskKey, OFFER_ESTIMATE_TASK)))
      .limit(1);
    const estimateInput = (row?.input ?? null) as { offer?: { version?: unknown } | null } | null;
    estimate = {
      completedAt: base.estimate.completedAt,
      current: estimateInput?.offer?.version === base.offer.version,
      solution: base.estimate.solution,
      phases: base.estimate.phases,
      risks: base.estimate.risks,
      assumptions: base.estimate.assumptions,
      confidence: base.estimate.confidence,
      warnings: base.estimate.warnings,
    };
  } else {
    estimateMissing = read.response.reasons.includes('ESTIMATE_HAS_ERRORS') ? 'NOT_PASSED' : 'NONE';
  }

  // --- qualificazione del lead: l'ultima completata con i controlli superati ---
  let leadQualification: OfferAssessmentFacts['leadQualification'] = null;
  let leadMissing: OfferAssessmentFacts['missing']['leadQualification'] = null;
  if (!opportunity || opportunity.leadId === null) {
    leadMissing = 'NO_LEAD';
  } else {
    const rows = await completedReports(tx, organizationId, LEAD_QUALIFICATION_TASK, { leadId: opportunity.leadId });
    for (const row of rows) {
      const output = leadQualificationOutputSchema.safeParse(row.output);
      if (!output.success || parseLeadQualificationChecks(row.outputChecks)?.passed !== true || row.finishedAt === null) continue;
      leadQualification = {
        completedAt: iso(row.finishedAt),
        fit: output.data.fit,
        need: cleanLine(output.data.need, OFFER_ASSESSMENT_INPUT_LIMITS.need),
        context: cleanLine(output.data.context, OFFER_ASSESSMENT_INPUT_LIMITS.context),
        missingInfo: output.data.missingInfo
          .slice(0, OFFER_ASSESSMENT_INPUT_LIMITS.missingInfo)
          .map((text) => cleanLine(text, OFFER_ASSESSMENT_INPUT_LIMITS.question)),
        nextStep: output.data.nextStep,
      };
      break;
    }
    if (leadQualification === null) leadMissing = rows.length === 0 ? 'NONE' : 'NOT_PASSED';
  }

  // --- parere del CFO: l'ultimo completato con i controlli superati, attuale o no ---
  let cfoReview: OfferAssessmentFacts['cfoReview'] = null;
  let reviewMissing: OfferAssessmentFacts['missing']['cfoReview'] = null;
  const reviews = await completedReports(tx, organizationId, OFFER_REVIEW_TASK, { opportunityId });
  for (const row of reviews) {
    const output = offerReviewOutputSchema.safeParse(row.output);
    if (!output.success || parseOfferReviewChecks(row.outputChecks)?.passed !== true || row.finishedAt === null) continue;
    const basis = offerReviewBasis(row.input);
    const staleBecause = offerReviewStaleCodes(basis, {
      latestVersion: base.offer.version,
      estimateFinishedAt: used ? used.finishedAt : null,
      costVersion: base.margin.costVersion,
    });
    cfoReview = {
      completedAt: iso(row.finishedAt),
      current: staleBecause.length === 0,
      staleBecause,
      offerVersion: basis.offerVersion,
      assessment: output.data.assessment,
      findings: output.data.findings.slice(0, OFFER_ASSESSMENT_INPUT_LIMITS.findings).map((finding) => ({
        topic: finding.topic,
        severity: finding.severity,
        text: cleanLine(finding.text, OFFER_ASSESSMENT_INPUT_LIMITS.findingText),
      })),
      questions: output.data.questions
        .slice(0, OFFER_ASSESSMENT_INPUT_LIMITS.reviewQuestions)
        .map((text) => cleanLine(text, OFFER_ASSESSMENT_INPUT_LIMITS.question)),
    };
    break;
  }
  if (cfoReview === null) reviewMissing = reviews.length === 0 ? 'NONE' : 'NOT_PASSED';

  // --- le altre trattative aperte: soli conteggi e somme (mai titoli, nomi o identificativi) ---
  const [pipeline] = await tx.execute<PipelineRow>(sql`
    select count(*)::int as n,
      (count(*) filter (where o.stage = 'open'))::int as open,
      (count(*) filter (where o.stage = 'proposal'))::int as proposal,
      (coalesce(sum(o.estimated_value) filter (where o.currency = 'EUR'), 0))::numeric(16, 2)::text as eur,
      (count(*) filter (where o.estimated_value is null))::int as without_value,
      (count(*) filter (where o.estimated_value is not null and o.currency <> 'EUR'))::int as other_currencies,
      (count(*) filter (where o.expected_close_date between ${today}::date
        and (${today}::date + ${OFFER_ASSESSMENT_CLOSING_WINDOW_DAYS}::int)))::int as closing
    from opportunities o
    where o.organization_id = ${organizationId} and o.id <> ${opportunityId} and o.stage in ('open', 'proposal')`);
  const [awaiting] = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from proposals p
    where p.organization_id = ${organizationId} and p.status = 'pending_approval'`);

  const facts: OfferAssessmentFacts = {
    schemaVersion: 1,
    generatedAt: base.generatedAt,
    today,
    opportunity: base.opportunity,
    offer: base.offer,
    previousVersions: base.previousVersions,
    margin: base.margin,
    estimate,
    leadQualification,
    cfoReview,
    missing: { estimate: estimateMissing, leadQualification: leadMissing, cfoReview: reviewMissing },
    client: base.client
      ? {
          overdueInstallments: base.client.overdueInstallments,
          overdueInvoices: base.client.overdueInvoices,
          overdueAmount: base.client.overdueAmount,
          maxDaysLate: base.client.maxDaysLate,
        }
      : null,
    pipeline: {
      otherOpenOpportunities: Number(pipeline?.n ?? 0),
      otherEstimatedValueEur: pipeline?.eur ?? '0.00',
      otherWithoutValue: Number(pipeline?.without_value ?? 0),
      otherInOtherCurrencies: Number(pipeline?.other_currencies ?? 0),
      otherByStage: { open: Number(pipeline?.open ?? 0), proposal: Number(pipeline?.proposal ?? 0) },
      closingWindowDays: OFFER_ASSESSMENT_CLOSING_WINDOW_DAYS,
      otherClosingWithin30Days: Number(pipeline?.closing ?? 0),
      offersAwaitingApproval: Number(awaiting?.n ?? 0),
    },
  };
  // Forma chiusa: nessun campo in più, nessun testo oltre i tetti.
  return offerAssessmentFactsSchema.parse(facts);
}
