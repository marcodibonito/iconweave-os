import {
  type ErrorResponse,
  RETENTION_API_ERROR_CODES,
  RETENTION_RUN_ERROR_VALUES,
  RETENTION_RUN_ORIGIN_VALUES,
  RETENTION_RUN_QUEUE,
  RETENTION_RUN_STATUS_VALUES,
  RETENTION_TABLE_VALUES,
  PROPOSED_RETENTION_DAYS_VALUE,
  WORKER_INSTANCE_RETENTION_DAYS_VALUE,
  RETENTION_BATCH_SIZE_VALUE,
  RETENTION_MAX_ROWS_PER_RUN_VALUE,
  RETENTION_DAILY_TIME_VALUE,
  type RetentionPreviewResponse,
  type RetentionRunListResponse,
  type RetentionRunResponse,
  type RetentionSettingsResponse,
  type RetentionSettingsVersionListResponse,
  type RetentionSummaryResponse,
} from '@iconweave/contracts';
import {
  PROPOSED_DOMAIN_EVENTS_RETENTION_DAYS,
  RETENTION_BATCH_SIZE,
  RETENTION_DAILY_TIME,
  RETENTION_ERROR_CODES,
  RETENTION_MAX_ROWS_PER_RUN,
  RETENTION_RUN_ORIGINS,
  RETENTION_RUN_STATUSES,
  RETENTION_TABLES,
  WORKER_INSTANCE_RETENTION_DAYS,
} from '@iconweave/core';
import { claimRetentionRun, completeRetentionRun, deleteDomainEventsBatch, failRetentionRun, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, missingId, startHarness } from '../testing/crm-harness.js';

// Conservazione dei dati via HTTP su PostgreSQL reale (migrazione 0064): 401 senza sessione, senza impostazioni nessuna
// pulizia (409) e valore proposto solo detto, impostazioni a versioni con compare-and-set e audit, anteprima che non
// salva, «Pulisci adesso» con la riga e il lavoro pg-boss nella stessa transazione (202), una alla volta (409),
// isolamento tra aziende (404), flusso degli eventi che manda `reset` a chi riprende da prima di eventi tolti.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

type Reply<T> = T & ErrorResponse;

async function jobs() {
  const [exists] = await h.db.execute<{ present: boolean }>(sql`select to_regclass('pgboss.job') is not null as present`);
  if (!exists?.present) return [];
  return h.db.execute<{ data: { runId: string } }>(sql`select data from pgboss.job where name = ${RETENTION_RUN_QUEUE}`);
}

async function events(organizationId: string, count: number, ageDays: number) {
  await h.db.execute(sql`insert into domain_events (organization_id, topic, entity_type, occurred_at)
    select ${organizationId}, 'tasks', 'prova', now() - make_interval(days => ${ageDays}) from generate_series(1, ${count})`);
}

describe('liste chiuse', () => {
  it('le copie dei contratti sono uguali a core', () => {
    expect([...RETENTION_TABLE_VALUES]).toEqual([...RETENTION_TABLES]);
    expect([...RETENTION_RUN_ORIGIN_VALUES]).toEqual([...RETENTION_RUN_ORIGINS]);
    expect([...RETENTION_RUN_STATUS_VALUES]).toEqual([...RETENTION_RUN_STATUSES]);
    expect([...RETENTION_RUN_ERROR_VALUES]).toEqual([...RETENTION_ERROR_CODES]);
    expect(PROPOSED_RETENTION_DAYS_VALUE).toBe(PROPOSED_DOMAIN_EVENTS_RETENTION_DAYS);
    expect(WORKER_INSTANCE_RETENTION_DAYS_VALUE).toBe(WORKER_INSTANCE_RETENTION_DAYS);
    expect(RETENTION_BATCH_SIZE_VALUE).toBe(RETENTION_BATCH_SIZE);
    expect(RETENTION_MAX_ROWS_PER_RUN_VALUE).toBe(RETENTION_MAX_ROWS_PER_RUN);
    expect(RETENTION_DAILY_TIME_VALUE).toBe(RETENTION_DAILY_TIME);
    expect(RETENTION_API_ERROR_CODES).toHaveLength(4);
  });
});

describe('conservazione via HTTP', () => {
  it('senza sessione ⇒ 401 su ogni rotta', async () => {
    for (const [path, method] of [
      ['/retention', 'GET'],
      ['/retention/settings', 'GET'],
      ['/retention/settings/versions', 'GET'],
      ['/retention/preview?days=30', 'GET'],
      ['/retention/runs', 'GET'],
      ['/retention/runs', 'POST'],
      [`/retention/runs/${missingId()}`, 'GET'],
    ] as const) {
      expect((await api(path, { method, session: null, ...(method === 'POST' ? { body: {} } : {}) })).status).toBe(401);
    }
    expect((await api('/retention/settings', { method: 'PUT', body: {}, session: null })).status).toBe(401);
  });

  it('senza impostazioni: nessuna pulizia, il valore proposto è solo detto', async () => {
    const summary = await api<Reply<RetentionSummaryResponse>>('/retention');
    expect(summary.status).toBe(200);
    expect(summary.body).toMatchObject({
      settings: { version: 0, current: null, proposed: { domainEventsDays: 30 }, limits: { min: 1, max: 365 } },
      domainEvents: { wouldDeleteNow: null, cutoffAt: null },
      workerInstances: { retentionDays: 90 },
      lastRun: null,
      lastFailed: null,
      active: null,
      nextRunAt: null,
      dailyTime: '03:30',
      runAllowed: false,
      runBlockedBy: 'SETTINGS_MISSING',
    });
    const create = await api<Reply<RetentionRunResponse>>('/retention/runs', { method: 'POST', body: {} });
    expect(create.status).toBe(409);
    expect(create.body.code).toBe('RETENTION_SETTINGS_MISSING');
    expect(await jobs()).toHaveLength(0);
    const [count] = await h.db.execute<{ n: number }>(sql`select count(*)::int as n from retention_settings_versions`);
    expect(count?.n).toBe(0);
  });

  it('anteprima: quanti eventi toglierebbe oggi, senza salvare', async () => {
    await events(h.organizationA, 4, 40);
    await events(h.organizationA, 2, 1);
    const preview = await api<Reply<RetentionPreviewResponse>>('/retention/preview?days=30');
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ days: 30, wouldDelete: 4 });
    expect(preview.body.total).toBeGreaterThanOrEqual(6);
    expect((await api<Reply<unknown>>('/retention/preview?days=0')).status).toBe(400);
    expect((await api<Reply<unknown>>('/retention/preview?days=400')).body).toMatchObject({ field: 'days' });
    expect((await api<Reply<unknown>>('/retention/preview')).status).toBe(400);
  });

  it('impostazioni: forma 400 col campo, versione 409, audit del proprietario', async () => {
    const bad = await api<Reply<unknown>>('/retention/settings', { method: 'PUT', body: { expectedVersion: 0, domainEventsDays: 0 } });
    expect(bad.status).toBe(400);
    expect(bad.body.field).toBe('domainEventsDays');
    const conflict = await api<Reply<unknown>>('/retention/settings', { method: 'PUT', body: { expectedVersion: 3, domainEventsDays: 30 } });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ code: 'RETENTION_SETTINGS_VERSION_CONFLICT', field: 'expectedVersion' });
    const saved = await api<Reply<RetentionSettingsResponse>>('/retention/settings', {
      method: 'PUT',
      body: { expectedVersion: 0, domainEventsDays: 30, reason: 'Scelta del proprietario' },
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ version: 1, current: { domainEventsDays: 30, reason: 'Scelta del proprietario' } });
    const versions = await api<Reply<RetentionSettingsVersionListResponse>>('/retention/settings/versions');
    expect(versions.body.total).toBe(1);
    const audit = await h.db.execute<{ kind: string; actor_kind: string }>(
      sql`select kind, actor_kind from audit_events where organization_id = ${h.organizationA} and kind = 'retention_settings_changed'`,
    );
    expect(audit).toEqual([{ kind: 'retention_settings_changed', actor_kind: 'owner' }]);
    // l'altra azienda non vede le impostazioni di A
    expect((await api<Reply<RetentionSettingsResponse>>('/retention/settings', { session: h.sessionB })).body.version).toBe(0);
  });

  it('«Pulisci adesso»: 202 con riga e lavoro insieme; una alla volta; scheda e isolamento', async () => {
    const created = await api<Reply<RetentionRunResponse>>('/retention/runs', { method: 'POST', body: {} });
    expect(created.status).toBe(202);
    expect(created.body).toMatchObject({ scope: 'organization', origin: 'manual', status: 'queued', settingsVersion: 1 });
    const queued = await jobs();
    expect(queued.map((job) => job.data)).toEqual([{ runId: created.body.id }]);
    const again = await api<Reply<RetentionRunResponse>>('/retention/runs', { method: 'POST', body: {} });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'RETENTION_RUN_PENDING', runId: created.body.id });

    const summary = await api<Reply<RetentionSummaryResponse>>('/retention');
    expect(summary.body).toMatchObject({ runAllowed: false, runBlockedBy: 'RUN_PENDING', active: { id: created.body.id } });
    expect(summary.body.nextRunAt).not.toBeNull();

    expect((await api(`/retention/runs/${created.body.id}`, { session: h.sessionB })).status).toBe(404);
    expect((await api('/retention/runs/non-valido')).status).toBe(404);
    const list = await api<Reply<RetentionRunListResponse>>('/retention/runs?status=queued');
    expect(list.body.items.map((item) => item.id)).toEqual([created.body.id]);
    expect((await api<Reply<RetentionRunListResponse>>('/retention/runs', { session: h.sessionB })).body.total).toBe(0);

    // finita con errore: il riepilogo la dice tra le non riuscite
    await failRetentionRun(h.db, { runId: created.body.id, now: new Date(new Date(NOW).getTime() + 60_000), errorCode: 'CLEANUP_FAILED' });
    const after = await api<Reply<RetentionSummaryResponse>>('/retention');
    expect(after.body).toMatchObject({ runAllowed: true, lastFailed: { id: created.body.id, errorCode: 'CLEANUP_FAILED' } });
  });
});

describe('flusso degli eventi e pulizia', () => {
  /** Apre il flusso con Last-Event-ID e aspetta `ready` o `reset`; restituisce gli eventi ricevuti. */
  async function resume(lastEventId: number): Promise<string[]> {
    const controller = new AbortController();
    const response = await fetch(`${h.baseUrl}/api/v1/events/stream`, {
      headers: { cookie: `iw_session=${h.sessionA}`, 'last-event-id': String(lastEventId) },
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const start = Date.now();
    while (!/event: (ready|reset)/.test(text)) {
      if (Date.now() - start > 4000) throw new Error(`attesa scaduta: ${text}`);
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    controller.abort();
    return [...text.matchAll(/event: ([a-z]+)/g)].map((match) => match[1]!);
  }

  it('chi riprende da prima di eventi tolti dalla pulizia riceve `reset`; chi riprende dopo no', async () => {
    const [before] = await h.db.execute<{ id: string }>(sql`select coalesce(max(id), 0)::text as id from domain_events where organization_id = ${h.organizationA}`);
    const from = Number(before?.id);
    await events(h.organizationA, 3, 45);
    expect(await resume(from)).not.toContain('reset');

    const created = await api<Reply<RetentionRunResponse>>('/retention/runs', { method: 'POST', body: {} });
    expect(created.status).toBe(202);
    const at = new Date(new Date(NOW).getTime() + 120_000);
    await claimRetentionRun(h.db, { runId: created.body.id, now: at });
    const batch = await deleteDomainEventsBatch(h.db, { runId: created.body.id, organizationId: h.organizationA, now: at, limit: 5000 });
    expect(batch).toMatchObject({ stopped: false });
    await completeRetentionRun(h.db, { runId: created.body.id, now: at, moreRemaining: false });

    expect(await resume(from)).toContain('reset');
    const [after] = await h.db.execute<{ id: string }>(sql`select max(id)::text as id from domain_events where organization_id = ${h.organizationA}`);
    expect(await resume(Number(after?.id))).not.toContain('reset');
    const run = await api<Reply<RetentionRunResponse>>(`/retention/runs/${created.body.id}`);
    expect(run.body).toMatchObject({ status: 'completed', moreRemaining: false });
    expect(run.body.domainEventsDeleted).toBeGreaterThanOrEqual(7);
  });
});
