import {
  LEAD_QUALIFICATION_TASK,
  OFFER_ASSESSMENT_TASK,
  OFFER_DRAFT_TASK,
  OFFER_ESTIMATE_TASK,
  OFFER_REVIEW_TASK,
  type OpportunityOutcomeResponse,
  type OpportunityOutcomeSummaryResponse,
  type OpportunityStage,
  OUTCOME_TASK_KEYS,
  outcomeBasis,
  type OutcomeBasisCode,
  type OutcomeExpectedMargin,
  type OutcomeReportMark,
  type OutcomeSummaryItem,
  type OutcomeTaskKey,
  type ProposalStatus,
} from '@iconweave/contracts';
import {
  agentCostTotals,
  type ClosedOutcomeInput,
  elapsedMs,
  MODEL_CALL_INTERRUPTED_CODE,
  OUTCOME_MIN_SAMPLE,
  outcomeDurations,
  outcomeIndicators,
  romeDate,
} from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';
import { readOpportunityMarginIn } from './opportunity-margin.js';

// Consuntivo di una trattativa e indicatori dell'anno (UC 01, baseline sezione 17), calcolati alla lettura e mai salvati
// (regola 1: li calcola il codice, `outcome-rules.ts` di core). Letture dentro una transazione `repeatable read, read
// only` aperta da chi chiama (API), così percorso, costi e margine sono dello stesso istante. Il margine previsto è
// quello di `readOpportunityMarginIn`, la stessa funzione di `GET /opportunities/{id}/margin`: gli stessi numeri per
// costruzione, mai ricalcolati qui.
//
// Rapporti della trattativa: quelli con `opportunity_id` (bozza del CMO, stima del CTO, parere del CFO, valutazione del
// CEO) più le qualificazioni del CMO sul suo lead (`lead_id`). Le loro chiamate ai modelli sono quelle elencate in
// `agent_reports.model_call_ids` (il guardiano della tabella vuole righe di `model_calls` della stessa azienda, agente e
// compito): addebitato = `cost_eur` delle chiamate chiuse, prenotato = `reserved_eur` di quelle ancora `started`. Le
// chiamate dei confronti tra modelli (`agent_key = 'benchmark'`) non hanno un rapporto e restano fuori comunque.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'insert' | 'execute'>;

/** Istante ISO in UTC con i millisecondi, calcolato dal database (indipendente dal fuso della sessione). */
const isoOf = (column: ReturnType<typeof sql.raw>) => sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const CLOSED_STAGES = ['won', 'lost'] as const;
type ClosedStage = (typeof CLOSED_STAGES)[number];
const isClosed = (stage: string): stage is ClosedStage => (CLOSED_STAGES as readonly string[]).includes(stage);

/** Compiti con la trattativa come soggetto (il quinto, la qualificazione, ha il lead). */
const OPPORTUNITY_TASKS = [OFFER_DRAFT_TASK, OFFER_ESTIMATE_TASK, OFFER_REVIEW_TASK, OFFER_ASSESSMENT_TASK] as const;

/** Base fissa del consuntivo: che cosa è contato ed escluso. */
const OUTCOME_BASIS_CODES_USED: readonly OutcomeBasisCode[] = [
  'AGENT_COSTS_FROM_REPORT_CALLS',
  'RUNNING_REPORTS_NOT_LINKED',
  'LEAD_QUALIFICATION_SHARED',
  'MAIL_TRIAGE_EXCLUDED',
  'BENCHMARK_EXCLUDED',
  'INTERVENTIONS_COUNTED',
  'PROPOSAL_NOT_REVENUE',
  'ACTUALS_NOT_TRACKED',
];

interface OpportunityRow extends Record<string, unknown> {
  id: string;
  title: string;
  stage: string;
  currency: string;
  lead_id: string | null;
  created_at: string;
  closed_at: string | null;
  lead_created_at: string | null;
}

/** Condizione SQL dei rapporti della trattativa (alias `r`). */
function reportsOf(organizationId: string, opportunityId: string, leadId: string | null) {
  const onLead = leadId === null ? sql`false` : sql`(r.task_key = ${LEAD_QUALIFICATION_TASK} and r.lead_id = ${leadId})`;
  return sql`r.organization_id = ${organizationId}
    and ((r.opportunity_id = ${opportunityId} and r.task_key in (${sql.join(OPPORTUNITY_TASKS.map((task) => sql`${task}`), sql`, `)})) or ${onLead})`;
}

/**
 * Consuntivo della trattativa dell'azienda, oppure null se non si legge (altra azienda o inesistente). Va chiamata dentro
 * una transazione `repeatable read, read only`.
 */
export async function readOpportunityOutcomeIn(
  tx: Executor,
  input: { organizationId: string; opportunityId: string; now: Date },
): Promise<OpportunityOutcomeResponse | null> {
  const { organizationId, opportunityId, now } = input;
  const [opportunity] = await tx.execute<OpportunityRow>(sql`
    select o.id, o.title, o.stage, o.currency::text as currency, o.lead_id,
      ${isoOf(sql.raw('o.created_at'))} as created_at, ${isoOf(sql.raw('o.closed_at'))} as closed_at,
      ${isoOf(sql.raw('l.created_at'))} as lead_created_at
    from opportunities o
    left join leads l on l.organization_id = o.organization_id and l.id = o.lead_id
    where o.organization_id = ${organizationId} and o.id = ${opportunityId}`);
  if (!opportunity) return null;
  const where = reportsOf(organizationId, opportunityId, opportunity.lead_id);

  // Primo rapporto completato di ogni compito.
  const firsts = await tx.execute<{ task_key: string; id: string; at: string }>(sql`
    select distinct on (r.task_key) r.task_key, r.id, ${isoOf(sql.raw('r.finished_at'))} as at
    from agent_reports r
    where ${where} and r.status = 'completed'
    order by r.task_key, r.finished_at asc, r.id asc`);
  const first = new Map<string, OutcomeReportMark>([...firsts].map((row) => [row.task_key, { reportId: row.id, at: row.at }]));

  const versions = await tx.execute<{ id: string; version: number; status: string; created_at: string; sent_at: string | null }>(sql`
    select p.id, p.version, p.status, ${isoOf(sql.raw('p.created_at'))} as created_at, ${isoOf(sql.raw('p.sent_at'))} as sent_at
    from proposals p
    where p.organization_id = ${organizationId} and p.opportunity_id = ${opportunityId}
    order by p.version asc`);
  const versionMarks = [...versions].map((row) => ({
    proposalId: row.id,
    version: Number(row.version),
    status: row.status as ProposalStatus,
    createdAt: row.created_at,
    sentAt: row.sent_at,
  }));
  const sent = versionMarks.filter((row) => row.sentAt !== null);
  const firstSentMark = [...sent].sort((a, b) => (a.sentAt as string).localeCompare(b.sentAt as string) || a.version - b.version)[0] ?? null;
  const firstSent = firstSentMark ? { proposalId: firstSentMark.proposalId, version: firstSentMark.version, at: firstSentMark.sentAt as string } : null;
  // Versione inviata più recente: il numero più alto tra quelle con un invio.
  const latestSent = sent.reduce<(typeof sent)[number] | null>((best, row) => (best === null || row.version > best.version ? row : best), null);

  // Costi degli agenti per compito, dalle chiamate registrate nei rapporti.
  const costs = await tx.execute<{
    task_key: string;
    reports: number;
    calls: number;
    charged: string;
    reserved: string;
    interrupted_calls: number;
    interrupted: string;
  }>(sql`
    select r.task_key, count(distinct r.id)::int as reports, count(c.id)::int as calls,
      coalesce(sum(c.cost_eur), 0)::numeric(18, 4)::text as charged,
      coalesce(sum(c.reserved_eur) filter (where c.status = 'started'), 0)::numeric(18, 4)::text as reserved,
      count(c.id) filter (where c.status = 'failed' and c.error_code = ${MODEL_CALL_INTERRUPTED_CODE})::int as interrupted_calls,
      coalesce(sum(c.cost_eur) filter (where c.status = 'failed' and c.error_code = ${MODEL_CALL_INTERRUPTED_CODE}), 0)::numeric(18, 4)::text
        as interrupted
    from agent_reports r
    left join lateral unnest(r.model_call_ids) as u(call_id) on true
    left join model_calls c on c.organization_id = r.organization_id and c.id = u.call_id and c.agent_key <> 'benchmark'
    where ${where}
    group by r.task_key`);
  const costByTask = new Map([...costs].map((row) => [row.task_key, row]));
  const totals = agentCostTotals(
    OUTCOME_TASK_KEYS.flatMap((taskKey) => {
      const row = costByTask.get(taskKey);
      return row
        ? [
            {
              taskKey,
              reports: Number(row.reports),
              calls: Number(row.calls),
              chargedEur: row.charged,
              reservedEur: row.reserved,
              interruptedCalls: Number(row.interrupted_calls),
              interruptedEur: row.interrupted,
            },
          ]
        : [];
    }),
  );

  // Interventi del proprietario.
  const [manual] = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from agent_reports r where ${where} and r.origin = 'manual'`);
  const [decisions] = await tx.execute<{ approved: number; rejected: number; revoked: number }>(sql`
    select count(*) filter (where a.decided_at is not null and a.status <> 'REJECTED')::int as approved,
      count(*) filter (where a.status = 'REJECTED')::int as rejected,
      count(*) filter (where a.revoked_at is not null)::int as revoked
    from outbound_emails e
    join proposals p on p.organization_id = e.organization_id and p.id = e.proposal_id
    join approvals a on a.organization_id = e.organization_id and a.id = e.approval_id
    where e.organization_id = ${organizationId} and p.opportunity_id = ${opportunityId}`);
  const interventions = {
    versionsCreated: versionMarks.length,
    approvalsApproved: Number(decisions?.approved ?? 0),
    approvalsRejected: Number(decisions?.rejected ?? 0),
    approvalsRevoked: Number(decisions?.revoked ?? 0),
    manualReports: Number(manual?.n ?? 0),
    total: 0,
  };
  interventions.total =
    interventions.versionsCreated + interventions.approvalsApproved + interventions.approvalsRejected + interventions.approvalsRevoked + interventions.manualReports;

  // Margine previsto: quello dell'API per la versione inviata più recente, come arriva.
  let expectedMargin: OutcomeExpectedMargin;
  if (latestSent === null) expectedMargin = { version: null, reasons: ['NOT_SENT'], value: null };
  else {
    const margin = await readOpportunityMarginIn(tx, { organizationId, opportunityId, now });
    const row = margin?.response.versions.find((version) => version.proposalId === latestSent.proposalId);
    const version = { proposalId: latestSent.proposalId, version: latestSent.version };
    const reasons = [...new Set([...(margin?.response.reasons ?? []), ...(row?.reason ? [row.reason] : [])])];
    expectedMargin =
      row && reasons.length === 0 && row.marginMin !== null && row.marginMax !== null && row.marginMinPercent !== null && row.marginMaxPercent !== null
        ? {
            version,
            reasons: [],
            value: {
              total: row.total,
              currency: row.currency,
              basis: row.basis,
              marginMin: row.marginMin,
              marginMax: row.marginMax,
              marginMinPercent: row.marginMinPercent,
              marginMaxPercent: row.marginMaxPercent,
              belowThreshold: row.belowThreshold,
            },
          }
        : { version, reasons, value: null };
  }

  const closed = isClosed(opportunity.stage) ? { stage: opportunity.stage, at: opportunity.closed_at } : null;
  const firstQualification = first.get(LEAD_QUALIFICATION_TASK) ?? null;
  const durations = outcomeDurations({
    leadArrivedAt: opportunity.lead_id === null ? null : opportunity.lead_created_at,
    opportunityCreatedAt: opportunity.created_at,
    firstQualificationAt: firstQualification?.at ?? null,
    firstSentAt: firstSent?.at ?? null,
    closed: closed !== null,
    closedAt: closed?.at ?? null,
  });
  const basisCodes: OutcomeBasisCode[] = [...OUTCOME_BASIS_CODES_USED, ...(closed !== null && closed.at === null ? (['CLOSED_AT_BEFORE_TRACKING'] as const) : [])];
  return {
    opportunityId: opportunity.id,
    title: opportunity.title,
    stage: opportunity.stage as OpportunityStage,
    currency: opportunity.currency,
    computedAt: now.toISOString(),
    path: {
      leadArrivedAt: opportunity.lead_id === null ? null : opportunity.lead_created_at,
      opportunityCreatedAt: opportunity.created_at,
      firstQualification,
      firstDraft: first.get(OFFER_DRAFT_TASK) ?? null,
      firstEstimate: first.get(OFFER_ESTIMATE_TASK) ?? null,
      firstReview: first.get(OFFER_REVIEW_TASK) ?? null,
      firstAssessment: first.get(OFFER_ASSESSMENT_TASK) ?? null,
      versions: versionMarks,
      firstSent,
      closed,
    },
    durations,
    agentCosts: { tasks: totals.rows.map((row) => ({ ...row, taskKey: row.taskKey as OutcomeTaskKey })), total: totals.total },
    interventions,
    expectedMargin,
    actualMargin: { value: null, reason: 'ACTUALS_NOT_TRACKED' },
    basis: outcomeBasis(basisCodes),
  };
}

/**
 * Indicatori dell'anno sulle trattative chiuse nell'anno per data di chiusura (Europe/Rome), oppure con l'anno in corso
 * a Roma. Le chiuse senza data si contano a parte e non entrano negli indicatori. Ogni trattativa contata passa da
 * `readOpportunityOutcomeIn` (gli stessi numeri del consuntivo): una lettura per trattativa. Va chiamata dentro una
 * transazione `repeatable read, read only`.
 */
export async function readOpportunityOutcomeSummaryIn(
  tx: Executor,
  input: { organizationId: string; year?: number | undefined; limit: number; offset: number; now: Date },
): Promise<OpportunityOutcomeSummaryResponse> {
  const { organizationId, now } = input;
  const currentYear = Number(romeDate(now).slice(0, 4));
  const year = input.year ?? currentYear;
  const closedRows = await tx.execute<{ id: string }>(sql`
    select o.id from opportunities o
    where o.organization_id = ${organizationId} and o.stage in ('won', 'lost') and o.closed_at is not null
      and o.closed_at >= make_timestamptz(${year}, 1, 1, 0, 0, 0, 'Europe/Rome')
      and o.closed_at < make_timestamptz(${year + 1}, 1, 1, 0, 0, 0, 'Europe/Rome')
    order by o.closed_at desc, o.id desc`);
  const [withoutDate] = await tx.execute<{ won: number; lost: number }>(sql`
    select count(*) filter (where o.stage = 'won')::int as won, count(*) filter (where o.stage = 'lost')::int as lost
    from opportunities o
    where o.organization_id = ${organizationId} and o.stage in ('won', 'lost') and o.closed_at is null`);

  const outcomes: OpportunityOutcomeResponse[] = [];
  for (const row of closedRows) {
    const outcome = await readOpportunityOutcomeIn(tx, { organizationId, opportunityId: row.id, now });
    if (outcome) outcomes.push(outcome);
  }
  const inputs: ClosedOutcomeInput[] = outcomes.map((outcome) => {
    const qualification = outcome.path.firstQualification;
    const lead = outcome.path.leadArrivedAt;
    return {
      stage: outcome.stage as ClosedStage,
      chargedEur: outcome.agentCosts.total.chargedEur,
      reservedEur: outcome.agentCosts.total.reservedEur,
      qualificationMs: lead !== null && qualification !== null ? elapsedMs(lead, qualification.at) : null,
      interventions: outcome.interventions.total,
      marginMinPercent: outcome.expectedMargin.value?.marginMinPercent.value ?? null,
      marginMaxPercent: outcome.expectedMargin.value?.marginMaxPercent.value ?? null,
    };
  });
  const indicators = outcomeIndicators(inputs);
  const items: OutcomeSummaryItem[] = outcomes.slice(input.offset, input.offset + input.limit).map((outcome) => ({
    opportunityId: outcome.opportunityId,
    title: outcome.title,
    stage: outcome.stage as ClosedStage,
    closedAt: outcome.path.closed?.at as string,
    chargedEur: outcome.agentCosts.total.chargedEur,
    reservedEur: outcome.agentCosts.total.reservedEur,
    interventions: outcome.interventions.total,
    expectedMargin: outcome.expectedMargin,
  }));
  const wonWithout = Number(withoutDate?.won ?? 0);
  const lostWithout = Number(withoutDate?.lost ?? 0);
  return {
    year,
    currentYear,
    computedAt: now.toISOString(),
    minSample: OUTCOME_MIN_SAMPLE,
    closed: outcomes.length,
    won: indicators.won,
    lost: indicators.lost,
    closedWithoutDate: { total: wonWithout + lostWithout, won: wonWithout, lost: lostWithout },
    indicators: {
      conversion: indicators.conversion,
      costPerWon: indicators.costPerWon,
      qualificationTime: indicators.qualificationTime,
      interventions: indicators.interventions,
      wonMarginMin: indicators.wonMarginMin,
      wonMarginMax: indicators.wonMarginMax,
    },
    items,
    total: outcomes.length,
    limit: input.limit,
    offset: input.offset,
    basis: outcomeBasis([...OUTCOME_BASIS_CODES_USED, 'CLOSED_AT_BEFORE_TRACKING']),
  };
}

/** Transazione delle letture del consuntivo. */
export const OUTCOME_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;
