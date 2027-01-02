import { type WorkerStatusResponse, workerStatusResponseSchema } from '@iconweave/contracts';
import { registerWorkerInstance, sql, stopWorkerInstance, touchWorkerInstance } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, startHarness } from '../testing/crm-harness.js';

// Stato del worker via HTTP (puntata 113), su PostgreSQL reale: sessione richiesta, i quattro stati con l'orologio
// dell'API, conteggi solo dell'azienda della sessione, forma chiusa senza identificativo dell'istanza né impronta dell'host.

let h: Harness;
let api: Api;
const now = Date.parse(NOW);
const at = (ms: number) => new Date(now + ms);

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});
afterAll(async () => {
  await h?.close();
});

const read = async (session?: string) => {
  const reply = await api<WorkerStatusResponse>('/worker/status', session ? { session } : {});
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return workerStatusResponseSchema.parse(reply.body);
};

describe('GET /worker/status', () => {
  it('senza sessione ⇒ 401', async () => {
    expect((await api('/worker/status', { session: null })).status).toBe(401);
  });

  it('mai avviato, in funzione, silenzioso, fermo', async () => {
    expect(await read()).toMatchObject({ state: 'never', since: null, lostAfterSeconds: 60, checkedAt: NOW, startsLast24h: 0 });

    const { id } = await registerWorkerInstance(h.db, { now: at(-10 * 60_000), codeVersion: '0087_worker_fermo', hostHash: 'fedcbafedcba' });
    await touchWorkerInstance(h.db, { id, now: at(-5_000) });
    const running = await read();
    expect(running).toMatchObject({ state: 'running', since: at(-10 * 60_000).toISOString(), codeVersion: '0087_worker_fermo', startsLast24h: 1 });
    const text = JSON.stringify(running);
    expect(text).not.toContain(id);
    expect(text).not.toContain('fedcbafedcba');

    await h.setNow(at(70_000).toISOString());
    expect(await read()).toMatchObject({ state: 'silent', since: at(-5_000).toISOString() });
    await h.resetNow();

    await stopWorkerInstance(h.db, { id, now: at(-1_000) });
    expect(await read()).toMatchObject({ state: 'stopped', since: at(-1_000).toISOString() });
  });

  it('lavori in attesa solo dell\'azienda della sessione', async () => {
    await h.db.execute(sql`insert into import_runs (organization_id, source, trigger, requested_by) values (${h.organizationA}, 'fatture_in_cloud', 'manual', ${h.userA})`);
    await h.db.execute(sql`insert into mail_runs (organization_id, purpose, trigger, requested_by) values (${h.organizationA}, 'f24', 'manual', ${h.userA})`);
    await h.db.execute(sql`insert into calendar_sync_runs (organization_id, trigger, requested_by) values (${h.organizationB}, 'manual', ${h.userB})`);
    const a = await read();
    expect(a.waiting).toMatchObject({ imports: { queued: 1, running: 0 }, mail: { queued: 1, running: 0 }, calendar: { queued: 0, running: 0 } });
    const b = await read(h.sessionB);
    expect(b.waiting).toMatchObject({ imports: { queued: 0, running: 0 }, mail: { queued: 0, running: 0 }, calendar: { queued: 1, running: 0 } });
    expect(b.state).toBe('stopped');
  });
});
