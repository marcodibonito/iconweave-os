// Lettura della nota della valutazione del CEO per «Prepara l'invio» e per la richiesta di consenso di un'email d'offerta:
// l'ultima valutazione completata della trattativa, il margine di adesso e l'ultimo parere completato del CFO, tutti
// dall'API. La nota non blocca mai nulla: senza lettura (API giù o errore) nessuna nota, perché non si dice «nessuna
// valutazione» se non lo si sa. Le parole sono in offer-assessment-labels.ts (puro).
import type { AgentReportListItem, AgentReportResponse, ListResponse, OpportunityMarginResponse } from '@iconweave/contracts';
import { apiGet } from './api-data';
import { ASSESSMENT_TASK, assessmentBasis, assessmentSendNote, assessmentStaleness, type LatestReviewNow } from './offer-assessment-labels';
import { REVIEW_TASK } from './offer-review-labels';

export interface AssessmentNote {
  text: string;
  tone: 'info' | 'error';
  reportId: string | null;
  /** La valutazione riguarda questa versione e i dati di adesso. */
  current: boolean;
}

async function latestCompleted(taskKey: string, opportunityId: string): Promise<AgentReportResponse | null | undefined> {
  const list = await apiGet<ListResponse<AgentReportListItem>>(
    `/agent-reports?taskKey=${taskKey}&opportunityId=${encodeURIComponent(opportunityId)}&status=completed&limit=1`,
  );
  if (list.kind !== 'ok') return undefined;
  const item = list.data.items[0];
  if (!item) return null;
  const read = await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(item.id)}`);
  return read.kind === 'ok' ? read.data : undefined;
}

/** Nota della valutazione del CEO sulla versione `version` della trattativa; null se non si riesce a leggere. */
export async function readAssessmentNote(opportunityId: string, version: number): Promise<AssessmentNote | null> {
  const [latest, review, margin] = await Promise.all([
    latestCompleted(ASSESSMENT_TASK, opportunityId),
    latestCompleted(REVIEW_TASK, opportunityId),
    apiGet<OpportunityMarginResponse>(`/opportunities/${encodeURIComponent(opportunityId)}/margin`),
  ]);
  if (latest === undefined) return null;
  const reviewNow: LatestReviewNow | null | undefined =
    review === undefined
      ? undefined
      : review === null
        ? null
        : { finishedAt: review.finishedAt ?? review.requestedAt, passed: (review.checks as { passed?: unknown } | null)?.passed === true };
  const stale = latest === null ? [] : assessmentStaleness(latest.input, margin.kind === 'ok' ? margin.data : null, reviewNow);
  const note = assessmentSendNote(latest, version, stale);
  const current = latest !== null && assessmentBasis(latest.input).offerVersion === version && stale.length === 0 && margin.kind === 'ok';
  return { ...note, current };
}
