import type {
  AgentReportListItem,
  AgentTaskDetailResponse,
  AgentTaskHeartbeatResponse,
  AgentTaskHeartbeatVersionListResponse,
  AgentTaskListResponse,
  AgentTaskNoteListResponse,
  AgentTaskNoteResponse,
  ErrorResponse,
  ListResponse,
} from '@iconweave/contracts';
import { and, eq, failQueuedAgentReport, insertModelBudgetVersion, requestAgentReport, runAgentTaskHeartbeatTick, schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Compiti degli agenti e battito via HTTP, su PostgreSQL reale: solo il proprietario crea, modifica, cambia stato e
// scrive note; transizioni con i motivi, compare-and-set sulla versione, isolamento tra aziende (404) e battito a
// versioni (spento per difetto, nessun intervallo applicato da solo).

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

type Detail = AgentTaskDetailResponse & ErrorResponse;

async function create(body: Record<string, unknown> = {}, session?: string): Promise<AgentTaskDetailResponse> {
  const reply = await api<AgentTaskDetailResponse>('/tasks', {
    body: { agentKey: 'cfo', title: 'Controllare le spese', description: 'Guardare le spese del mese', ...body },
    ...(session ? { session } : {}),
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const move = (id: string, body: Record<string, unknown>, session?: string) =>
  api<Detail>(`/tasks/${id}/transitions`, { body, ...(session ? { session } : {}) });

describe('compiti', () => {
  it('senza sessione ⇒ 401', async () => {
    expect((await api('/tasks', { session: null })).status).toBe(401);
    expect((await api('/tasks/heartbeat', { session: null })).status).toBe(401);
  });

  it('nasce aperto alla versione 1, del proprietario, con la storia e i comandi ammessi', async () => {
    const created = await create({ deadline: '2026-11-20', maxCostEur: '2.5', heartbeatEnabled: true });
    expect(created).toMatchObject({
      origin: 'owner',
      agentKey: 'cfo',
      status: 'open',
      version: 1,
      createdBy: h.userA,
      createdAt: NOW,
      deadline: '2026-11-20',
      daysToDeadline: 7,
      heartbeatEnabled: true,
      mayProposeEmail: false,
      noteCount: 0,
      editable: true,
      notesOpen: true,
      updateAllowed: true,
      updateTaskKey: 'cfo.task_update',
      lastUpdate: null,
      link: null,
      spending: { chargedEur: '0.0000', reservedEur: '0.0000', reached: false },
    });
    expect(created.transitions).toHaveLength(1);
    expect(created.transitions[0]).toMatchObject({ fromStatus: null, toStatus: 'open', actorUserId: h.userA });
    expect(created.allowedTransitions.map((t) => t.to).sort()).toEqual(['blocked', 'cancelled', 'done', 'in_progress'].sort());
    expect(created.heartbeat).toMatchObject({ companyEnabled: false, interval: null, active: false, nextAt: null, skip: null });
  });

  it('agente inesistente o collegamento non trovato ⇒ errore sul campo', async () => {
    const agent = await api<ErrorResponse>('/tasks', { body: { agentKey: 'xyz', title: 'T', description: 'D' } });
    expect(agent.status).toBe(400);
    const inactive = await api<ErrorResponse>('/tasks', { body: { agentKey: 'cfo', title: 'T', description: 'D', clientId: missingId() } });
    expect(inactive.status).toBe(422);
    const link = await api<ErrorResponse>('/tasks', { body: { agentKey: 'cfo', title: 'T', description: 'D', leadId: missingId() } });
    expect(link.status).toBe(422);
    expect(link.body.field).toBe('leadId');
    const two = await api<ErrorResponse>('/tasks', { body: { agentKey: 'cfo', title: 'T', description: 'D', leadId: missingId(), clientId: missingId() } });
    expect(two.status).toBe(400);
  });

  it('transizioni: motivo obbligatorio dove serve, versione sbagliata ⇒ 409, stato finale chiuso', async () => {
    const task = await create();
    const noReason = await move(task.id, { to: 'blocked', expectedVersion: 1 });
    expect(noReason.status).toBe(422);
    expect(noReason.body.code).toBe('AGENT_TASK_REASON_REQUIRED');
    const stale = await move(task.id, { to: 'in_progress', expectedVersion: 7 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('AGENT_TASK_VERSION_CONFLICT');
    const started = await move(task.id, { to: 'in_progress', expectedVersion: 1 });
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({ status: 'in_progress', version: 2 });
    const blocked = await move(task.id, { to: 'blocked', expectedVersion: 2, reason: 'Manca un documento' });
    expect(blocked.body).toMatchObject({ status: 'blocked', version: 3 });
    expect(blocked.body.transitions.at(-1)).toMatchObject({ toStatus: 'blocked', reason: 'Manca un documento' });
    const done = await move(task.id, { to: 'done', expectedVersion: 3 });
    expect(done.status).toBe(409);
    expect(done.body.code).toBe('AGENT_TASK_TRANSITION_NOT_ALLOWED');
    const cancelled = await move(task.id, { to: 'cancelled', expectedVersion: 3, reason: 'Non serve più' });
    expect(cancelled.body).toMatchObject({ status: 'cancelled', editable: false, notesOpen: false, updateAllowed: false, allowedTransitions: [] });
    const edit = await api<ErrorResponse>(`/tasks/${task.id}`, { method: 'PATCH', body: { expectedVersion: 4, title: 'Altro' } });
    expect(edit.status).toBe(409);
    expect(edit.body.code).toBe('AGENT_TASK_NOT_EDITABLE');
    const note = await api<ErrorResponse>(`/tasks/${task.id}/notes`, { body: { body: 'Tardi' } });
    expect(note.status).toBe(409);
    expect(note.body.code).toBe('AGENT_TASK_CLOSED');
  });

  it('modifica con il compare-and-set, note in sola aggiunta', async () => {
    const task = await create();
    const edited = await api<Detail>(`/tasks/${task.id}`, { method: 'PATCH', body: { expectedVersion: 1, title: 'Titolo nuovo', deadline: null } });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body).toMatchObject({ title: 'Titolo nuovo', version: 2 });
    const stale = await api<ErrorResponse>(`/tasks/${task.id}`, { method: 'PATCH', body: { expectedVersion: 1, title: 'Ancora' } });
    expect(stale.status).toBe(409);
    const note = await api<AgentTaskNoteResponse>(`/tasks/${task.id}/notes`, { body: { body: 'Guarda prima le fatture ricevute' } });
    expect(note.status).toBe(201);
    expect(note.body).toMatchObject({ body: 'Guarda prima le fatture ricevute', createdBy: h.userA });
    const notes = await api<AgentTaskNoteListResponse>(`/tasks/${task.id}/notes`);
    expect(notes.body.total).toBe(1);
    expect((await api<AgentTaskDetailResponse>(`/tasks/${task.id}`)).body.noteCount).toBe(1);
  });

  it('permesso di proporre email: spento per difetto, scelto alla creazione o dalla modifica, mai in un cambio di stato', async () => {
    const on = await create({ mayProposeEmail: true });
    expect(on.mayProposeEmail).toBe(true);
    const off = await api<Detail>(`/tasks/${on.id}`, { method: 'PATCH', body: { expectedVersion: 1, mayProposeEmail: false } });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body).toMatchObject({ mayProposeEmail: false, version: 2 });
    const moved = await move(on.id, { to: 'in_progress', expectedVersion: 2, mayProposeEmail: true });
    expect(moved.status).toBe(422);
    expect(moved.body).toMatchObject({ code: 'AGENT_TASK_EMAIL_CHOICE_NOT_ALLOWED', field: 'mayProposeEmail' });
    expect((await api<AgentTaskDetailResponse>(`/tasks/${on.id}`)).body).toMatchObject({ mayProposeEmail: false, status: 'open' });
    const wrong = await api<ErrorResponse>('/tasks', { body: { agentKey: 'cfo', title: 'T', description: 'D', mayProposeEmail: 'sì' } });
    expect(wrong.status).toBe(400);
  });

  it('elenco con i filtri', async () => {
    await create({ agentKey: 'cto', title: 'Rivedere il worker' });
    const cto = await api<AgentTaskListResponse>('/tasks?agentKey=cto');
    expect(cto.status).toBe(200);
    expect(cto.body.items.every((item) => item.agentKey === 'cto')).toBe(true);
    expect(cto.body.total).toBeGreaterThan(0);
    const ceo = await api<AgentTaskListResponse>('/tasks?origin=ceo');
    expect(ceo.body.total).toBe(0);
    expect((await api('/tasks?status=boh')).status).toBe(400);
  });

  it("il compito di un'altra azienda o un id non valido ⇒ 404", async () => {
    const mine = await create();
    const b = h.sessionB;
    expect((await api(`/tasks/${mine.id}`, { session: b })).status).toBe(404);
    expect((await api(`/tasks/${missingId()}`)).status).toBe(404);
    expect((await api('/tasks/non-un-id')).status).toBe(404);
    expect((await move(mine.id, { to: 'in_progress', expectedVersion: 1 }, b)).status).toBe(404);
    expect((await api(`/tasks/${mine.id}`, { method: 'PATCH', body: { expectedVersion: 1, title: 'X' }, session: b })).status).toBe(404);
    expect((await api(`/tasks/${mine.id}/notes`, { session: b })).status).toBe(404);
    expect((await api(`/tasks/${mine.id}/notes`, { body: { body: 'X' }, session: b })).status).toBe(404);
    const list = await api<AgentTaskListResponse>('/tasks', { session: b });
    expect(list.body.items.some((item) => item.id === mine.id)).toBe(false);
    const reports = await api<ListResponse<AgentReportListItem>>(`/agent-reports?agentTaskId=${mine.id}`, { session: b });
    expect(reports.status).toBe(200);
    expect(reports.body.total).toBe(0);
  });

  it("aggiornamento: compito di un altro agente o di un'altra azienda ⇒ 422 su agentTaskId", async () => {
    const task = await create({ agentKey: 'cmo' });
    const mismatch = await api<ErrorResponse>('/agent-reports', { body: { taskKey: 'cfo.task_update', agentTaskId: task.id } });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.field).toBe('agentTaskId');
    const other = await api<ErrorResponse>('/agent-reports', { body: { taskKey: 'cmo.task_update', agentTaskId: task.id }, session: h.sessionB });
    expect(other.status).toBe(422);
    expect(other.body.field).toBe('agentTaskId');
    const missing = await api<ErrorResponse>('/agent-reports', { body: { taskKey: 'cmo.task_update' } });
    expect(missing.status).toBe(422);
  });
});

describe('battito', () => {
  it('mai impostato: versione 0, spento, nessun intervallo applicato', async () => {
    const reply = await api<AgentTaskHeartbeatResponse>('/tasks/heartbeat', { session: h.sessionB });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ version: 0, enabled: false, interval: null, reason: null, intervals: ['15m', '30m', '1h', '2h', '4h', '6h', '12h', '24h'] });
    expect(reply.body.estimate.monthEur).toBeNull();
  });

  it('acceso senza intervallo ⇒ 400; versioni in fila con il compare-and-set', async () => {
    const bad = await api<ErrorResponse>('/tasks/heartbeat', { method: 'PUT', body: { expectedVersion: 0, enabled: true, interval: null, reason: 'Prova' } });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('REQUEST_INVALID');
    const on = await api<AgentTaskHeartbeatResponse>('/tasks/heartbeat', { method: 'PUT', body: { expectedVersion: 0, enabled: true, interval: '6h', reason: 'Prova del battito' } });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body).toMatchObject({ version: 1, enabled: true, interval: '6h', reason: 'Prova del battito', createdBy: h.userA });
    expect(on.body.estimate.beatsPerTask).toBeGreaterThan(0);
    const stale = await api<ErrorResponse>('/tasks/heartbeat', { method: 'PUT', body: { expectedVersion: 0, enabled: false, interval: null, reason: 'Spento' } });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('AGENT_TASK_HEARTBEAT_VERSION_CONFLICT');
    const versions = await api<AgentTaskHeartbeatVersionListResponse>('/tasks/heartbeat/versions');
    expect(versions.body.total).toBe(1);
    // L'altra azienda non lo vede.
    expect((await api<AgentTaskHeartbeatResponse>('/tasks/heartbeat', { session: h.sessionB })).body.version).toBe(0);
    // Il compito col battito acceso ora è attivo, con il prossimo istante.
    const task = await create({ heartbeatEnabled: true });
    expect(task.heartbeat).toMatchObject({ companyEnabled: true, interval: '6h', active: true });
    expect(task.heartbeat.nextAt).not.toBeNull();
  });

  it('errori di fila (puntata 96): attesa più lunga dopo due, fermo dopo tre, con l’ultimo motivo e il rapporto; riparte con un messaggio', async () => {
    const task = await create({ heartbeatEnabled: true });
    const start = Date.parse(NOW);
    const at = (minutes: number) => new Date(start + minutes * 60_000);
    const detail = async () => (await api<AgentTaskDetailResponse>(`/tasks/${task.id}`)).body.heartbeat;
    expect((await detail()).failures).toBeNull();
    const fail = async (minute: number, outcomeCode: string) => {
      const report = await requestAgentReport(h.db, async () => undefined, { organizationId: h.organizationA, userId: h.userA, taskKey: 'cfo.task_update', agentTaskId: task.id, now: at(minute) });
      await failQueuedAgentReport(h.db, { organizationId: h.organizationA, reportId: report.id, now: at(minute + 1), outcomeCode });
      return report.id;
    };
    await fail(1, 'TIMEOUT');
    expect(await detail()).toMatchObject({ nextAt: at(6 * 60 + 1).toISOString(), failures: { count: 1, stopped: false, lastOutcomeCode: 'TIMEOUT' } });
    const second = await fail(3, 'NETWORK');
    expect(await detail()).toMatchObject({
      nextAt: at(12 * 60 + 3).toISOString(),
      skip: null,
      failures: { count: 2, stopped: false, lastOutcomeCode: 'NETWORK', lastReportId: second, lastAt: at(4).toISOString() },
    });
    const third = await fail(5, 'TIMEOUT');
    // Tetto di spesa e modello ci sono da prima: senza, il giro direbbe quei motivi, che vengono prima.
    const before = '2026-11-01T08:00:00.000Z';
    await insertModelBudgetVersion(h.db, {
      organizationId: h.organizationA, userId: h.userA, version: 1, monthlyLimitEur: '100.00', dailyLimitEur: '50.00', perCallLimitEur: '10.00', usdEurRate: '0.92', alertThresholds: [],
      reason: 'Prova', now: new Date(before),
    });
    const [entry] = await h.db
      .insert(schema.modelCatalogEntries)
      .values({
        organizationId: h.organizationA, key: 'locale', label: 'Modello locale', route: 'lmstudio', modelId: 'locale', routeConfig: {}, retention: 'zero', dpa: true,
        inputPricePerMtok: '0', outputPricePerMtok: '0', priceCurrency: 'EUR', pricesAsOf: '2026-11-01', capabilities: { structured_output: true, max_context_tokens: 128_000 },
        version: 1, createdBy: h.userA, createdAt: before, updatedAt: before,
      })
      .returning({ id: schema.modelCatalogEntries.id });
    const [agent] = await h.db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, 'cfo')));
    await h.db.insert(schema.modelAssignments).values({
      organizationId: h.organizationA, agentId: agent?.id as string, version: 1, primaryEntryId: entry?.id as string, effort: 'medium', createdBy: h.userA, createdAt: before,
    });
    await runAgentTaskHeartbeatTick(h.db, async () => undefined, { now: at(7) });
    const failures = { count: 3, stopped: true, lastOutcomeCode: 'TIMEOUT', lastReportId: third, lastAt: at(6).toISOString() };
    expect(await detail()).toMatchObject({ active: true, nextAt: null, skip: { code: 'UPDATES_FAILING', since: at(7).toISOString() }, failures });
    const skipped = async () => (await api<AgentTaskHeartbeatResponse>('/tasks/heartbeat')).body.skipped.filter((item) => item.taskId === task.id);
    expect(await skipped()).toMatchObject([{ code: 'UPDATES_FAILING', failures }]);
    expect((await api<AgentTaskHeartbeatResponse>('/tasks/heartbeat', { session: h.sessionB })).body.skipped).toEqual([]);
    // Un messaggio azzera il conto: le pagine non dicono più «fermo» nemmeno prima del giro successivo.
    await h.setNow(at(10).toISOString());
    expect((await api<AgentTaskNoteResponse>(`/tasks/${task.id}/notes`, { body: { body: 'Riprova adesso.' } })).status).toBe(201);
    expect(await detail()).toMatchObject({ skip: null, failures: null });
    expect((await detail()).nextAt).not.toBeNull();
    expect(await skipped()).toEqual([]);
    await h.resetNow();
  });
});
