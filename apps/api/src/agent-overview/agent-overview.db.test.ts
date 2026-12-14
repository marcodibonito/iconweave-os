import {
  type AgentBudgetsResponse,
  type AgentOverviewResponse,
  agentOverviewResponseSchema,
  type AgentTaskResponse,
  type AgentTaskSummaryResponse,
  type DelegationsResponse,
  type ListResponse,
  type AgentResponse,
} from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Organigramma degli agenti via HTTP (puntata 89), su PostgreSQL reale: sessione richiesta, azienda dalla sessione, forma
// chiusa, numeri uguali a quelli delle pagine esistenti (riepilogo dei compiti, spesa per agente, deleghe), la rotta non
// toglie `GET /agents`, la lettura non scrive nulla (nemmeno l'audit) e i testi dei compiti non escono.

let h: Harness;
let api: Api;
const NOW = '2026-12-07T09:00:00.000Z';
const TITLE = 'Titolo riservato della squadra';

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  await h.setNow(NOW);
});
afterAll(async () => {
  await h?.close();
});

const overview = async (session?: string) => {
  const reply = await api<AgentOverviewResponse>('/agents/overview', session ? { session } : {});
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return agentOverviewResponseSchema.parse(reply.body);
};
const createTask = async (body: Record<string, unknown>, session?: string) => {
  const reply = await api<AgentTaskResponse>('/tasks', { body: { title: TITLE, description: 'Descrizione riservata', ...body }, ...(session ? { session } : {}) });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
};
const countRows = async (table: string) => {
  const rows = await h.db.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(table)}`);
  return Number(rows[0]?.n ?? 0);
};

describe('GET /agents/overview', () => {
  it('senza sessione ⇒ 401', async () => {
    const reply = await api('/agents/overview', { session: null });
    expect(reply.status).toBe(401);
  });

  it('cinque agenti, legami, forma chiusa; `GET /agents` resta com’era', async () => {
    const body = await overview();
    expect(body.agents.map((a) => a.agentKey)).toEqual(['ceo', 'cfo', 'cmo', 'cto', 'rnd']);
    expect(body.agents[0]?.role).toBe('coordinator');
    expect(body.links.map((l) => l.to)).toEqual(['cfo', 'cmo', 'cto', 'rnd']);
    expect(body.thresholds).toEqual({ messageWaitingHours: 24, budgetNearPercent: 80 });
    expect(body.now).toBe(NOW);
    const agents = await api<ListResponse<AgentResponse>>('/agents');
    expect(agents.status).toBe(200);
    expect(agents.body.items.length).toBeGreaterThanOrEqual(5);
  });

  it('numeri uguali alle pagine esistenti, azienda dalla sessione, nessuna scrittura, nessun testo', async () => {
    const parent = await createTask({ agentKey: 'ceo' });
    const child = await createTask({ agentKey: 'cfo', parentTaskId: parent.id });
    await createTask({ agentKey: 'cto', parentTaskId: parent.id });
    const blocked = await createTask({ agentKey: 'cmo' });
    const moved = await api(`/tasks/${blocked.id}/transitions`, { body: { to: 'blocked', expectedVersion: blocked.version, reason: 'In attesa' } });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const note = await api(`/tasks/${child.id}/notes`, { body: { body: 'Messaggio riservato', expectsAnswer: true } });
    expect(note.status, JSON.stringify(note.body)).toBe(201);
    const budget = await api('/models/budget/agents/cmo', { method: 'PUT', body: { expectedVersion: 0, monthlyLimitEur: '0', reason: 'Fermo' } });
    expect(budget.status, JSON.stringify(budget.body)).toBe(200);
    // Nell'altra azienda un compito del R&D: non deve comparire qui.
    await createTask({ agentKey: 'rnd' }, h.sessionB);

    const audit = await countRows('audit_events');
    const tasks = await countRows('agent_tasks');
    const body = await overview();
    const again = await overview();
    expect(again).toEqual(body);
    expect(await countRows('audit_events')).toBe(audit);
    expect(await countRows('agent_tasks')).toBe(tasks);

    const agent = (key: string) => body.agents.find((a) => a.agentKey === key) as AgentOverviewResponse['agents'][number];
    expect(agent('ceo').subtasks.openChildrenByAgent).toMatchObject({ cfo: 1, cto: 1 });
    expect(body.links.map((l) => [l.to, l.openSubtasks])).toEqual([
      ['cfo', 1],
      ['cmo', 0],
      ['cto', 1],
      ['rnd', 0],
    ]);
    expect(agent('cmo').tasks.byStatus.blocked).toBe(1);
    expect(agent('cmo').signals).toEqual(['NO_MODEL', 'BUDGET_STOPPED', 'TASKS_BLOCKED']);
    expect(agent('rnd').tasks.notFinal).toBe(0);

    // Riepilogo dei compiti (voce «Compiti» e Home).
    const summary = (await api<AgentTaskSummaryResponse>('/tasks/summary')).body;
    expect(agent('ceo').proposalsToDecide).toBe(summary.proposed);
    expect(body.agents.reduce((sum, a) => sum + a.messages.waiting, 0)).toBe(summary.waitingMessages);
    expect(body.agents.reduce((sum, a) => sum + a.messages.waitingOverThreshold, 0)).toBe(summary.waitingMessagesOverdue);
    // Spesa per agente (`/impostazioni/modelli/spesa`).
    const budgets = (await api<AgentBudgetsResponse>('/models/budget/agents')).body;
    expect(body.month).toBe(budgets.month);
    expect(body.generalMonthlyLimitEur).toBe(budgets.generalMonthlyLimitEur);
    for (const row of budgets.agents) {
      expect(agent(row.agentKey).budget).toEqual({
        limitEur: row.limitEur,
        spentEur: row.spentEur,
        reservedEur: row.reservedEur,
        committedEur: row.committedEur,
        remainingEur: row.remainingEur,
        percent: row.percent,
        crossedThresholds: row.crossedThresholds,
        blocked: row.blocked,
      });
    }
    // Deleghe (`/impostazioni/deleghe`): nessuna concessa, nessuna nell'organigramma.
    const delegations = (await api<DelegationsResponse>('/delegations')).body;
    expect(delegations.delegations).toEqual([]);
    expect(body.agents.every((a) => a.delegations.length === 0)).toBe(true);
    expect(body.emergencyStop).toBe(delegations.emergencyStop);

    const text = JSON.stringify(body);
    for (const secret of [TITLE, 'Descrizione riservata', 'Messaggio riservato', 'In attesa', 'Fermo', 'Proprietario A', 'a@example.test']) {
      expect(text).not.toContain(secret);
    }

    // L'altra azienda vede i suoi numeri.
    const other = await overview(h.sessionB);
    expect(other.agents.find((a) => a.agentKey === 'rnd')?.tasks.byStatus.open).toBe(1);
    expect(other.agents.find((a) => a.agentKey === 'cmo')?.budget.limitEur).toBeNull();
    expect(other.links.every((l) => l.openSubtasks === 0)).toBe(true);
  });
});
