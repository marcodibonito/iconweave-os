import { checkTaskPlanning, type TaskPlanningOutput } from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import type postgres from 'postgres';
import { type Database, finishModelCall, insertModelBudgetVersion, recordStartedModelCall, requestAgentReport } from '../src/index.js';

// Aiuto delle prove: un rapporto `ceo.task_planning` completato (senza chiamare nessun modello: righe scritte come le
// scriverebbe il worker), da cui possono nascere i compiti proposti dal CEO.

const EMPTY_OUTPUT: TaskPlanningOutput = { summary: 'Niente da proporre.', status: 'ok', proposals: [], notes: [] };
let counter = 0;

export async function completedPlanningReport(
  sql: postgres.Sql,
  db: Database,
  target: { org: string; user: string },
  at: Date,
  output: TaskPlanningOutput = EMPTY_OUTPUT,
  facts: Record<string, unknown> = { schemaVersion: 1 },
): Promise<string> {
  counter += 1;
  const report = await requestAgentReport(db, async () => undefined, { organizationId: target.org, userId: target.user, taskKey: 'ceo.task_planning', now: at });
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
    values (${target.org}, ${`voce-proposte-${counter}`}, 'Modello', 'lmstudio', 'qwen-prova', '{}'::jsonb,
      'zero', true, '0', '0', 'EUR', '2026-11-17', '{"structured_output": true, "max_context_tokens": 128000}'::jsonb, 1, ${target.user})
    returning id`;
  // Tetto di spesa, assegnazione del CEO e una chiamata chiusa (un rapporto completato ne ha almeno una).
  const [budget] = await sql`select id from model_budget_versions where organization_id = ${target.org} order by version desc limit 1`;
  let budgetId = budget?.id as string | undefined;
  if (!budgetId) {
    const row = await insertModelBudgetVersion(db, {
      organizationId: target.org, userId: target.user, version: 1, monthlyLimitEur: '1000.00', dailyLimitEur: '500.00',
      perCallLimitEur: '100.00', usdEurRate: '0.92', alertThresholds: [], reason: 'Tetto di prova', now: new Date(at.getTime() - 86_400_000),
    });
    budgetId = row.id;
  }
  const [agent] = await sql`select id from agents where organization_id = ${target.org} and key = 'ceo'`;
  const [latest] = await sql`select coalesce(max(version), 0)::int as v from model_assignments where organization_id = ${target.org} and agent_id = ${agent?.id as string}`;
  const [assignment] = await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
    values (${target.org}, ${agent?.id as string}, ${(latest?.v as number) + 1}, ${entry?.id as string}, 'medium', ${target.user}) returning id`;
  const callId = await recordStartedModelCall(db, {
    organizationId: target.org,
    agentKey: 'ceo',
    taskKey: 'ceo.task_planning',
    target: {
      agentId: agent?.id as string, dataClass: 'confidential', assignmentId: assignment?.id as string, entryId: entry?.id as string,
      route: 'lmstudio', modelId: 'qwen-prova', region: 'local', overrideId: null, attempt: 1,
    },
    now: at,
    reservation: { budgetVersionId: budgetId, reservedEur: '0.0000' },
  });
  await finishModelCall(db, {
    organizationId: target.org, callId, startedAt: at, finishedAt: new Date(at.getTime() + 100),
    outcome: { status: 'completed', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0000', currency: 'EUR' } },
    costEur: '0.0000',
  });
  await sql`update agent_reports set ${sql({
    status: 'running',
    started_at: at,
    lease_until: new Date(at.getTime() + 3_600_000),
    input: sql.json(facts as never),
    input_hash: payloadHash(facts as never),
  } as never)} where id = ${report.id}`;
  await sql`update agent_reports set ${sql({
    status: 'completed',
    finished_at: at,
    lease_until: null,
    output: sql.json(output as never),
    output_checks: sql.json(checkTaskPlanning(output, facts) as never),
    model_entry_id: entry?.id as string,
    model_call_ids: [callId],
    region: 'local',
    forced: false,
    estimated_cost: '0.0000',
    currency: 'EUR',
  } as never)} where id = ${report.id}`;
  return report.id;
}
