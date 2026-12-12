import type {
  AgentBudgetsResponse,
  AgentBudgetVersionResponse,
  AgentReportPreflightResponse,
  AuditEventResponse,
  ErrorResponse,
  ListResponse,
  ModelAssignmentUpdateResponse,
  ModelBudgetResponse,
  ModelCatalogEntryResponse,
  ModelSummaryResponse,
} from '@iconweave/contracts';
import { and, eq, finishModelCall, recordStartedModelCall, schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Tetto mensile per agente via HTTP, su PostgreSQL reale (migrazione 0071, puntata 86): lettura dei cinque agenti,
// prima versione, nessun tetto proprio, conflitto di versione (409 col campo), forma (400), massimo (422), agente
// sconosciuto (404), audit nella stessa transazione, storia a pagine, isolamento tra aziende, speso e prenotato del mese
// dell'agente, verifica preliminare dei rapporti con BUDGET_AGENT_MONTH_EXCEEDED, riepilogo. Nessun modello si chiama.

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

const put = (agentKey: string, fields: Record<string, unknown> = {}, session?: string) =>
  api<Reply<AgentBudgetsResponse>>(`/models/budget/agents/${agentKey}`, {
    method: 'PUT',
    body: { expectedVersion: 0, monthlyLimitEur: '20.00', reason: 'Primo tetto dell’agente', ...fields },
    ...(session ? { session } : {}),
  });
const rowOf = (reply: { body: AgentBudgetsResponse }, agentKey: string) => reply.body.agents.find((row) => row.agentKey === agentKey);

describe('tetto per agente', () => {
  it('senza versioni: i cinque agenti senza tetto proprio, mese di Roma, tetto generale assente', async () => {
    const reply = await api<AgentBudgetsResponse>('/models/budget/agents');
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ timeZone: 'Europe/Rome', month: '2026-11', generalMonthlyLimitEur: null });
    expect(reply.body.agents.map((row) => row.agentKey)).toEqual(['ceo', 'cfo', 'cmo', 'cto', 'rnd']);
    expect(rowOf(reply, 'cfo')).toEqual({
      agentKey: 'cfo',
      current: null,
      version: 0,
      limitEur: null,
      spentEur: '0.0000',
      reservedEur: '0.0000',
      committedEur: '0.0000',
      remainingEur: null,
      percent: null,
      crossedThresholds: [],
      blocked: false,
      aboveGeneral: false,
    });
    expect((await api('/models/budget/agents', { session: null })).status).toBe(401);
  });

  it('forma sbagliata ⇒ 400 col campo; oltre il massimo ⇒ 422 AGENT_BUDGET_INVALID; agente sconosciuto ⇒ 404; nulla cambia', async () => {
    for (const [fields, field] of [
      [{ monthlyLimitEur: '20,00' }, 'monthlyLimitEur'],
      [{ monthlyLimitEur: 20 }, 'monthlyLimitEur'],
      [{ reason: '' }, 'reason'],
      [{ reason: 'x'.repeat(501) }, 'reason'],
      [{ expectedVersion: -1 }, 'expectedVersion'],
      [{ extra: true }, 'extra'],
    ] as const) {
      const reply = await put('cfo', fields);
      expect(reply.status, JSON.stringify(fields)).toBe(400);
      expect(reply.body).toMatchObject({ code: 'REQUEST_INVALID', field });
    }
    const big = await put('cfo', { monthlyLimitEur: '1000000.01' });
    expect(big.status).toBe(422);
    expect(big.body).toMatchObject({ code: 'AGENT_BUDGET_INVALID', field: 'monthlyLimitEur' });
    for (const agentKey of ['benchmark', 'notifier', 'CFO']) {
      expect((await put(agentKey)).status).toBe(404);
      expect((await api(`/models/budget/agents/${agentKey}/versions`)).status).toBe(404);
    }
    expect(rowOf(await api<AgentBudgetsResponse>('/models/budget/agents'), 'cfo')?.version).toBe(0);
  });

  it('prima versione con l’autore e audit agent_budget_changed con il motivo; avviso se oltre il tetto generale', async () => {
    await api<ModelBudgetResponse>('/models/budget', {
      method: 'PUT',
      body: { expectedVersion: 0, monthlyLimitEur: '100', dailyLimitEur: '50', perCallLimitEur: '10', usdEurRate: '0.92', alertThresholds: [], reason: 'Tetto generale' },
    });
    const reply = await put('cfo', { monthlyLimitEur: '150' });
    expect(reply.status).toBe(200);
    expect(reply.body.generalMonthlyLimitEur).toBe('100.00');
    expect(rowOf(reply, 'cfo')).toMatchObject({
      version: 1,
      limitEur: '150.00',
      remainingEur: '150.0000',
      percent: 0,
      aboveGeneral: true,
      current: { version: 1, agentKey: 'cfo', monthlyLimitEur: '150.00', reason: 'Primo tetto dell’agente', createdBy: h.userA },
    });
    const events = await api<ListResponse<AuditEventResponse>>('/audit-events?kind=agent_budget_changed');
    expect(events.body.items).toHaveLength(1);
    const [row] = await h.db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.organizationId, h.organizationA), eq(schema.auditEvents.kind, 'agent_budget_changed')));
    expect(row).toMatchObject({ actorKind: 'owner', actorUserId: h.userA, reason: 'Primo tetto dell’agente' });
    expect(row?.details).toMatchObject({ agentKey: 'cfo', version: 1, before: null, after: { monthlyLimitEur: '150.00' } });
  });

  it('versione sbagliata ⇒ 409 AGENT_BUDGET_VERSION_CONFLICT su expectedVersion; in corsa una sola vince', async () => {
    const stale = await put('cfo', { expectedVersion: 0, monthlyLimitEur: '10' });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'AGENT_BUDGET_VERSION_CONFLICT', field: 'expectedVersion', currentVersion: 1 });
    const replies = await Promise.all([
      put('cfo', { expectedVersion: 1, monthlyLimitEur: '30', reason: 'A' }),
      put('cfo', { expectedVersion: 1, monthlyLimitEur: '40', reason: 'B' }),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    // un altro agente ha la sua fila
    expect((await put('cmo', { expectedVersion: 0, monthlyLimitEur: '5' })).status).toBe(200);
  });

  it('nessun tetto proprio (null); storia a pagine; un’altra azienda non vede né tocca nulla', async () => {
    const removed = await put('cfo', { expectedVersion: 2, monthlyLimitEur: null, reason: 'Resta solo il generale' });
    expect(removed.status).toBe(200);
    expect(rowOf(removed, 'cfo')).toMatchObject({ version: 3, limitEur: null, remainingEur: null, percent: null, blocked: false });
    const first = await api<ListResponse<AgentBudgetVersionResponse>>('/models/budget/agents/cfo/versions?limit=1');
    expect(first.body).toMatchObject({ total: 3, limit: 1, offset: 0 });
    expect(first.body.items.map((v) => [v.version, v.monthlyLimitEur])).toEqual([[3, null]]);
    expect((await api('/models/budget/agents/cfo/versions?limit=1001')).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'limit' });
    expect((await api<ListResponse<AgentBudgetVersionResponse>>('/models/budget/agents/cfo/versions', { session: h.sessionB })).body.total).toBe(0);
    const b = await api<AgentBudgetsResponse>('/models/budget/agents', { session: h.sessionB });
    expect(b.body.agents.every((row) => row.version === 0 && row.limitEur === null)).toBe(true);
    // B scrive la sua versione 1 senza toccare A
    expect((await put('cfo', { expectedVersion: 0 }, h.sessionB)).status).toBe(200);
    expect(rowOf(await api<AgentBudgetsResponse>('/models/budget/agents'), 'cfo')?.version).toBe(3);
  });

  it('speso e prenotato dell’agente; tetto zero ⇒ fermo; verifica preliminare BUDGET_AGENT_MONTH_EXCEEDED; riepilogo', async () => {
    const entry = await api<ModelCatalogEntryResponse>('/models/catalog', {
      method: 'POST',
      body: {
        key: 'opus-cto',
        label: 'Opus per il CTO',
        route: 'anthropic_api',
        modelId: 'claude-opus-5-5',
        routeConfig: {},
        retention: 'standard',
        dpa: true,
        inputPricePerMTok: '3',
        outputPricePerMTok: '15',
        priceCurrency: 'USD',
        pricesAsOf: '2026-11-17',
        capabilities: { structuredOutput: true, maxContextTokens: 200000 },
      },
    });
    expect(entry.status).toBe(201);
    const ctoTasks = ['cto.initiative_review', 'cto.offer_estimate', 'cto.task_update'];
    const assigned = await api<ModelAssignmentUpdateResponse>('/models/assignments/cto', {
      method: 'PUT',
      body: {
        primaryEntryId: entry.body.id,
        fallbackEntryId: null,
        effort: 'high',
        expectedVersion: 0,
        force: { reason: 'Prova del tetto dell’agente', violations: ctoTasks.map((taskKey) => ({ taskKey, entryId: entry.body.id, role: 'primary' })) },
      },
    });
    expect(assigned.status).toBe(200);
    const [agent] = await h.db.select().from(schema.agents).where(and(eq(schema.agents.organizationId, h.organizationA), eq(schema.agents.key, 'cto')));
    const general = (await api<ModelBudgetResponse>('/models/budget')).body.current;
    if (!general || !agent) throw new Error('dati mancanti');
    await put('cto', { expectedVersion: 0, monthlyLimitEur: '10' });
    const start = (instant: string, reservedEur: string) =>
      recordStartedModelCall(h.db, {
        organizationId: h.organizationA,
        agentKey: 'cto',
        taskKey: 'cto.system_report',
        target: {
          agentId: agent.id,
          dataClass: 'internal',
          assignmentId: assigned.body.assignment.current?.id as string,
          entryId: entry.body.id,
          route: 'anthropic_api',
          modelId: 'claude-opus-5-5',
          region: 'us',
          overrideId: null,
          attempt: 1,
        },
        now: new Date(instant),
        reservation: { budgetVersionId: general.id, reservedEur },
      });
    const closed = await start('2026-11-12T10:00:00.000Z', '7.00');
    await finishModelCall(h.db, {
      organizationId: h.organizationA,
      callId: closed,
      startedAt: new Date('2026-11-12T10:00:00.000Z'),
      finishedAt: new Date('2026-11-12T10:00:05.000Z'),
      outcome: { status: 'failed', errorCode: 'TIMEOUT', usage: null },
      costEur: '7.0000',
    });
    await start('2026-11-13T07:00:00.000Z', '1.50');
    const state = await api<AgentBudgetsResponse>('/models/budget/agents');
    expect(rowOf(state, 'cto')).toMatchObject({
      spentEur: '7.0000',
      reservedEur: '1.5000',
      committedEur: '8.5000',
      remainingEur: '1.5000',
      percent: 85,
      crossedThresholds: [80],
      blocked: false,
    });
    // Il residuo dell'agente regge ancora il rapporto tecnico; con il tetto a zero no.
    const open = await api<AgentReportPreflightResponse>('/agent-reports/preflight?taskKey=cto.system_report');
    expect(open.body.blockers).not.toContain('BUDGET_AGENT_MONTH_EXCEEDED');
    expect(open.body.budget).toMatchObject({ agentLimitEur: '10.0000', agentRemainingEur: '1.5000' });
    await put('cto', { expectedVersion: 1, monthlyLimitEur: '0', reason: 'Fermo' });
    expect(rowOf(await api<AgentBudgetsResponse>('/models/budget/agents'), 'cto')).toMatchObject({ limitEur: '0.00', percent: null, blocked: true });
    const stopped = await api<AgentReportPreflightResponse>('/agent-reports/preflight?taskKey=cto.system_report');
    expect(stopped.body.blockers).toContain('BUDGET_AGENT_MONTH_EXCEEDED');
    expect(stopped.body.canStart).toBe(false);
    // un altro agente senza tetto proprio non è toccato
    const other = await api<AgentReportPreflightResponse>('/agent-reports/preflight?taskKey=ceo.briefing');
    expect(other.body.blockers).not.toContain('BUDGET_AGENT_MONTH_EXCEEDED');
    expect(other.body.budget).not.toHaveProperty('agentLimitEur');
    const summary = await api<ModelSummaryResponse>('/models/summary');
    expect(summary.body.budget.agentBudgets).toEqual([
      { agentKey: 'cmo', limitEur: '5.00', percent: 0, blocked: false },
      { agentKey: 'cto', limitEur: '0.00', percent: null, blocked: true },
    ]);
  });
});
