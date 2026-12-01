import type {
  AgentReportListItem,
  AgentReportPreflightResponse,
  AgentReportResponse,
  AgentReportResumeResponse,
  ErrorResponse,
  InterruptedWorkListResponse,
  InterruptedWorkSummaryResponse,
  ListResponse,
} from '@iconweave/contracts';
import { AGENT_REPORT_QUEUE } from '@iconweave/contracts';
import { and, eq, registerWorkerInstance, schema, sql, stopWorkerInstance } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Lavoro interrotto e «Chiedi di nuovo» via HTTP (puntata 65, prove T05 e T12), su PostgreSQL reale: un rapporto preso
// in carico da un'istanza del worker che si ferma in ordine (`WORKER_STOPPED`), la vista con chi lo riprende e
// l'effetto possibile, il riepilogo, i filtri, l'isolamento tra aziende, la ripresa (202 con il lavoro accodato), due
// riprese in corsa (una sola riesce, l'altra 409 `AGENT_REPORT_ALREADY_RESUMED`), un rapporto non interrotto (409),
// i tempi nella verifica preventiva.

let h: Harness;
let api: Api;

const at = (seconds: number) => new Date(Date.parse(NOW) + seconds * 1000);

async function interruptedReport(organizationId: string, userId: string): Promise<string> {
  const [cto] = await h.db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, organizationId), eq(schema.agents.key, 'cto')));
  const instance = await registerWorkerInstance(h.db, { now: at(-600), codeVersion: '0063_ripresa', hostHash: '0123456789ab' });
  const [row] = await h.db
    .insert(schema.agentReports)
    .values({ organizationId, agentId: cto?.id as string, taskKey: 'cto.system_report', requestedBy: userId, requestedAt: at(-600).toISOString() })
    .returning({ id: schema.agentReports.id });
  const id = row?.id as string;
  await h.db.execute(sql`update agent_reports set status = 'running', started_at = ${at(-590).toISOString()}::timestamptz,
    lease_until = ${at(-230).toISOString()}::timestamptz, input = '{"schemaVersion":1}'::jsonb, input_hash = ${'a'.repeat(64)},
    worker_instance_id = ${instance.id} where id = ${id}`);
  const closed = await stopWorkerInstance(h.db, { id: instance.id, now: at(-300) });
  expect(closed.agentReports).toBe(1);
  return id;
}

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

describe('lavoro interrotto (T05, T12)', () => {
  let old: string;

  it('senza sessione ⇒ 401; parametri non ammessi ⇒ 400', async () => {
    expect((await api('/interrupted-work', { session: null })).status).toBe(401);
    expect((await api('/interrupted-work/summary', { session: null })).status).toBe(401);
    expect((await api(`/agent-reports/${missingId()}/resume`, { method: 'POST', body: {}, session: null })).status).toBe(401);
    expect((await api('/interrupted-work?kind=altro')).status).toBe(400);
    expect((await api('/interrupted-work?state=chiuso')).status).toBe(400);
    expect((await api('/interrupted-work?limit=1001')).status).toBe(400);
  });

  it('il rapporto chiuso WORKER_STOPPED compare con chi lo riprende, l\'effetto possibile e «riprendibile»', async () => {
    old = await interruptedReport(h.organizationA, h.userA);
    const list = await api<InterruptedWorkListResponse>('/interrupted-work');
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ total: 1, windowDays: 30 });
    expect(list.body.items[0]).toMatchObject({
      kind: 'agent_report',
      id: old,
      subject: { key: 'cto.system_report', subjectKind: null, subjectId: null },
      code: 'WORKER_STOPPED',
      pickedUpBy: 'owner',
      possibleEffect: 'model_cost',
      state: 'open',
      resumedBy: null,
      resumable: true,
      ledgerId: null,
      stale: false,
    });
    const summary = await api<InterruptedWorkSummaryResponse>('/interrupted-work/summary');
    expect(summary.body).toMatchObject({ total: 1, open: 1, resumed: 0, staleOpen: 0, byKind: { agent_report: { open: 1, resumed: 0 } } });
    expect((await api<InterruptedWorkListResponse>('/interrupted-work?kind=backup')).body.total).toBe(0);
    expect((await api<InterruptedWorkListResponse>('/interrupted-work?state=resumed')).body.total).toBe(0);
    // l'altra azienda non vede nulla
    expect((await api<InterruptedWorkListResponse>('/interrupted-work', { session: h.sessionB })).body.total).toBe(0);
    // la scheda del rapporto: interrotto, nessuna ripresa
    const detail = await api<AgentReportResponse>(`/agent-reports/${old}`);
    expect(detail.body).toMatchObject({ status: 'failed', outcomeCode: 'WORKER_STOPPED', resumesReportId: null, resumedByReportId: null });
  });

  it('verifica preventiva: tempi della chiamata e lease (senza modello assegnato, quelli in rete)', async () => {
    const reply = await api<AgentReportPreflightResponse>('/agent-reports/preflight?taskKey=cto.system_report');
    expect(reply.body).toMatchObject({ timeoutSeconds: 120, leaseSeconds: 360 });
  });

  it('ripresa: altra azienda o identificativo non valido ⇒ 404; due richieste in corsa ⇒ una 202, l\'altra 409 ALREADY_RESUMED', async () => {
    expect((await api(`/agent-reports/${old}/resume`, { method: 'POST', body: {}, session: h.sessionB })).status).toBe(404);
    expect((await api('/agent-reports/non-un-id/resume', { method: 'POST', body: {} })).status).toBe(404);
    expect((await api(`/agent-reports/${missingId()}/resume`, { method: 'POST', body: {} })).status).toBe(404);
    expect((await api(`/agent-reports/${old}/resume`, { method: 'POST', body: { altro: 1 } })).status).toBe(400);

    const replies = await Promise.all([
      api<AgentReportResumeResponse | ErrorResponse>(`/agent-reports/${old}/resume`, { method: 'POST', body: {} }),
      api<AgentReportResumeResponse | ErrorResponse>(`/agent-reports/${old}/resume`, { method: 'POST' }),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([202, 409]);
    const ok = replies.find((r) => r.status === 202)?.body as AgentReportResumeResponse;
    const refused = replies.find((r) => r.status === 409)?.body as ErrorResponse & { reportId?: string };
    expect(ok.resumesReportId).toBe(old);
    expect(refused).toMatchObject({ code: 'AGENT_REPORT_ALREADY_RESUMED', reportId: ok.reportId });

    // un solo lavoro accodato, per il rapporto nuovo
    const jobs = await h.db.execute<{ data: { reportId: string } }>(sql`select data from pgboss.job where name = ${AGENT_REPORT_QUEUE}`);
    expect(jobs.map((job) => job.data.reportId)).toEqual([ok.reportId]);

    // nuovo: a mano, stesso compito, collegato; vecchio: invariato, ripreso
    const fresh = await api<AgentReportResponse>(`/agent-reports/${ok.reportId}`);
    expect(fresh.body).toMatchObject({ status: 'queued', origin: 'manual', taskKey: 'cto.system_report', resumesReportId: old });
    const before = await api<AgentReportResponse>(`/agent-reports/${old}`);
    expect(before.body).toMatchObject({ status: 'failed', outcomeCode: 'WORKER_STOPPED', resumedByReportId: ok.reportId });
    const list = await api<ListResponse<AgentReportListItem>>('/agent-reports?taskKey=cto.system_report');
    expect(list.body.items.find((item) => item.id === old)?.resumedByReportId).toBe(ok.reportId);

    // la vista lo dice ripreso
    const view = await api<InterruptedWorkListResponse>('/interrupted-work');
    expect(view.body.items[0]).toMatchObject({ id: old, state: 'resumed', resumable: false, resumedBy: { kind: 'agent_report', id: ok.reportId } });
    expect((await api<InterruptedWorkSummaryResponse>('/interrupted-work/summary')).body).toMatchObject({ open: 0, resumed: 1 });

    // un rapporto non interrotto (quello nuovo, in coda) ⇒ 409 NOT_INTERRUPTED
    const notInterrupted = await api<ErrorResponse>(`/agent-reports/${ok.reportId}/resume`, { method: 'POST', body: {} });
    expect(notInterrupted.status).toBe(409);
    expect(notInterrupted.body.code).toBe('AGENT_REPORT_NOT_INTERRUPTED');
    // di nuovo sul vecchio ⇒ già ripreso
    const again = await api<ErrorResponse>(`/agent-reports/${old}/resume`, { method: 'POST', body: {} });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('AGENT_REPORT_ALREADY_RESUMED');
  });
});
