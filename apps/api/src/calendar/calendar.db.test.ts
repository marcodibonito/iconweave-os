import type {
  CalendarConnectionResponse,
  CalendarDeadlineStatusResponse,
  CalendarSyncEnqueueResponse,
  CalendarSyncRunResponse,
  ListResponse,
} from '@iconweave/contracts';
import { CALENDAR_AGENT_KEY, CALENDAR_OPERATIONS, CALENDAR_RESOURCE, CALENDAR_SYNC_QUEUE } from '@iconweave/contracts';
import { ABSENT_FINGERPRINT, calendarEventId, desiredCalendarEvent, eventFingerprint } from '@iconweave/core';
import { and, eq, schema, sql } from '@iconweave/database';
import { changePolicy, currentPolicy } from '@iconweave/integrations';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Calendario delle scadenze via HTTP, su PostgreSQL reale: l'API accoda la sincronizzazione (riga e lavoro pg-boss
// nella stessa transazione), mostra registro, collegamento e stato di ogni scadenza. Non legge mai le credenziali di
// Google Calendar né chiama Google: anche se l'ambiente le avesse, non compaiono in nessuna risposta.

const FAKE = {
  GCAL_CLIENT_ID: 'client-FINTO-calapi.apps.googleusercontent.com',
  GCAL_CLIENT_SECRET: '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',
  GCAL_REFRESH_TOKEN: '1//FINTO-calapi-aggiornamento-NON-DEVE-USCIRE',
  GCAL_CALENDAR_ID: 'calendario-FINTO-api-NON-DEVE-USCIRE@group.calendar.google.com',
};

let h: Harness;
let api: Api;
const saved = Object.fromEntries(Object.keys(FAKE).map((k) => [k, process.env[k]]));

beforeAll(async () => {
  Object.assign(process.env, FAKE);
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const replies: string[] = [];
async function call<T>(path: string, options: Parameters<Api>[1] = {}) {
  const reply = await api<T>(path, options);
  replies.push(JSON.stringify(reply.body));
  return reply;
}

async function grant(organizationId: string, userId: string, operations: readonly string[]) {
  for (const operationType of operations) {
    const { version } = await currentPolicy(h.db, organizationId);
    await changePolicy(h.db, {
      organizationId,
      actor: { kind: 'owner', userId },
      expectedVersion: version,
      command: {
        kind: 'grant',
        capability: {
          agentKey: CALENDAR_AGENT_KEY,
          operationType,
          maxLevel: operationType.startsWith('calendar.events.list') || operationType === 'calendar.event.get' ? 'L0' : 'L1',
          allowedResources: [CALENDAR_RESOURCE],
          allowedRecipients: null,
          maxCostCentsPerAction: 0,
          expiresAt: null,
        },
      },
      reason: 'Prova',
      evidence: 'Banco di prova',
      now: new Date(NOW),
    });
  }
}

async function deadline(organizationId: string, fields: Partial<typeof schema.deadlines.$inferInsert> = {}) {
  const [row] = await h.db
    .insert(schema.deadlines)
    .values({ organizationId, kind: 'manual', title: 'Rinnovo dominio', dueOn: '2026-12-01', createdAt: NOW, updatedAt: NOW, ...fields })
    .returning();
  if (!row) throw new Error('inserimento fallito');
  return row;
}

/** Collegamento come lo scrive il worker. */
async function link(organizationId: string, deadlineId: string, fields: Partial<typeof schema.calendarEventLinks.$inferInsert>) {
  await h.db.insert(schema.calendarEventLinks).values({ organizationId, deadlineId, eventId: calendarEventId(deadlineId), ...fields });
}

describe('sessione', () => {
  it('senza sessione ⇒ 401 su ogni indirizzo', async () => {
    const id = missingId();
    for (const [path, method] of [
      ['/calendar/sync', 'POST'],
      ['/calendar/connection', 'GET'],
      ['/calendar/sync-runs', 'GET'],
      [`/calendar/sync-runs/${id}`, 'GET'],
      ['/calendar/deadlines', 'GET'],
      [`/calendar/deadlines/${id}`, 'GET'],
    ] as const) {
      expect((await api(path, { method, session: null })).status, `${method} ${path}`).toBe(401);
    }
  });
});

describe('sincronizzazioni', () => {
  it('accoda (riga e lavoro con soli identificativi nella stessa transazione); ripetuta, restituisce quella attiva', async () => {
    const first = await call<CalendarSyncEnqueueResponse>('/calendar/sync', { method: 'POST' });
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({ alreadyActive: false, run: { agentKey: 'cfo', trigger: 'manual', status: 'queued', requestedBy: h.userA } });
    const jobs = await h.db.execute<{ data: Record<string, unknown> }>(sql`select data from pgboss.job where name = ${CALENDAR_SYNC_QUEUE}`);
    expect(jobs.map((j) => j.data)).toEqual([{ organizationId: h.organizationA, runId: first.body.run.id }]);
    const again = await call<CalendarSyncEnqueueResponse>('/calendar/sync', { method: 'POST', body: {} });
    expect(again.body).toEqual({ run: first.body.run, alreadyActive: true });
    expect((await api('/calendar/sync', { method: 'POST', body: { calendarId: 'primary' } })).status).toBe(400);

    const list = await call<ListResponse<CalendarSyncRunResponse>>('/calendar/sync-runs?status=queued');
    expect(list.body.items.map((r) => r.id)).toEqual([first.body.run.id]);
    const one = await call<CalendarSyncRunResponse>(`/calendar/sync-runs/${first.body.run.id}`);
    expect(one.body).toMatchObject({ counts: { eventsCreated: 0, writesDeferred: 0 }, warnings: [] });
    expect((await api('/calendar/sync-runs?status=altro')).status).toBe(400);
  });

  it('isolamento: le sincronizzazioni dell\'altra azienda non compaiono e rispondono 404', async () => {
    const b = await call<CalendarSyncEnqueueResponse>('/calendar/sync', { method: 'POST', session: h.sessionB });
    const runB = b.body.run.id;
    expect((await call<ListResponse<CalendarSyncRunResponse>>('/calendar/sync-runs?limit=100')).body.items.map((r) => r.id)).not.toContain(runB);
    for (const id of [runB, missingId(), '123']) expect((await api(`/calendar/sync-runs/${id}`)).status).toBe(404);
    expect((await api(`/calendar/sync-runs/${runB}`, { session: h.sessionB })).status).toBe(200);
  });
});

describe('collegamento', () => {
  it('permessi per operazione dal Governor, configurazione dall\'ultima sincronizzazione, scadenze per stato; mai credenziali', async () => {
    const before = await call<CalendarConnectionResponse>('/calendar/connection', { session: h.sessionB });
    expect(before.body).toMatchObject({ resource: CALENDAR_RESOURCE, agentKey: 'cfo', configured: 'unknown', permission: { allowed: false } });
    expect(before.body.permission.checks.map((c) => [c.operationType, c.ruleCode])).toEqual(
      CALENDAR_OPERATIONS.map((operationType) => [operationType, 'CAPABILITY_MISSING']),
    );

    // Solo letture: non bastano per scrivere.
    await grant(h.organizationB, h.userB, ['calendar.events.list', 'calendar.event.get']);
    const reads = await call<CalendarConnectionResponse>('/calendar/connection', { session: h.sessionB });
    expect(reads.body.permission.checks.map((c) => c.allowed)).toEqual([true, true, false, false, false]);
    await grant(h.organizationB, h.userB, ['calendar.event.create', 'calendar.event.update', 'calendar.event.cancel']);
    const all = await call<CalendarConnectionResponse>('/calendar/connection', { session: h.sessionB });
    expect(all.body.permission.allowed).toBe(true);
    expect(all.body.activeRun?.status).toBe('queued');

    // Il worker ha chiuso la sincronizzazione «non configurato».
    await h.db
      .update(schema.calendarSyncRuns)
      .set({ status: 'failed', outcomeCode: 'NOT_CONFIGURED', message: 'Calendario non configurato.', finishedAt: NOW })
      .where(eq(schema.calendarSyncRuns.organizationId, h.organizationB));
    const after = await call<CalendarConnectionResponse>('/calendar/connection', { session: h.sessionB });
    expect(after.body.configured).toBe('no');
    expect(after.body.lastRun?.outcomeCode).toBe('NOT_CONFIGURED');
    expect(after.body.activeRun).toBeNull();
    expect((await call<CalendarConnectionResponse>('/calendar/connection')).body.configured).toBe('unknown');
  });
});

describe('stato delle scadenze', () => {
  it('da scrivere, allineata, ripristinata, incerta, in errore; chiusa con evento da annullare; filtri e pagine', async () => {
    const org = h.organizationB;
    const never = await deadline(org, { title: 'Mai scritta', dueOn: '2026-11-20' });
    const synced = await deadline(org, { title: 'Allineata', dueOn: '2026-11-21' });
    const changed = await deadline(org, { title: 'Cambiata dopo la scrittura', dueOn: '2026-11-22' });
    const restored = await deadline(org, { title: 'Ripristinata', dueOn: '2026-11-23' });
    const uncertain = await deadline(org, { title: 'Incerta', dueOn: '2026-11-24' });
    const failed = await deadline(org, { title: 'In errore', dueOn: '2026-11-25' });
    const closed = await deadline(org, { title: 'Chiusa', dueOn: '2026-11-26', status: 'closed', closedAt: NOW, closureEvidence: 'Pagato' });
    const closedNoEvent = await deadline(org, { title: 'Chiusa senza evento', dueOn: '2026-11-27', status: 'closed', closedAt: NOW, closureEvidence: 'Pagato' });
    const fp = (row: typeof synced) => eventFingerprint(desiredCalendarEvent({ ...row, kind: 'manual', status: 'open' })!);
    const [run] = await h.db.select().from(schema.calendarSyncRuns).where(eq(schema.calendarSyncRuns.organizationId, org));
    const written = { eventState: 'present', writtenAt: NOW, lastRunId: run!.id };
    await link(org, synced.id, { ...written, status: 'synced', writtenFingerprint: fp(synced), actionSeq: 1 });
    await link(org, changed.id, { ...written, status: 'synced', writtenFingerprint: fp(synced), actionSeq: 1 });
    await link(org, restored.id, { ...written, status: 'restored', writtenFingerprint: fp(restored), manualChangeKind: 'moved', manualChangeAt: NOW });
    await link(org, uncertain.id, { status: 'uncertain', actionSeq: 1, pendingActionId: `calendar:create:${uncertain.id}:1`, pendingSince: NOW });
    await link(org, failed.id, { status: 'error', errorCode: 'REQUEST_REJECTED', errorMessage: 'Il calendario ha rifiutato la richiesta.' });
    await link(org, closed.id, { ...written, status: 'synced', writtenFingerprint: fp(closed) });

    const list = await call<ListResponse<CalendarDeadlineStatusResponse>>('/calendar/deadlines?limit=100', { session: h.sessionB });
    const states = Object.fromEntries(list.body.items.map((item) => [item.title, item.state]));
    expect(states).toEqual({
      'Mai scritta': 'to_write',
      Allineata: 'synced',
      'Cambiata dopo la scrittura': 'to_write',
      Ripristinata: 'restored',
      Incerta: 'uncertain',
      'In errore': 'error',
      Chiusa: 'to_write',
    });
    expect(list.body.items.map((i) => i.deadlineId)).not.toContain(closedNoEvent.id);
    const one = list.body.items.find((i) => i.deadlineId === restored.id);
    expect(one).toMatchObject({
      eventId: calendarEventId(restored.id),
      eventExpected: true,
      writtenState: 'present',
      manualChange: { kind: 'moved' },
      lastRunId: run!.id,
      error: null,
    });
    expect(list.body.items.find((i) => i.deadlineId === closed.id)).toMatchObject({ eventExpected: false, deadlineStatus: 'closed' });
    expect(list.body.items.find((i) => i.deadlineId === failed.id)?.error).toEqual({ code: 'REQUEST_REJECTED', message: 'Il calendario ha rifiutato la richiesta.' });

    const toWrite = await call<ListResponse<CalendarDeadlineStatusResponse>>('/calendar/deadlines?state=to_write&limit=2', { session: h.sessionB });
    expect(toWrite.body).toMatchObject({ total: 3, limit: 2, offset: 0 });
    expect(toWrite.body.items.map((i) => i.title)).toEqual(['Mai scritta', 'Cambiata dopo la scrittura']);
    expect((await api('/calendar/deadlines?state=altro', { session: h.sessionB })).status).toBe(400);

    // Annullato: allineata.
    await h.db
      .update(schema.calendarEventLinks)
      .set({ eventState: 'absent', writtenFingerprint: ABSENT_FINGERPRINT })
      .where(and(eq(schema.calendarEventLinks.organizationId, org), eq(schema.calendarEventLinks.deadlineId, closed.id)));
    expect((await call<CalendarDeadlineStatusResponse>(`/calendar/deadlines/${closed.id}`, { session: h.sessionB })).body.state).toBe('synced');
    // Scheda di una scadenza chiusa senza evento: nulla da fare.
    expect((await call<CalendarDeadlineStatusResponse>(`/calendar/deadlines/${closedNoEvent.id}`, { session: h.sessionB })).body).toMatchObject({
      state: 'synced',
      writtenState: null,
      ledgerId: null,
    });

    const summary = (await call<CalendarConnectionResponse>('/calendar/connection', { session: h.sessionB })).body.summary;
    expect(summary).toEqual({ synced: 2, to_write: 2, uncertain: 1, restored: 1, error: 1 });

    // Isolamento: l'altra azienda non vede queste scadenze e riceve 404 sulla scheda.
    const other = await call<ListResponse<CalendarDeadlineStatusResponse>>('/calendar/deadlines?limit=100');
    expect(other.body.items.map((i) => i.deadlineId)).not.toContain(synced.id);
    for (const id of [synced.id, missingId(), 'x']) expect((await api(`/calendar/deadlines/${id}`)).status).toBe(404);
  });

  it('nessuna risposta contiene credenziali o l\'identificativo vero del calendario', () => {
    const text = replies.join('\n');
    for (const value of Object.values(FAKE)) expect(text).not.toContain(value);
  });
});
