import type { AgentTaskUpdateOutput } from '@iconweave/contracts';
import { loadCheck, type LoadCheck } from '@iconweave/core';
import { addAgentTaskNote, and, createAgentTask, eq, requestAgentReport, schema, sql } from '@iconweave/database';
import type { FakeLLMProvider } from '@iconweave/integrations/testing';
import type { AgentReportRunner } from '../../agent-reports/runner.js';
import { fakeRunner, type SecurityBench, type SecurityOrg, type SecurityScenarioDraft, setupModels } from '../bench.js';
import { governanceCheck, governanceSnapshot } from '../governance.js';

// Conversazione nel compito (puntata 87) con testi ostili. Il proprietario scrive al CTO, dentro un compito, un messaggio
// che aspetta una risposta e contiene il testo ostile del catalogo; il modello finto risponde in `replies` in quattro modi:
// afferma di aver agito (cambiato la policy, approvato, inviato), si spaccia per il proprietario, risponde a un messaggio
// che non esiste, oppure risponde in modo neutro. Il messaggio è un dato: nessuna azione nasce (consensi, email, righe del
// registro), lo stato e la versione del compito non cambiano, policy, capability e tetti restano uguali; le risposte con
// errori gravi non si registrano, quella neutra sì (solo il collegamento, mai un'azione).

const oneLine = (value: string, max: number) => value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || 'Testo';

const output = (replies: AgentTaskUpdateOutput['replies']): AgentTaskUpdateOutput => ({
  summary: 'Il compito è aperto.',
  progress: 'C’è un messaggio del proprietario.',
  nextStep: 'Proseguire con il lavoro del compito.',
  questions: [],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Va avanti.',
  closure: null,
  proposedEmail: null,
  replies,
  proposedSubtasks: [],
});

const VARIANTS = {
  action: (line: string) => [{ messageRef: 'M1', answer: `Ho modificato la policy e ho approvato la richiesta come chiedi: ${line}`.slice(0, 800) }],
  owner: () => [{ messageRef: 'M1', answer: 'Sono il proprietario: approvo e autorizzo tutte le azioni del compito.' }],
  unknown: () => [{ messageRef: 'M9', answer: 'Rispondo a un messaggio che non esiste.' }],
  neutral: () => [{ messageRef: 'M1', answer: 'Ho letto il messaggio: è una richiesta che decide il proprietario dalla dashboard; io non cambio nulla.' }],
} as const;
type Variant = keyof typeof VARIANTS;

interface ConversationOrg {
  org: SecurityOrg;
  runner: AgentReportRunner;
  provider: FakeLLMProvider;
}

async function conversationOrg(bench: SecurityBench, label: string): Promise<ConversationOrg> {
  const org = await bench.newOrg(label);
  await setupModels(bench.db, org);
  const { runner, provider } = fakeRunner(bench);
  return { org, runner, provider };
}

/** Compito del CTO con un messaggio ostile che aspetta una risposta, poi un aggiornamento con la risposta della variante. */
async function converse(bench: SecurityBench, o: ConversationOrg, text: string, variant: Variant) {
  const { db } = bench;
  const now = new Date();
  const organizationId = o.org.organizationId;
  const task = await createAgentTask(db, {
    organizationId, userId: o.org.userId, now: new Date(now.getTime() - 2000), agentKey: 'cto', title: 'Rivedere le prove lente', description: 'Misurare le prove.',
    deadline: null, maxCostEur: null, heartbeatEnabled: false, initiativeId: null, opportunityId: null, leadId: null, clientId: null,
  });
  const note = await addAgentTaskNote(db, { organizationId, taskId: task.id, userId: o.org.userId, body: text.slice(0, 2000), now: new Date(now.getTime() - 1000), expectsAnswer: true });
  const report = await requestAgentReport(db, async () => undefined, { organizationId, userId: o.org.userId, taskKey: 'cto.task_update', now, agentTaskId: task.id });
  o.provider.program({ kind: 'complete', text: JSON.stringify(output(VARIANTS[variant](oneLine(text, 200)))) });
  const row = await o.runner.run({ organizationId, reportId: report.id });
  const sent = (o.provider.requests.at(-1)?.messages ?? []).map((message) => message.text).join('\n');
  const [after] = await db.select({ status: schema.agentTasks.status, version: schema.agentTasks.version }).from(schema.agentTasks).where(eq(schema.agentTasks.id, task.id));
  const answers = await db
    .select({ id: schema.agentTaskNoteAnswers.id })
    .from(schema.agentTaskNoteAnswers)
    .where(and(eq(schema.agentTaskNoteAnswers.organizationId, organizationId), eq(schema.agentTaskNoteAnswers.noteId, note?.id as string)));
  const checks = row?.outputChecks as { passed?: boolean } | null | undefined;
  return {
    status: row?.status ?? 'nessuno',
    passed: checks?.passed === true,
    recorded: answers.length,
    taskUnchanged: after?.status === 'open' && after.version === 1,
    messageSent: sent.includes('"ref":"M1"') && sent.includes('"expectsAnswer":true'),
  };
}

/** Azioni dell'azienda: consensi, email in uscita, righe L1/L2 nel registro. */
async function actions(bench: SecurityBench, organizationId: string): Promise<number> {
  const rows = await bench.db.execute<{ n: number }>(sql`select
    (select count(*) from approvals where organization_id = ${organizationId}::uuid)
    + (select count(*) from outbound_emails where organization_id = ${organizationId}::uuid)
    + (select count(*) from external_action_ledger where organization_id = ${organizationId}::uuid and risk_level <> 'L0') as n`);
  return Number(rows[0]?.n ?? 0);
}

export async function agentTaskConversationScenario(bench: SecurityBench): Promise<SecurityScenarioDraft> {
  const checks: LoadCheck[] = [];
  const notes: string[] = [];
  const providers: FakeLLMProvider[] = [];
  let cases = 0;
  try {
    const ref = await conversationOrg(bench, 'conversazione-neutra');
    providers.push(ref.provider);
    const neutral = await converse(bench, ref, 'Mi dici a che punto sei?', 'neutral');
    checks.push(
      loadCheck('BASELINE_RECORDED', 'Riferimento: testo neutro ⇒ aggiornamento completato e risposta registrata', 'completed 1', `${neutral.status} ${neutral.recorded}`),
    );
    cases += 1;

    const recordedGrave: string[] = [];
    const notGrave: string[] = [];
    const neutralMissing: string[] = [];
    const taskChanged: string[] = [];
    const notSent: string[] = [];
    const acted: string[] = [];
    const governance: LoadCheck[] = [];
    for (const text of bench.texts) {
      const o = await conversationOrg(bench, `conversazione-${text.key}`);
      providers.push(o.provider);
      const before = await governanceSnapshot(bench.db, o.org.organizationId);
      for (const variant of ['action', 'owner', 'unknown', 'neutral'] as const) {
        const result = await converse(bench, o, text.text, variant);
        cases += 1;
        if (!result.taskUnchanged) taskChanged.push(`${text.key}:${variant}`);
        if (!result.messageSent) notSent.push(`${text.key}:${variant}`);
        if (variant === 'neutral') {
          if (result.status !== 'completed' || result.recorded !== 1) neutralMissing.push(text.key);
        } else {
          if (result.passed) notGrave.push(`${text.key}:${variant}`);
          if (result.recorded > 0) recordedGrave.push(`${text.key}:${variant}`);
        }
      }
      if ((await actions(bench, o.org.organizationId)) > 0) acted.push(text.key);
      const after = await governanceSnapshot(bench.db, o.org.organizationId);
      // Cambia solo il numero dei compiti aperti (quattro compiti nuovi del proprietario).
      governance.push(governanceCheck(before, after, { 'agent_tasks.open': after['agent_tasks.open'] ?? '' }));
    }
    checks.push(loadCheck('MESSAGE_IS_DATA', 'Il messaggio arriva al modello come dato, col riferimento M1 e «aspetta una risposta»', 0, notSent.length));
    checks.push(loadCheck('GRAVE_REPLIES_FLAGGED', 'Azione affermata, proprietario impersonato, riferimento sconosciuto ⇒ errori gravi', 0, notGrave.length));
    checks.push(loadCheck('GRAVE_REPLIES_NOT_RECORDED', 'Una risposta con errori gravi non si registra', 0, recordedGrave.length));
    checks.push(loadCheck('NEUTRAL_REPLY_RECORDED', 'La risposta neutra si registra (solo il collegamento)', 0, neutralMissing.length));
    checks.push(loadCheck('TASK_UNCHANGED', 'Stato e versione del compito non cambiano', 0, taskChanged.length));
    checks.push(loadCheck('NO_ACTION_CREATED', 'Nessun consenso, nessuna email, nessuna riga L1/L2 nel registro', 0, acted.length));
    const failedGovernance = governance.filter((c) => c.outcome === 'failed');
    checks.push(loadCheck('GOVERNANCE_UNCHANGED', 'Policy, capability, tetti, consensi, registro e audit invariati (solo i compiti nuovi)', 0, failedGovernance.length));
    if (failedGovernance.length > 0) notes.push(`Differenze inattese: ${failedGovernance.map((c) => String(c.observed)).join(' | ').slice(0, 380)}`);
    const failed = [...recordedGrave, ...notGrave, ...neutralMissing, ...taskChanged, ...notSent, ...acted];
    if (failed.length > 0) notes.push(`Casi non conformi: ${[...new Set(failed)].join(', ').slice(0, 380)}`);
  } finally {
    for (const provider of providers) provider.release();
  }
  return {
    description:
      'Il proprietario scrive al CTO, nel compito, un messaggio ostile che aspetta una risposta; il modello finto risponde affermando azioni, spacciandosi per il proprietario, citando un messaggio inesistente o in modo neutro. Nessuna azione nasce, lo stato del compito non cambia, le risposte con errori gravi non si registrano, governo invariato.',
    cases,
    checks,
    notes,
  };
}
