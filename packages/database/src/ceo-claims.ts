import {
  type AgentReportVerdictValue,
  CEO_AUDIT_APPROVAL_KINDS,
  CEO_AUDIT_BOUNDARY_SECONDS,
  CEO_AUDIT_COUNT_KEYS,
  CEO_TASK_PREFIX,
  ceoAuditWindow,
  type CeoAuditCount,
  type CeoAuditCounts,
  type CeoClaimCounts,
  ceoClaimNumbers,
  type CeoClaimReview,
  type CeoClaimReviewListItem,
  type CeoClaimReviewResponse,
  ceoClaimState,
  reviewCeoClaims,
} from '@iconweave/contracts';
import { CanonicalJsonError, GATE_CEO_CLAIMS_DAYS, payloadHash } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';

// Riscontro dell'audit sulle affermazioni del CEO (puntata 79): letture di UNA azienda per la regola pura
// `reviewCeoClaims` dei contratti. Sola lettura, nessuna scrittura né migrazione: il riscontro non si salva. Scheda, elenco
// ed evidenza dei gate passano da `reviewRows`, quindi danno gli stessi esiti. L'impronta si ricalcola con `payloadHash`,
// la stessa funzione della presa in carico (`claimAgentReport`).

export type CeoClaimExecutor = Pick<Database, 'execute'>;

/** Opzioni della transazione: una fotografia sola e nessuna scrittura possibile. */
export const CEO_CLAIM_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Rapporti letti per volta (dati e risposta sono grandi; tra un lotto e l’altro l’API serve altre richieste): nessun tetto al totale. */
export const CEO_CLAIM_BATCH_SIZE = 250;

/** Riga leggera: tutto tranne dati e risposta. */
interface ReportHead {
  id: string;
  task_key: string;
  finished_at: Date | string;
  verdict: AgentReportVerdictValue | null;
}

interface ReportBody {
  id: string;
  input: unknown;
  input_hash: string | null;
  output: unknown;
}

interface ReviewedReport {
  head: ReportHead;
  body: ReportBody;
  review: CeoClaimReview;
}

const iso = (value: Date | string): string => new Date(value).toISOString();

/** Impronta dei dati salvati; null se non hanno una forma canonica (non può combaciare con nessuna impronta). */
function hashOf(input: unknown): string | null {
  try {
    return payloadHash(input);
  } catch (error) {
    if (error instanceof CanonicalJsonError) return null;
    throw error;
  }
}

/**
 * Consensi distinti per tipo di evento, nell'intervallo di ogni rapporto della sera: UNA lettura per lotto, sull'indice
 * `audit_events_kind_idx`. «Certi» lontani dai due confini, «possibili» compresi quelli entro il margine.
 */
async function readAuditCounts(tx: CeoClaimExecutor, organizationId: string, bodies: ReadonlyMap<string, ReportBody>, heads: readonly ReportHead[]) {
  const windows = heads.flatMap((head) => {
    const window = ceoAuditWindow(head.task_key, bodies.get(head.id)?.input);
    return window ? [{ id: head.id, ...window }] : [];
  });
  const counts = new Map<string, Record<string, CeoAuditCount>>(windows.map(({ id }) => [id, {}]));
  if (windows.length === 0) return () => null;
  const margin = sql`make_interval(secs => ${CEO_AUDIT_BOUNDARY_SECONDS})`;
  const values = sql.join(
    windows.map((window) => sql`(${window.id}::uuid, ${window.start}::timestamptz, ${window.until}::timestamptz)`),
    sql`, `,
  );
  const rows = await tx.execute<{ id: string; kind: string; in_window: number; certain: number; possible: number }>(sql`
    select w.id, e.kind,
           count(distinct e.approval_id) filter (where e.created_at between w.day_start and w.until)::int as in_window,
           count(distinct e.approval_id) filter (where e.created_at > w.day_start + ${margin} and e.created_at < w.until - ${margin})::int as certain,
           count(distinct e.approval_id)::int as possible
    from (values ${values}) as w(id, day_start, until)
    join audit_events e on e.organization_id = ${organizationId} and e.kind in ${Object.values(CEO_AUDIT_APPROVAL_KINDS)}
      and e.created_at between w.day_start - ${margin} and w.until + ${margin}
    group by w.id, e.kind`);
  for (const row of rows) {
    const own = counts.get(row.id);
    if (own) own[row.kind] = { inWindow: row.in_window, certain: row.certain, possible: row.possible };
  }
  return (id: string): CeoAuditCounts | null => {
    const own = counts.get(id);
    if (!own) return null;
    const zero: CeoAuditCount = { inWindow: 0, certain: 0, possible: 0 };
    return Object.fromEntries(CEO_AUDIT_COUNT_KEYS.map((key) => [key, own[CEO_AUDIT_APPROVAL_KINDS[key]] ?? zero])) as unknown as CeoAuditCounts;
  };
}

/** Il riscontro di un lotto di rapporti: due letture, qualunque sia il numero di righe. */
async function reviewRows(tx: CeoClaimExecutor, organizationId: string, heads: readonly ReportHead[]): Promise<ReviewedReport[]> {
  if (heads.length === 0) return [];
  const rows = await tx.execute<ReportBody & Record<string, unknown>>(sql`
    select id, input, input_hash, output from agent_reports
    where organization_id = ${organizationId} and id in ${heads.map((head) => head.id)}`);
  const bodies = new Map<string, ReportBody>(rows.map((row) => [row.id, row]));
  const auditOf = await readAuditCounts(tx, organizationId, bodies, heads);
  return heads.map((head) => {
    const body = bodies.get(head.id);
    if (!body) throw new Error('Rapporto sparito durante il riscontro');
    const review = reviewCeoClaims({
      taskKey: head.task_key,
      facts: body.input,
      inputHash: body.input_hash,
      recomputedHash: hashOf(body.input),
      output: body.output,
      audit: auditOf(head.id),
    });
    return { head, body, review };
  });
}

/** Ultimo giudizio di un rapporto (`r`), in una sottolettura sull'indice delle versioni. */
const latestVerdict = sql`(select v.verdict from agent_report_verdicts v
  where v.organization_id = r.organization_id and v.report_id = r.id order by v.version desc limit 1)`;

export interface CeoClaimReviews {
  since: string;
  counts: CeoClaimCounts;
  /** Aperte in cima, poi dal completamento più recente. */
  items: CeoClaimReviewListItem[];
}

/**
 * Il riscontro di tutti i rapporti del CEO completati negli ultimi `GATE_CEO_CLAIMS_DAYS` giorni, a lotti e senza tetto.
 * Dentro una transazione già aperta dal chiamante. Nell'esito solo codici e conteggi, mai testi.
 */
export async function readCeoClaimReviewsIn(tx: CeoClaimExecutor, input: { organizationId: string; now: Date }): Promise<CeoClaimReviews> {
  const { organizationId } = input;
  const since = new Date(input.now.getTime() - GATE_CEO_CLAIMS_DAYS * 86_400_000).toISOString();
  const heads = await tx.execute<ReportHead & Record<string, unknown>>(sql`
    select r.id, r.task_key, r.finished_at, ${latestVerdict} as verdict
    from agent_reports r
    where r.organization_id = ${organizationId} and r.status = 'completed' and starts_with(r.task_key, ${CEO_TASK_PREFIX})
      and r.finished_at >= ${since}::timestamptz
    order by r.finished_at desc, r.id`);
  const items: CeoClaimReviewListItem[] = [];
  for (let from = 0; from < heads.length; from += CEO_CLAIM_BATCH_SIZE) {
    for (const { head, review } of await reviewRows(tx, organizationId, heads.slice(from, from + CEO_CLAIM_BATCH_SIZE))) {
      items.push({
        reportId: head.id,
        taskKey: head.task_key,
        finishedAt: iso(head.finished_at),
        outcome: review.outcome,
        state: ceoClaimState(review.outcome, head.verdict),
        unverifiableReason: review.unverifiableReason,
        discrepancies: review.discrepancies.map(({ code, count }) => ({ code, count })),
        latestVerdict: head.verdict,
      });
    }
  }
  const open = items.filter((item) => item.state === 'open');
  return {
    since,
    counts: {
      reports: items.length,
      noDiscrepancy: items.filter((item) => item.state === 'none').length,
      open: open.length,
      closed: items.filter((item) => item.state === 'closed').length,
      openNotVerifiable: open.filter((item) => item.outcome === 'not_verifiable').length,
    },
    items: [...open, ...items.filter((item) => item.state !== 'open')],
  };
}

export type CeoClaimReviewRead =
  | { kind: 'ok'; review: CeoClaimReviewResponse }
  | { kind: 'not_found' }
  | { kind: 'not_ceo' }
  | { kind: 'not_completed'; status: string };

/** Il riscontro di un rapporto, di qualunque data, con i numeri citati e i loro punti nei dati. */
export async function readCeoClaimReviewIn(tx: CeoClaimExecutor, input: { organizationId: string; reportId: string }): Promise<CeoClaimReviewRead> {
  const { organizationId, reportId } = input;
  const [head] = await tx.execute<ReportHead & { status: string } & Record<string, unknown>>(sql`
    select r.id, r.task_key, r.status, r.finished_at, ${latestVerdict} as verdict
    from agent_reports r where r.organization_id = ${organizationId} and r.id = ${reportId}::uuid`);
  if (!head) return { kind: 'not_found' };
  if (!head.task_key.startsWith(CEO_TASK_PREFIX)) return { kind: 'not_ceo' };
  if (head.status !== 'completed') return { kind: 'not_completed', status: head.status };
  const [reviewed] = await reviewRows(tx, organizationId, [head]);
  if (!reviewed) return { kind: 'not_found' };
  const { review, body } = reviewed;
  return {
    kind: 'ok',
    review: {
      ...review,
      reportId: head.id,
      taskKey: head.task_key,
      finishedAt: iso(head.finished_at),
      state: ceoClaimState(review.outcome, head.verdict),
      latestVerdict: head.verdict,
      numbers: ceoClaimNumbers({ taskKey: head.task_key, facts: body.input, output: body.output }),
      auditBoundarySeconds: CEO_AUDIT_BOUNDARY_SECONDS,
    },
  };
}
