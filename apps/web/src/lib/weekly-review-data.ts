// Letture della rassegna settimanale della ricerca per le pagine delle iniziative: l'ultima rassegna (completata, e
// quella in corso se c'è) e, per una scheda, l'ultima rassegna completata che cita l'iniziativa. Solo letture dell'API
// con il cookie del proprietario: nessuna regola di dominio qui, la ricerca del rimando usa i dati inviati salvati.
import { type AgentReportListItem, type AgentReportResponse, isWeeklyReviewOutput, type ListResponse } from '@iconweave/contracts';
import { apiGet } from './api-data';
import { type WeeklyReviewMention, weeklyReviewMention, WEEKLY_REVIEW_TASK } from './weekly-review-labels';

/** Quante rassegne completate si guardano, dalla più recente, per trovare quella che cita un'iniziativa. */
export const WEEKLY_REVIEW_MENTION_LOOKBACK = 5;

const TASK = encodeURIComponent(WEEKLY_REVIEW_TASK);

/** Esito di una lettura: i dati, oppure non leggibili adesso (la pagina lo dice, senza fermarsi). */
export type WeeklyReviewRead<T> = { ok: true; data: T } | { ok: false };

export interface LatestWeeklyReview {
  /** Ultima rassegna completata, con la risposta e i dati inviati; null se non ce n'è. */
  completed: AgentReportResponse | null;
  /** Rassegna in coda o in preparazione, se c'è. */
  pending: AgentReportListItem | null;
}

/** Ultima rassegna completata e quella in corso: tre letture brevi. */
export async function readLatestWeeklyReview(): Promise<WeeklyReviewRead<LatestWeeklyReview>> {
  const [completed, queued, running] = await Promise.all([
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${TASK}&status=completed&limit=1`),
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${TASK}&status=queued&limit=1`),
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${TASK}&status=running&limit=1`),
  ]);
  if (completed.kind !== 'ok') return { ok: false };
  const pending = (running.kind === 'ok' ? running.data.items[0] : undefined) ?? (queued.kind === 'ok' ? queued.data.items[0] : undefined) ?? null;
  const first = completed.data.items[0];
  if (!first) return { ok: true, data: { completed: null, pending } };
  const detail = await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(first.id)}`);
  if (detail.kind !== 'ok') return { ok: false };
  return { ok: true, data: { completed: detail.data, pending } };
}

export interface WeeklyReviewCitation {
  report: AgentReportResponse;
  mention: WeeklyReviewMention;
}

/**
 * Ultima rassegna completata (tra le ultime `WEEKLY_REVIEW_MENTION_LOOKBACK`) che cita l'iniziativa nei suoi dati inviati
 * e nella risposta; null se nessuna la cita.
 */
export async function readWeeklyReviewCitation(initiativeId: string): Promise<WeeklyReviewRead<WeeklyReviewCitation | null>> {
  const list = await apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${TASK}&status=completed&limit=${WEEKLY_REVIEW_MENTION_LOOKBACK}`);
  if (list.kind !== 'ok') return { ok: false };
  for (const item of list.data.items) {
    const detail = await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(item.id)}`);
    if (detail.kind !== 'ok') return { ok: false };
    const output = detail.data.output;
    if (!output || !isWeeklyReviewOutput(output)) continue;
    const mention = weeklyReviewMention(output, detail.data.input, initiativeId);
    if (mention) return { ok: true, data: { report: detail.data, mention } };
  }
  return { ok: true, data: null };
}
