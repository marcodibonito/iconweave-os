import {
  type CeoInitiativeRecommendationFacts,
  ceoInitiativeRecommendationFactsSchema,
  type CfoInitiativeReviewFacts,
  cfoInitiativeReviewFactsSchema,
  cfoInitiativeReviewOutputSchema,
  cmoInitiativeReviewOutputSchema,
  CONCURRENT_RESEARCH_CAP_MAX,
  CONCURRENT_RESEARCH_CAP_MIN,
  ctoInitiativeReviewOutputSchema,
  DAILY_INITIATIVE_CAP_MAX,
  DAILY_INITIATIVE_CAP_MIN,
  INITIATIVE_DOSSIER_TASK,
  INITIATIVE_KINDS,
  INITIATIVE_RECOMMENDATION_TASK,
  INITIATIVE_REVIEW_INPUT_LIMITS,
  INITIATIVE_STATUSES,
  type InitiativeDossierFacts,
  type InitiativeInputMissing,
  type InitiativeOpinionFacts,
  type InitiativeOpinionTaskKey,
  initiativeDossierOutputSchema,
  initiativeReportBasis,
  initiativeReportStaleCodes,
  type InitiativeReviewDossier,
  type InitiativeReviewFacts,
  initiativeReviewFactsSchema,
  parseInitiativeDossierChecks,
  parseInitiativeReviewChecks,
  PROPOSED_CONCURRENT_RESEARCH_CAP,
  PROPOSED_DAILY_INITIATIVE_CAP,
} from '@iconweave/contracts';
import { ACTIVE_RESEARCH_STATUSES, INITIATIVE_DOSSIER_CLOSED_STATUSES, redactForModel, truncateText } from '@iconweave/core';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { agentReports } from './generated/schema.js';
import type { Database } from './index.js';
import { fitInitiativeDossierFacts, INITIATIVE_DOSSIER_FACTS_MAX_BYTES, readInitiativeDossierFactsIn } from './initiative-dossier-facts.js';
import { countActiveResearch, countAutonomousInitiatives } from './initiatives.js';
import { capInUse } from './weekly-review-facts.js';

// Dati in ingresso dei pareri sull'iniziativa (`cmo.initiative_review`, `cto.initiative_review`, `cfo.initiative_review`,
// `ceo.initiative_recommendation`; dati riservati). La base è quella del dossier dell'R&D, letta con la STESSA funzione
// (`readInitiativeDossierFactsIn`) nella stessa transazione: iniziativa ripulita e troncata, evidenze «E1»…, rischi e
// alternative del proprietario, risultati e note del diario «F1»…, spese solo come totali; stessi errori (iniziativa
// sparita `InitiativeDossierSubjectMissing`, in uno stato finale `InitiativeDossierSubjectClosed`). In più, per tutti,
// l'ultimo dossier completato con i controlli superati, come dato, con `current` (scritto sull'iniziativa e sul diario di
// adesso). Il CFO riceve anche le iniziative di ricerca attive rispetto al tetto; il CEO i tre pareri (ognuno solo se
// completato con i controlli superati, l'ultimo così, con `current`), le altre iniziative aperte solo come conteggi e i
// tetti in uso. Il testo degli altri agenti è un dato (regola 11): ripulito con `redactForModel` e troncato. Mai nomi,
// email, telefoni, partite IVA o identificativi di persone.
//
// Una transazione `repeatable read, read only`; la forma chiusa del compito ricontrolla tutto prima di uscire.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface InitiativeReviewFactsInput {
  organizationId: string;
  initiativeId: string;
  taskKey: InitiativeOpinionTaskKey;
  now: Date;
}

export const INITIATIVE_REVIEW_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Rapporti completati guardati al più (dal più recente) per trovarne uno con i controlli superati. */
export const INITIATIVE_REVIEW_REPORTS_SCANNED = 20;

const L = INITIATIVE_REVIEW_INPUT_LIMITS;

/** Legge i dati del parere in una transazione di sola lettura (`INITIATIVE_REVIEW_READ_TRANSACTION`). */
export async function readInitiativeReviewFacts(db: Database, input: InitiativeReviewFactsInput): Promise<InitiativeOpinionFacts> {
  return db.transaction((tx) => readInitiativeReviewFactsIn(tx, input), INITIATIVE_REVIEW_READ_TRANSACTION);
}

const iso = (value: string | Date): string => new Date(value).toISOString();

/** Testo di un altro agente: ripulito, su una riga, troncato. */
function cleanLine(value: string, max: number): string {
  const safe = redactForModel(value).text.replace(/\s+/g, ' ').trim();
  return truncateText(safe === '' ? '-' : safe, max).text;
}
const cleanList = (values: readonly string[], maxItems: number): string[] => values.slice(0, maxItems).map((value) => cleanLine(value, L.item));
const refsOf = (values: readonly string[]): string[] =>
  values
    .map((ref) => ref.trim())
    .filter((ref) => /^[EF]\d{1,3}$/.test(ref))
    .slice(0, L.refs);

type CompletedRow = { id: string; input: unknown; output: unknown; outputChecks: unknown; finishedAt: string | null };

async function completedReports(tx: Transaction, organizationId: string, initiativeId: string, taskKey: string): Promise<CompletedRow[]> {
  return tx
    .select({
      id: agentReports.id,
      input: agentReports.input,
      output: agentReports.output,
      outputChecks: agentReports.outputChecks,
      finishedAt: agentReports.finishedAt,
    })
    .from(agentReports)
    .where(
      and(
        eq(agentReports.organizationId, organizationId),
        eq(agentReports.taskKey, taskKey),
        eq(agentReports.initiativeId, initiativeId),
        eq(agentReports.status, 'completed'),
        isNotNull(agentReports.finishedAt),
      ),
    )
    .orderBy(desc(agentReports.finishedAt), desc(agentReports.id))
    .limit(INITIATIVE_REVIEW_REPORTS_SCANNED);
}

/** Com'è l'iniziativa adesso, per dire se un rapporto è attuale. */
function currentState(base: InitiativeDossierFacts) {
  return { version: base.initiative.version, journalTotal: base.journal.totalEntries, lastEntryAt: base.journal.lastEntryAt };
}

/** Il primo rapporto (dal più recente) con la risposta in forma e i controlli superati; altrimenti il motivo. */
function firstPassed<T>(
  rows: readonly CompletedRow[],
  parse: (output: unknown) => T | null,
  passed: (checks: unknown) => boolean,
): { row: CompletedRow & { finishedAt: string }; output: T } | { missing: InitiativeInputMissing } {
  for (const row of rows) {
    const output = parse(row.output);
    if (output === null || !passed(row.outputChecks) || row.finishedAt === null) continue;
    return { row: { ...row, finishedAt: row.finishedAt }, output };
  }
  return { missing: rows.length === 0 ? 'NONE' : 'NOT_PASSED' };
}

/** Ultimo dossier dell'R&D completato con i controlli superati, come dato; con il motivo se manca. */
async function readDossierBlock(
  tx: Transaction,
  input: InitiativeReviewFactsInput,
  base: InitiativeDossierFacts,
): Promise<{ dossier: InitiativeReviewDossier | null; missing: InitiativeInputMissing | null }> {
  const rows = await completedReports(tx, input.organizationId, input.initiativeId, INITIATIVE_DOSSIER_TASK);
  const found = firstPassed(
    rows,
    (value) => {
      const parsed = initiativeDossierOutputSchema.safeParse(value);
      return parsed.success ? parsed.data : null;
    },
    (checks) => parseInitiativeDossierChecks(checks)?.passed === true,
  );
  if ('missing' in found) return { dossier: null, missing: found.missing };
  const { row, output } = found;
  const staleBecause = initiativeReportStaleCodes({ ...initiativeReportBasis(row.input), dossierReportId: undefined }, currentState(base));
  return {
    missing: null,
    dossier: {
      reportId: row.id,
      completedAt: iso(row.finishedAt),
      current: staleBecause.length === 0,
      staleBecause,
      summary: cleanLine(output.summary, L.summary),
      problem: cleanLine(output.problem, L.problem),
      facts: output.facts.slice(0, L.dossierFacts).map((item) => ({ text: cleanLine(item.text, L.item), sources: refsOf(item.sources) })),
      inferences: output.inferences
        .slice(0, L.dossierInferences)
        .map((item) => ({ text: cleanLine(item.text, L.item), basedOn: refsOf(item.basedOn) })),
      hypotheses: output.hypotheses
        .slice(0, L.dossierHypotheses)
        .map((item) => ({ text: cleanLine(item.text, L.item), howToTest: cleanLine(item.howToTest, L.item) })),
      limits: cleanList(output.limits, L.dossierLimits),
      alternatives: output.alternatives
        .slice(0, L.dossierAlternatives)
        .map((item) => ({ kind: item.kind, title: cleanLine(item.title, L.alternativeTitle) })),
    },
  };
}

/** Le letture, dentro una transazione già aperta dal chiamante (con `INITIATIVE_REVIEW_READ_TRANSACTION`). */
export async function readInitiativeReviewFactsIn(tx: Transaction, input: InitiativeReviewFactsInput): Promise<InitiativeOpinionFacts> {
  const { organizationId, initiativeId, taskKey, now } = input;
  // La base del dossier, con gli stessi errori (sparita, in uno stato finale).
  const base = await readInitiativeDossierFactsIn(tx, { organizationId, initiativeId, now });
  const { dossier, missing: dossierMissing } = await readDossierBlock(tx, input, base);
  const common: InitiativeReviewFacts = { ...base, dossier, dossierMissing };

  if (taskKey === 'cfo.initiative_review') {
    const policyLimits = await readPolicyLimits(tx, organizationId);
    const active = await countActiveResearch(tx, organizationId);
    const research = capInUse(
      policyLimits['concurrentResearchCap'],
      CONCURRENT_RESEARCH_CAP_MIN,
      CONCURRENT_RESEARCH_CAP_MAX,
      PROPOSED_CONCURRENT_RESEARCH_CAP,
    );
    const facts: CfoInitiativeReviewFacts = {
      ...common,
      research: {
        active,
        cap: research.limit,
        capProposed: research.proposed,
        includesThis: base.initiative.kind === 'research' && ACTIVE_RESEARCH_STATUSES.includes(base.initiative.status),
      },
    };
    return cfoInitiativeReviewFactsSchema.parse(fitInitiativeDossierFacts(facts, INITIATIVE_DOSSIER_FACTS_MAX_BYTES));
  }

  if (taskKey === INITIATIVE_RECOMMENDATION_TASK) {
    const facts: CeoInitiativeRecommendationFacts = {
      ...common,
      ...(await readReviewsBlock(tx, input, base, dossier?.reportId ?? null)),
      otherInitiatives: await readOtherInitiatives(tx, organizationId, initiativeId),
      caps: await readCaps(tx, organizationId, base.today),
    };
    return ceoInitiativeRecommendationFactsSchema.parse(fitInitiativeDossierFacts(facts, INITIATIVE_DOSSIER_FACTS_MAX_BYTES));
  }

  return initiativeReviewFactsSchema.parse(fitInitiativeDossierFacts(common, INITIATIVE_DOSSIER_FACTS_MAX_BYTES));
}

async function readPolicyLimits(tx: Transaction, organizationId: string): Promise<Record<string, unknown>> {
  const [policy] = await tx.execute<{ document: unknown }>(sql`
    select document from policy_versions where organization_id = ${organizationId} order by version desc limit 1`);
  return ((policy?.document ?? null) as { limits?: Record<string, unknown> } | null)?.limits ?? {};
}

/** Tetti della regola 6 in uso, con i conteggi di adesso (stessa forma e stesse regole della rassegna della ricerca). */
async function readCaps(tx: Transaction, organizationId: string, today: string): Promise<CeoInitiativeRecommendationFacts['caps']> {
  const limits = await readPolicyLimits(tx, organizationId);
  const daily = capInUse(limits['dailyInitiativeCap'], DAILY_INITIATIVE_CAP_MIN, DAILY_INITIATIVE_CAP_MAX, PROPOSED_DAILY_INITIATIVE_CAP);
  const research = capInUse(limits['concurrentResearchCap'], CONCURRENT_RESEARCH_CAP_MIN, CONCURRENT_RESEARCH_CAP_MAX, PROPOSED_CONCURRENT_RESEARCH_CAP);
  return {
    dailyInitiativeCap: { ...daily, usedToday: await countAutonomousInitiatives(tx, organizationId, today) },
    concurrentResearchCap: { ...research, active: await countActiveResearch(tx, organizationId) },
  };
}

/** Le ALTRE iniziative non finali dell'azienda, solo conteggi per stato e per tipo. */
async function readOtherInitiatives(
  tx: Transaction,
  organizationId: string,
  initiativeId: string,
): Promise<CeoInitiativeRecommendationFacts['otherInitiatives']> {
  const closed = sql.join(
    INITIATIVE_DOSSIER_CLOSED_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  );
  const rows = await tx.execute<{ status: string; kind: string; n: number }>(sql`
    select status, kind, count(*)::int as n from initiatives
    where organization_id = ${organizationId} and id <> ${initiativeId} and status not in (${closed})
    group by status, kind`);
  const byStatus = INITIATIVE_STATUSES.flatMap((code) => {
    const n = rows.filter((row) => row.status === code).reduce((sum, row) => sum + row.n, 0);
    return n > 0 ? [{ code, count: n }] : [];
  });
  const byKind = INITIATIVE_KINDS.flatMap((code) => {
    const n = rows.filter((row) => row.kind === code).reduce((sum, row) => sum + row.n, 0);
    return n > 0 ? [{ code, count: n }] : [];
  });
  return { total: byStatus.reduce((sum, item) => sum + item.count, 0), byStatus, byKind };
}

/** I tre pareri per il CEO, ognuno solo se completato con i controlli superati; `current` anche sul dossier usato. */
async function readReviewsBlock(
  tx: Transaction,
  input: InitiativeReviewFactsInput,
  base: InitiativeDossierFacts,
  dossierReportId: string | null,
): Promise<Pick<CeoInitiativeRecommendationFacts, 'reviews' | 'reviewsMissing'>> {
  const { organizationId, initiativeId } = input;
  const passed = (checks: unknown) => parseInitiativeReviewChecks(checks)?.passed === true;
  const state = { ...currentState(base), dossierReportId };
  const commonOf = (row: CompletedRow & { finishedAt: string }, output: { summary: string; reasons: { text: string }[]; questions: string[] }) => {
    const staleBecause = initiativeReportStaleCodes(initiativeReportBasis(row.input), state);
    return {
      reportId: row.id,
      completedAt: iso(row.finishedAt),
      current: staleBecause.length === 0,
      staleBecause,
      summary: cleanLine(output.summary, L.summary),
      reasons: cleanList(
        output.reasons.map((reason) => reason.text),
        L.reasons,
      ),
      questions: cleanList(output.questions, L.questions),
    };
  };
  const cmoRows = await completedReports(tx, organizationId, initiativeId, 'cmo.initiative_review');
  const ctoRows = await completedReports(tx, organizationId, initiativeId, 'cto.initiative_review');
  const cfoRows = await completedReports(tx, organizationId, initiativeId, 'cfo.initiative_review');
  const cmo = firstPassed(cmoRows, (value) => cmoInitiativeReviewOutputSchema.safeParse(value).data ?? null, passed);
  const cto = firstPassed(ctoRows, (value) => ctoInitiativeReviewOutputSchema.safeParse(value).data ?? null, passed);
  const cfo = firstPassed(cfoRows, (value) => cfoInitiativeReviewOutputSchema.safeParse(value).data ?? null, passed);
  return {
    reviews: {
      cmo:
        'missing' in cmo
          ? null
          : {
              ...commonOf(cmo.row, cmo.output),
              problemRelevance: cmo.output.problemRelevance,
              interestEvidence: cmo.output.interestEvidence,
              missingInterestEvidence: cleanList(cmo.output.missingInterestEvidence, L.lists),
              risks: cleanList(cmo.output.risks, L.risks),
            },
      cto:
        'missing' in cto
          ? null
          : {
              ...commonOf(cto.row, cto.output),
              feasibility: cto.output.feasibility,
              technicalRisks: cto.output.technicalRisks
                .slice(0, L.risks)
                .map((risk) => ({ text: cleanLine(risk.text, L.item), severity: risk.severity })),
              dependencies: cleanList(cto.output.dependencies, L.lists),
            },
      cfo:
        'missing' in cfo
          ? null
          : { ...commonOf(cfo.row, cfo.output), sustainability: cfo.output.sustainability, risks: cleanList(cfo.output.risks, L.risks) },
    },
    reviewsMissing: {
      cmo: 'missing' in cmo ? cmo.missing : null,
      cto: 'missing' in cto ? cto.missing : null,
      cfo: 'missing' in cfo ? cfo.missing : null,
    },
  };
}
