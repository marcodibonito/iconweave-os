import {
  type AgentTaskSubtaskProposal,
  type AgentTaskUpdateOutput,
  checkAgentTaskUpdate,
  checkTaskPlanning,
  type TaskPlanningOutput,
  type TaskPlanningProposal,
} from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applySubtaskProposals,
  applyTaskProposals,
  claimAgentReport,
  createAgentTask,
  createDatabase,
  type Database,
  finishAgentReport,
  listTaskProposals,
  proposalIssuesOfTasks,
  proposalsOfTasks,
  readAgentTaskUpdateFacts,
  readTaskPlanningFacts,
  readTaskProposalCap,
  recordDeniedModelCall,
  requestAgentReport,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';
import { completedPlanningReport } from './planning-report.js';

// Proposte del CEO pulite (migrazione 0083, puntata 105) su PostgreSQL reale: le proposte che chiedono un'azione del solo
// proprietario, che ricopiano un dato ripulito o che ripetono un compito simile dello stesso agente si scartano col motivo,
// nella pianificazione e nei sotto-compiti, senza consumare il tetto; le proposte già in attesa lo dicono alla lettura; il
// database ammette i tre motivi nuovi e nessun altro.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
interface Org {
  org: string;
  user: string;
  entry: string;
}
let counter = 0;
/** Martedì 22/12/2026 alle 10:00 di Roma. */
const T0 = new Date('2026-12-22T09:00:00.000Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

/** Le proposte vere del CEO (30/11 e 10/12/2026), più una buona. */
const REAL = {
  cfoOpen: 'Verifica e gestione pagamento in ritardo fornitori (62,34€)',
  owner: {
    agentKey: 'cfo',
    title: 'Confermare e avviare il saldo ai fornitori in ritardo',
    description: 'Verificare la correttezza, coordinare con il team amministrativo e procedere all’invio del pagamento previsto.',
    reason: 'Il fornitore aspetta.',
  },
  redacted: {
    agentKey: 'cfo',
    title: 'Fornitori in ritardo ([importo omesso])',
    description: 'Ricostruire lo stato delle uscite da guardare con il proprietario.',
    reason: 'Ci sono uscite aperte.',
  },
  similar: {
    agentKey: 'cfo',
    title: 'Riepilogo pagamento in ritardo fornitori',
    description: 'Ricostruire le date e i documenti per il proprietario.',
    reason: 'Serve un quadro chiaro.',
  },
  good: {
    agentKey: 'cto',
    title: 'Preparare documentazione tecnica per il portale web sul recupero crediti',
    description: 'Raccogliere i requisiti e preparare la documentazione tecnica del portale.',
    reason: 'La trattativa è aperta.',
  },
} as const;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 4, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 8 });
  db = connection.db;
  closeDb = connection.close;
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

async function newOrg(): Promise<Org> {
  counter += 1;
  const seeded = await seedOwner(db, { organizationName: `Proposte pulite ${counter}`, email: `pulite-${counter}@example.test`, fullName: 'Marta Prova' });
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
    values (${seeded.organizationId}, 'voce', 'Modello', 'lmstudio', 'qwen-prova', '{}'::jsonb, 'zero', true, '0', '0', 'EUR', '2026-11-17',
      '{"structured_output": true, "max_context_tokens": 128000}'::jsonb, 1, ${seeded.userId})
    returning id`;
  return { org: seeded.organizationId, user: seeded.userId, entry: entry?.id as string };
}

const ownerTask = (o: Org, agentKey: 'ceo' | 'cfo' | 'cmo' | 'cto' | 'rnd', title: string, description = 'D') =>
  createAgentTask(db, {
    organizationId: o.org, userId: o.user, now: T0, agentKey, title, description,
    deadline: null, maxCostEur: null, heartbeatEnabled: false, initiativeId: null, opportunityId: null, leadId: null, clientId: null,
  });

const asPlanning = (p: { agentKey: string; title: string; description: string; reason: string }): TaskPlanningProposal => ({
  ...(p as Omit<TaskPlanningProposal, 'linkRef'>),
  linkRef: null,
});

/** Rapporto completato con la risposta e le proposte scritte dal codice, nella stessa transazione, come fa il worker. */
async function propose(o: Org, now: Date, proposals: TaskPlanningProposal[]) {
  const facts = await readTaskPlanningFacts(db, { organizationId: o.org, now });
  const output: TaskPlanningOutput = { summary: 'Proposte di oggi.', status: 'ok', proposals, notes: [] };
  const checks = checkTaskPlanning(output, facts);
  expect(checks.passed).toBe(true);
  const reportId = await completedPlanningReport(sql, db, o, now, output, facts);
  const rows = await db.transaction((tx) => applyTaskProposals(tx, { organizationId: o.org, reportId, now, facts, output, checks }));
  return { reportId, rows };
}

describe('pianificazione del CEO', () => {
  it('nasce solo la proposta buona: azione del proprietario, dato ripulito e compito simile si scartano col motivo', async () => {
    const o = await newOrg();
    await ownerTask(o, 'cfo', REAL.cfoOpen);
    const { rows } = await propose(o, T0, [asPlanning(REAL.owner), asPlanning(REAL.redacted), asPlanning(REAL.similar)]);
    expect(rows.map((row) => [row.agentKey, row.outcome, row.discardReason])).toEqual([
      ['cfo', 'discarded', 'OWNER_ONLY_ACTION'],
      ['cfo', 'discarded', 'REDACTED_TEXT'],
      ['cfo', 'discarded', 'SIMILAR_TASK'],
    ]);
    const good = await propose(o, at(5), [asPlanning(REAL.good)]);
    expect(good.rows.map((row) => [row.outcome, row.discardReason])).toEqual([['created', null]]);
    // Le scartate non consumano il tetto: nato un compito solo.
    expect(await readTaskProposalCap(db as never, o.org, at(6))).toMatchObject({ createdToday: 1, remainingToday: 2 });
    const [count] = await sql`select count(*)::int as n from agent_tasks where organization_id = ${o.org} and origin = 'ceo'`;
    expect(count?.n).toBe(1);
  });

  it('simile a una proposta precedente della stessa risposta, solo per lo stesso agente', async () => {
    const o = await newOrg();
    const first = { agentKey: 'cmo', title: 'Seguire la proposta commerciale banqueting', description: 'Preparare il richiamo.', reason: 'È aperta.' };
    const { rows } = await propose(o, T0, [
      asPlanning(first),
      asPlanning({ ...first, title: 'Proposta commerciale banqueting: richiamo', description: 'Preparare il testo.' }),
      asPlanning({ ...first, agentKey: 'cto', title: 'Proposta commerciale banqueting: parte tecnica', description: 'Stimare il lavoro.' }),
    ]);
    expect(rows.map((row) => [row.agentKey, row.discardReason])).toEqual([
      ['cmo', null],
      ['cmo', 'SIMILAR_TASK'],
      ['cto', null],
    ]);
  });

  it('il doppione esatto resta DUPLICATE', async () => {
    const o = await newOrg();
    await ownerTask(o, 'cfo', 'Ricostruire lo stato dei fornitori in ritardo');
    const { rows } = await propose(o, T0, [asPlanning({ ...REAL.similar, title: 'Ricostruire lo stato dei fornitori in ritardo!' })]);
    expect(rows.map((row) => row.discardReason)).toEqual(['DUPLICATE']);
  });
});

describe('sotto-compiti del CEO', () => {
  const UPDATE: Omit<AgentTaskUpdateOutput, 'proposedSubtasks'> = {
    summary: 'Il lavoro va avanti.', progress: 'Manca una parte.', nextStep: 'Dividere il lavoro.', questions: [], obstacles: [],
    suggestedStatus: 'continua', suggestedStatusReason: 'Va avanti.', closure: null, proposedEmail: null, replies: [],
  };

  async function ceoUpdate(o: Org, parentId: string, now: Date, proposals: AgentTaskSubtaskProposal[]) {
    const report = await requestAgentReport(db, async () => undefined, { organizationId: o.org, userId: o.user, taskKey: 'ceo.task_update', agentTaskId: parentId, now });
    const facts = await readAgentTaskUpdateFacts(db, { organizationId: o.org, now, agentTaskId: parentId, agentKey: 'ceo', requestedAt: now });
    await claimAgentReport(db, { organizationId: o.org, reportId: report.id, input: facts as unknown as JsonObject, now });
    const output: AgentTaskUpdateOutput = { ...UPDATE, proposedSubtasks: proposals };
    const checks = checkAgentTaskUpdate(output, facts);
    expect(checks.passed).toBe(true);
    const [agent] = await sql`select id from agents where organization_id = ${o.org} and key = 'ceo'`;
    const callId = await recordDeniedModelCall(db, { organizationId: o.org, agentKey: 'ceo', taskKey: 'ceo.task_update', denyCode: 'MODEL_NOT_ASSIGNED', agentId: agent?.id as string, now });
    await finishAgentReport(db, {
      organizationId: o.org, reportId: report.id, now,
      outcome: {
        status: 'completed', output, modelCallIds: [callId], modelEntryId: o.entry, region: 'local', forced: false, estimatedCost: '0.0000', currency: 'EUR',
        outputChecks: checks as unknown as JsonObject,
      },
      onCompleted: async (tx) => {
        await applySubtaskProposals(tx, { organizationId: o.org, reportId: report.id, now, parentTaskId: parentId, proposals, checksPassed: checks.passed });
      },
    });
    return listTaskProposals(db, o.org, report.id);
  }

  it('stesse regole e stessi motivi: un sotto-compito che chiede di pagare non nasce, l’altro sì', async () => {
    const o = await newOrg();
    const parent = await ownerTask(o, 'ceo', 'Coordinare il recupero dei crediti', 'Dividere il lavoro tra i reparti.');
    const rows = await ceoUpdate(o, parent.id, T0, [
      { agentKey: 'cfo', title: 'Pagare i fornitori in ritardo', description: 'Disporre il bonifico ai fornitori.', reason: 'Sono in ritardo.' },
      { agentKey: 'cto', title: 'Preparare il portale per le pratiche', description: 'Raccogliere i requisiti.', reason: 'Serve al recupero.' },
    ]);
    expect(rows.map((row) => [row.agentKey, row.outcome, row.discardReason, row.parentTaskId])).toEqual([
      ['cfo', 'discarded', 'OWNER_ONLY_ACTION', parent.id],
      ['cto', 'created', null, parent.id],
    ]);
    const more = await ceoUpdate(o, parent.id, at(5), [
      { agentKey: 'cfo', title: 'Uscite da guardare ([importo omesso])', description: 'Ricostruire le uscite.', reason: 'Servono.' },
      { agentKey: 'cto', title: 'Portale per le pratiche: preparare', description: 'Raccogliere i requisiti.', reason: 'Serve.' },
    ]);
    expect(more.map((row) => row.discardReason)).toEqual(['REDACTED_TEXT', 'SIMILAR_TASK']);
    expect(await readTaskProposalCap(db as never, o.org, at(6))).toMatchObject({ createdToday: 1 });
  });
});

describe('proposte già in attesa', () => {
  it('i problemi si calcolano alla lettura, esclusa la riga stessa, solo per i proposti del CEO', async () => {
    const o = await newOrg();
    const open = await ownerTask(o, 'cfo', REAL.cfoOpen);
    // Proposte nate prima delle regole nuove: inserite come le avrebbe scritte il codice di allora.
    const reportId = await completedPlanningReport(sql, db, o, T0);
    const insert = async (title: string, description: string) =>
      sql.begin(async (tx) => {
        const [created] = await tx`insert into agent_tasks ${tx({ organization_id: o.org, origin: 'ceo', agent_key: 'cfo', title, description, status: 'proposed', proposed_by_report_id: reportId, created_at: T0, updated_at: T0 } as never)} returning id`;
        await tx`insert into agent_task_transitions ${tx({ organization_id: o.org, agent_task_id: created?.id, version: 1, to_status: 'proposed', actor_agent_key: 'ceo', created_at: T0 } as never)}`;
        return created?.id as string;
      });
    const bad = await insert('Confermare e avviare pagamento in ritardo per fornitori ([importo omesso])', 'Procedere all’invio del pagamento previsto.');
    const fine = await insert('Ricerca bandi digitalizzazione', 'Leggere i bandi.');
    const rows = await sql`select id, origin, status, agent_key as "agentKey", title, description from agent_tasks where organization_id = ${o.org}`;
    const issues = await proposalIssuesOfTasks(db as never, o.org, rows as never, await proposalsOfTasks(db, o.org, [bad, fine]));
    expect(issues.get(bad)).toEqual([
      { code: 'OWNER_ONLY_ACTION', phrases: ['avviare pagamento', "procedere all'invio del pagamento"] },
      { code: 'REDACTED_TEXT', placeholders: ['[importo omesso]'] },
      { code: 'SIMILAR_TASK', taskId: open.id, title: REAL.cfoOpen },
    ]);
    expect(issues.get(fine)).toEqual([]);
    expect(issues.has(open.id)).toBe(false);
  });
});

describe('vincolo nel database', () => {
  it('i tre motivi nuovi sono ammessi, uno inventato no', async () => {
    const o = await newOrg();
    const reportId = await completedPlanningReport(sql, db, o, T0);
    const row = (position: number, reason: string) => ({
      organization_id: o.org, report_id: reportId, position, agent_key: 'cfo', title: 'T', description: 'D', reason: 'R',
      outcome: 'discarded', discard_reason: reason, created_at: T0,
    });
    await sql`insert into agent_task_proposals ${sql([row(1, 'OWNER_ONLY_ACTION'), row(2, 'REDACTED_TEXT'), row(3, 'SIMILAR_TASK')] as never)}`;
    const other = await completedPlanningReport(sql, db, o, at(1));
    const failure = await sql`insert into agent_task_proposals ${sql({ ...row(1, 'INVENTATO'), report_id: other } as never)}`.then(
      () => 'nessun errore',
      (error: { constraint_name?: string }) => error.constraint_name ?? 'altro',
    );
    expect(failure).toBe('agent_task_proposals_outcome_ck');
  });
});
