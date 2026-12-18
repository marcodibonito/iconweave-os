import { type AgentTaskErrorCode, type AgentTaskLinkKind, composeAgentTaskAnswers } from '@iconweave/contracts';
import {
  type AgentTaskAgentKey,
  type AgentTaskStatus,
  checkAgentTaskTransition,
  FINAL_AGENT_TASK_STATUSES,
  type HeartbeatInterval,
  type HeartbeatSkipCode,
  OVERDUE_TASK_STATUSES,
  romeDate,
} from '@iconweave/core';
import { and, asc, desc, eq, inArray, isNotNull, lt, type SQL, sql } from 'drizzle-orm';
import {
  agentReports,
  agents,
  agentTaskHeartbeatSkips,
  agentTaskHeartbeatVersions,
  agentTaskNotes,
  agentTasks,
  agentTaskTransitions,
  clients,
  initiatives,
  leads,
  opportunities,
} from './generated/schema.js';
import { readAgentTaskClosures } from './agent-task-closure.js';
import { isReplyableUpdate } from './agent-task-conversation.js';
import { readAgentTaskQuestionTexts, readOpenAgentTaskQuestions } from './agent-task-questions.js';
import type { Database } from './index.js';

// Compiti degli agenti, note e battito (migrazione 0060). Le scritture tengono insieme la riga e la sua storia nella
// stessa transazione (il database rifiuta il commit di un cambio di stato senza la sua riga); ogni modifica è un
// compare-and-set sulla versione letta. Le regole di stato stanno in `agent-task-rules.ts` di core e, di nuovo, nei
// trigger. Solo il proprietario scrive qui: nessun agente cambia lo stato di un compito (autonomia A).

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type AgentTaskRow = typeof agentTasks.$inferSelect;
export type AgentTaskTransitionRow = typeof agentTaskTransitions.$inferSelect;
export type AgentTaskNoteRow = typeof agentTaskNotes.$inferSelect;
export type AgentTaskHeartbeatVersionRow = typeof agentTaskHeartbeatVersions.$inferSelect;
export type AgentTaskHeartbeatSkipRow = typeof agentTaskHeartbeatSkips.$inferSelect;

/** Errori di dominio dei compiti; `field` è il campo della richiesta, se ce n'è uno. */
export class AgentTaskError extends Error {
  constructor(
    readonly code: AgentTaskErrorCode | 'AGENT_TASK_LINK_NOT_FOUND',
    message: string,
    readonly field: string | null = null,
    readonly currentVersion: number | null = null,
  ) {
    super(message);
    this.name = 'AgentTaskError';
  }
}

export interface AgentTaskLinkInput {
  initiativeId: string | null;
  opportunityId: string | null;
  leadId: string | null;
  clientId: string | null;
}

const LINK_TABLES = {
  initiativeId: initiatives,
  opportunityId: opportunities,
  leadId: leads,
  clientId: clients,
} as const;

/** Il collegamento indicato esiste nell'azienda (un'altra azienda non si trova). */
async function checkLink(tx: Executor, organizationId: string, link: AgentTaskLinkInput): Promise<void> {
  for (const field of Object.keys(LINK_TABLES) as (keyof AgentTaskLinkInput)[]) {
    const id = link[field];
    if (id === null) continue;
    const table = LINK_TABLES[field];
    const [row] = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.organizationId, organizationId), eq(table.id, id)))
      .limit(1);
    if (!row) throw new AgentTaskError('AGENT_TASK_LINK_NOT_FOUND', 'Collegamento non trovato in questa azienda.', field);
  }
}

async function checkAgentActive(tx: Executor, organizationId: string, agentKey: string): Promise<void> {
  const [agent] = await tx
    .select({ active: agents.active })
    .from(agents)
    .where(and(eq(agents.organizationId, organizationId), eq(agents.key, agentKey)))
    .limit(1);
  if (!agent?.active) {
    throw new AgentTaskError('AGENT_TASK_AGENT_INACTIVE', 'L’agente non è registrato o non è attivo in questa azienda.', 'agentKey');
  }
}

export interface AgentTaskContentInput extends AgentTaskLinkInput {
  agentKey: AgentTaskAgentKey;
  title: string;
  description: string;
  deadline: string | null;
  maxCostEur: string | null;
  heartbeatEnabled: boolean;
  /** Permesso di proporre un'email al contatto collegato (puntata 85); spento se non indicato. */
  mayProposeEmail?: boolean;
}

/**
 * Il padre di un sotto-compito nuovo (puntata 88), letto `for share` come fa il database: della stessa azienda (altrimenti
 * `AGENT_TASK_LINK_NOT_FOUND` sul campo, come un collegamento), non a sua volta un sotto-compito, non concluso e con un
 * agente diverso (altrimenti `AGENT_TASK_PARENT_NOT_ALLOWED` sul campo).
 */
async function checkParent(tx: Executor, organizationId: string, parentTaskId: string, agentKey: string): Promise<void> {
  const [parent] = await tx
    .select({ status: agentTasks.status, agentKey: agentTasks.agentKey, parentTaskId: agentTasks.parentTaskId })
    .from(agentTasks)
    .where(and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.id, parentTaskId)))
    .for('share')
    .limit(1);
  if (!parent) throw new AgentTaskError('AGENT_TASK_LINK_NOT_FOUND', 'Compito padre non trovato in questa azienda.', 'parentTaskId');
  if (parent.parentTaskId !== null) {
    throw new AgentTaskError('AGENT_TASK_PARENT_NOT_ALLOWED', 'Il compito scelto è già un sotto-compito: i sotto-compiti hanno un solo livello.', 'parentTaskId');
  }
  if (FINAL_AGENT_TASK_STATUSES.includes(parent.status as AgentTaskStatus)) {
    throw new AgentTaskError('AGENT_TASK_PARENT_NOT_ALLOWED', 'Il compito padre è concluso: non riceve sotto-compiti nuovi.', 'parentTaskId');
  }
  if (parent.agentKey === agentKey) {
    throw new AgentTaskError('AGENT_TASK_PARENT_NOT_ALLOWED', 'Un sotto-compito va a un agente diverso da quello del compito padre.', 'agentKey');
  }
}

/**
 * Nuovo compito del proprietario: nasce `open` alla versione 1, con la sua riga di storia, nella stessa transazione. Con
 * `parentTaskId` è un sotto-compito (puntata 88): il padre si fissa qui e non cambia più.
 */
export async function createAgentTask(
  db: Database,
  input: AgentTaskContentInput & { organizationId: string; userId: string; now: Date; parentTaskId?: string | null },
): Promise<AgentTaskRow> {
  return db.transaction(async (tx) => {
    await checkAgentActive(tx, input.organizationId, input.agentKey);
    await checkLink(tx, input.organizationId, input);
    const parentTaskId = input.parentTaskId ?? null;
    if (parentTaskId !== null) await checkParent(tx, input.organizationId, parentTaskId, input.agentKey);
    const nowIso = input.now.toISOString();
    const [row] = await tx
      .insert(agentTasks)
      .values({
        organizationId: input.organizationId,
        origin: 'owner',
        agentKey: input.agentKey,
        title: input.title,
        description: input.description,
        deadline: input.deadline,
        maxCostEur: input.maxCostEur,
        initiativeId: input.initiativeId,
        opportunityId: input.opportunityId,
        leadId: input.leadId,
        clientId: input.clientId,
        heartbeatEnabled: input.heartbeatEnabled,
        mayProposeEmail: input.mayProposeEmail ?? false,
        parentTaskId,
        status: 'open',
        version: 1,
        createdBy: input.userId,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning();
    if (!row) throw new Error('Compito non creato');
    await tx.insert(agentTaskTransitions).values({
      organizationId: input.organizationId,
      agentTaskId: row.id,
      version: 1,
      fromStatus: null,
      toStatus: 'open',
      actorUserId: input.userId,
      createdAt: nowIso,
    });
    return row;
  });
}

/** Cambiando l'agente, padre e figli restano di agenti diversi (la stessa regola del database, puntata 88). */
async function checkFamilyAgent(tx: Executor, organizationId: string, row: AgentTaskRow, agentKey: string): Promise<void> {
  const rows = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from agent_tasks t
    where t.organization_id = ${organizationId} and t.agent_key = ${agentKey}
      and (t.parent_task_id = ${row.id} or t.id = ${row.parentTaskId})`);
  if ((rows[0]?.n ?? 0) > 0) {
    throw new AgentTaskError(
      'AGENT_TASK_PARENT_NOT_ALLOWED',
      row.parentTaskId === null
        ? 'Un sotto-compito di questo compito è già di quell’agente: padre e sotto-compiti vanno ad agenti diversi.'
        : 'Il compito padre è di quell’agente: padre e sotto-compiti vanno ad agenti diversi.',
      'agentKey',
    );
  }
}

/** Il compito è stato aperto con una delega e non è ancora stato preso in carico (la stessa regola del database). */
async function delegatedWithoutTakeover(tx: Executor, organizationId: string, taskId: string): Promise<boolean> {
  const rows = await tx.execute<{ held: boolean }>(sql`
    select exists (select 1 from delegation_uses u where u.organization_id = ${organizationId} and u.agent_task_id = ${taskId} and u.outcome = 'allowed')
      and not exists (select 1 from agent_task_takeovers k where k.organization_id = ${organizationId} and k.agent_task_id = ${taskId}) as held`);
  return rows[0]?.held === true;
}

/** Compito dell'azienda bloccato in scrittura (null se non c'è o è di un'altra azienda). */
async function lockTask(tx: Executor, organizationId: string, taskId: string): Promise<AgentTaskRow | null> {
  const [row] = await tx
    .select()
    .from(agentTasks)
    .where(and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.id, taskId)))
    .for('update')
    .limit(1);
  return row ?? null;
}

function checkVersion(row: AgentTaskRow, expectedVersion: number): void {
  if (row.version !== expectedVersion) {
    throw new AgentTaskError(
      'AGENT_TASK_VERSION_CONFLICT',
      `Il compito è alla versione ${row.version}, non ${expectedVersion}: rileggilo prima di salvare.`,
      'expectedVersion',
      row.version,
    );
  }
}

export type AgentTaskPatch = Partial<Omit<AgentTaskContentInput, keyof AgentTaskLinkInput>> & Partial<AgentTaskLinkInput>;

/**
 * Modifica del contenuto con il compare-and-set sulla versione letta, solo su un compito non concluso. Un collegamento
 * indicato sostituisce gli altri. Null se il compito non c'è nell'azienda.
 */
export async function updateAgentTask(
  db: Database,
  input: { organizationId: string; taskId: string; now: Date; expectedVersion: number; patch: AgentTaskPatch },
): Promise<AgentTaskRow | null> {
  return db.transaction(async (tx) => {
    const row = await lockTask(tx, input.organizationId, input.taskId);
    if (!row) return null;
    if (FINAL_AGENT_TASK_STATUSES.includes(row.status as AgentTaskStatus)) {
      throw new AgentTaskError('AGENT_TASK_NOT_EDITABLE', 'Il compito è concluso: non si modifica più.');
    }
    checkVersion(row, input.expectedVersion);
    const { patch } = input;
    if (patch.mayProposeEmail === true && !row.mayProposeEmail && (await delegatedWithoutTakeover(tx, input.organizationId, row.id))) {
      throw new AgentTaskError(
        'AGENT_TASK_EMAIL_CHOICE_NOT_ALLOWED',
        'Il compito è stato aperto con una delega: prendilo in carico prima di permettere all’agente di proporre email.',
        'mayProposeEmail',
      );
    }
    if (patch.agentKey !== undefined && patch.agentKey !== row.agentKey) {
      await checkAgentActive(tx, input.organizationId, patch.agentKey);
      await checkFamilyAgent(tx, input.organizationId, row, patch.agentKey);
    }
    const linkGiven = (['initiativeId', 'opportunityId', 'leadId', 'clientId'] as const).some((field) => patch[field] !== undefined);
    let link: AgentTaskLinkInput = { initiativeId: row.initiativeId, opportunityId: row.opportunityId, leadId: row.leadId, clientId: row.clientId };
    if (linkGiven) {
      // Il collegamento indicato (anche null) sostituisce quello di prima: gli altri si vuotano.
      link = {
        initiativeId: patch.initiativeId ?? null,
        opportunityId: patch.opportunityId ?? null,
        leadId: patch.leadId ?? null,
        clientId: patch.clientId ?? null,
      };
      await checkLink(tx, input.organizationId, link);
    }
    const [updated] = await tx
      .update(agentTasks)
      .set({
        agentKey: patch.agentKey ?? row.agentKey,
        title: patch.title ?? row.title,
        description: patch.description ?? row.description,
        deadline: patch.deadline === undefined ? row.deadline : patch.deadline,
        maxCostEur: patch.maxCostEur === undefined ? row.maxCostEur : patch.maxCostEur,
        heartbeatEnabled: patch.heartbeatEnabled ?? row.heartbeatEnabled,
        mayProposeEmail: patch.mayProposeEmail ?? row.mayProposeEmail,
        ...link,
        version: row.version + 1,
        updatedAt: input.now.toISOString(),
      })
      .where(and(eq(agentTasks.organizationId, input.organizationId), eq(agentTasks.id, input.taskId)))
      .returning();
    return updated ?? null;
  });
}

/**
 * Cambio di stato del proprietario con il compare-and-set sulla versione letta e la riga di storia nella stessa
 * transazione. Null se il compito non c'è nell'azienda.
 */
export async function transitionAgentTask(
  db: Database,
  input: {
    organizationId: string;
    taskId: string;
    userId: string;
    now: Date;
    to: AgentTaskStatus;
    expectedVersion: number;
    reason: string | null;
    /** Solo accettando una proposta del CEO (`proposed → open`): il battito scelto nella conferma. */
    heartbeatEnabled?: boolean;
    /** Solo accettando una proposta del CEO: il permesso di proporre email scelto nella conferma (puntata 85). */
    mayProposeEmail?: boolean;
  },
): Promise<AgentTaskRow | null> {
  return db.transaction((tx) => transitionAgentTaskIn(tx, input));
}

/** Lo stesso cambio di stato dentro la transazione di chi chiama; con `closureReportId` la proposta di chiusura accettata. */
async function transitionAgentTaskIn(
  tx: Transaction,
  input: Parameters<typeof transitionAgentTask>[1] & { closureReportId?: string },
): Promise<AgentTaskRow | null> {
  const row = await lockTask(tx, input.organizationId, input.taskId);
  if (!row) return null;
  const from = row.status as AgentTaskStatus;
  const check = checkAgentTaskTransition(from, input.to, input.reason);
  if (!check.ok && check.issue === 'TRANSITION_NOT_ALLOWED') {
    throw new AgentTaskError('AGENT_TASK_TRANSITION_NOT_ALLOWED', `Da «${from}» non si passa a «${input.to}».`, 'to');
  }
  if (input.heartbeatEnabled !== undefined && !(from === 'proposed' && input.to === 'open')) {
    throw new AgentTaskError(
      'AGENT_TASK_HEARTBEAT_CHOICE_NOT_ALLOWED',
      'Il battito si sceglie qui solo accettando un compito proposto dal CEO; altrimenti si cambia dalla modifica del compito.',
      'heartbeatEnabled',
    );
  }
  if (input.mayProposeEmail !== undefined && !(from === 'proposed' && input.to === 'open')) {
    throw new AgentTaskError(
      'AGENT_TASK_EMAIL_CHOICE_NOT_ALLOWED',
      'Il permesso di proporre email si sceglie qui solo accettando un compito proposto dal CEO; altrimenti dalla modifica del compito.',
      'mayProposeEmail',
    );
  }
  checkVersion(row, input.expectedVersion);
  if (!check.ok) {
    throw new AgentTaskError(
      'AGENT_TASK_REASON_REQUIRED',
      check.issue === 'REASON_TOO_LONG' ? 'Motivo troppo lungo: al massimo 500 caratteri.' : 'Per questo cambio di stato serve il motivo.',
      'reason',
    );
  }
  const nowIso = input.now.toISOString();
  const reason = input.reason?.trim() ? input.reason.trim() : null;
  const [updated] = await tx
    .update(agentTasks)
    .set({
      status: input.to,
      version: row.version + 1,
      updatedAt: nowIso,
      ...(input.heartbeatEnabled === undefined ? {} : { heartbeatEnabled: input.heartbeatEnabled }),
      ...(input.mayProposeEmail === undefined ? {} : { mayProposeEmail: input.mayProposeEmail }),
    })
    .where(and(eq(agentTasks.organizationId, input.organizationId), eq(agentTasks.id, input.taskId)))
    .returning();
  if (!updated) return null;
  await tx.insert(agentTaskTransitions).values({
    organizationId: input.organizationId,
    agentTaskId: row.id,
    version: updated.version,
    fromStatus: from,
    toStatus: input.to,
    reason,
    actorUserId: input.userId,
    closureReportId: input.closureReportId ?? null,
    createdAt: nowIso,
  });
  return updated;
}

/**
 * Chiusura proposta dall'agente ancora in attesa, letta col compito già bloccato: due decisioni in corsa si mettono in
 * fila e la seconda trova la proposta già decisa. Null se il compito non c'è nell'azienda.
 */
async function lockPendingClosure(
  tx: Transaction,
  input: { organizationId: string; taskId: string; reportId: string; expectedVersion: number },
): Promise<AgentTaskRow | null> {
  const row = await lockTask(tx, input.organizationId, input.taskId);
  if (!row) return null;
  const closure = (await readAgentTaskClosures(tx, input.organizationId, [input.taskId])).get(input.taskId);
  if (closure?.reportId !== input.reportId || closure.state !== 'pending') {
    throw new AgentTaskError(
      'AGENT_TASK_CLOSURE_NOT_PENDING',
      'La chiusura proposta non aspetta più una decisione: è già stata decisa, oppure il compito è andato avanti.',
      'reportId',
      row.version,
    );
  }
  checkVersion(row, input.expectedVersion);
  return row;
}

/**
 * Il proprietario accetta la chiusura proposta (puntata 91): lo stesso passaggio a `done` di sempre, con le stesse regole e
 * la stessa storia, più la proposta accettata. Da un compito bloccato non si chiude, come a mano
 * (`AGENT_TASK_TRANSITION_NOT_ALLOWED`). Null se il compito non c'è nell'azienda.
 */
export async function acceptAgentTaskClosure(
  db: Database,
  input: { organizationId: string; taskId: string; userId: string; reportId: string; expectedVersion: number; now: Date },
): Promise<AgentTaskRow | null> {
  return db.transaction(async (tx) => {
    if (!(await lockPendingClosure(tx, input))) return null;
    return transitionAgentTaskIn(tx, { ...input, to: 'done', reason: null, closureReportId: input.reportId });
  });
}

/**
 * «Non ancora»: il proprietario rimanda la chiusura proposta scrivendo che cosa manca, come messaggio nella conversazione
 * che risponde a quell'aggiornamento e aspetta una risposta. Il compito non cambia stato né versione; il battito, se
 * acceso, riparte con le regole dei messaggi (puntata 87). Null se il compito non c'è nell'azienda.
 */
export async function declineAgentTaskClosure(
  db: Database,
  input: { organizationId: string; taskId: string; userId: string; reportId: string; expectedVersion: number; reason: string; now: Date },
): Promise<AgentTaskNoteRow | null> {
  return db.transaction(async (tx) => {
    if (!(await lockPendingClosure(tx, input))) return null;
    const [note] = await tx
      .insert(agentTaskNotes)
      .values({
        organizationId: input.organizationId,
        agentTaskId: input.taskId,
        body: input.reason,
        createdBy: input.userId,
        createdAt: input.now.toISOString(),
        replyToReportId: input.reportId,
        expectsAnswer: true,
        declinesClosure: true,
      })
      .returning();
    return note ?? null;
  });
}

/**
 * Il proprietario risponde alle domande dell'ultimo aggiornamento (puntata 98): le risposte diventano UN suo messaggio che
 * risponde a quell'aggiornamento. Le domande si rileggono dal rapporto salvato, sotto il lock del compito, così di due
 * risposte in corsa ne vale una (`AGENT_TASK_QUESTIONS_NOT_OPEN` per l'altra). Il messaggio non aspetta una risposta e il
 * compito non cambia stato né versione; il battito, se acceso, riparte al giro dopo. Null se il compito non c'è nell'azienda.
 */
export async function answerAgentTaskQuestions(
  db: Database,
  input: {
    organizationId: string;
    taskId: string;
    userId: string;
    reportId: string;
    answers: readonly { index: number; text: string }[];
    note?: string | null;
    now: Date;
  },
): Promise<AgentTaskNoteRow | null> {
  return db.transaction(async (tx) => {
    const task = await lockTask(tx, input.organizationId, input.taskId);
    if (!task) return null;
    const [open] = await readOpenAgentTaskQuestions(tx, input.organizationId, { taskIds: [input.taskId] });
    if (open?.latestReportId !== input.reportId) {
      throw new AgentTaskError(
        'AGENT_TASK_QUESTIONS_NOT_OPEN',
        'Queste domande non aspettano più una risposta: hai già scritto nel compito, oppure l’agente ha mandato un altro aggiornamento.',
        'reportId',
      );
    }
    const questions = await readAgentTaskQuestionTexts(tx, input.organizationId, input.reportId);
    const composed = composeAgentTaskAnswers({ questions, answers: input.answers, note: input.note });
    if (!composed.ok) throw new AgentTaskError('AGENT_TASK_ANSWERS_INVALID', composed.message, composed.field);
    const [note] = await tx
      .insert(agentTaskNotes)
      .values({
        organizationId: input.organizationId,
        agentTaskId: input.taskId,
        body: composed.body,
        createdBy: input.userId,
        createdAt: input.now.toISOString(),
        replyToReportId: input.reportId,
        expectsAnswer: false,
      })
      .returning();
    return note ?? null;
  });
}

/**
 * Nota (messaggio) del proprietario su un compito non concluso. Null se il compito non c'è nell'azienda. Dalla puntata 87
 * può rispondere a un aggiornamento completato dello stesso compito (`replyToReportId`, altrimenti
 * `AGENT_TASK_REPLY_NOT_ALLOWED` sul campo) e chiedere una risposta (`expectsAnswer`).
 */
export async function addAgentTaskNote(
  db: Database,
  input: {
    organizationId: string;
    taskId: string;
    userId: string;
    body: string;
    now: Date;
    replyToReportId?: string | null;
    expectsAnswer?: boolean;
  },
): Promise<AgentTaskNoteRow | null> {
  return db.transaction(async (tx) => {
    const [task] = await tx
      .select({ status: agentTasks.status })
      .from(agentTasks)
      .where(and(eq(agentTasks.organizationId, input.organizationId), eq(agentTasks.id, input.taskId)))
      .for('share')
      .limit(1);
    if (!task) return null;
    if (FINAL_AGENT_TASK_STATUSES.includes(task.status as AgentTaskStatus)) {
      throw new AgentTaskError('AGENT_TASK_CLOSED', 'Il compito è concluso: niente note nuove.');
    }
    const replyTo = input.replyToReportId ?? null;
    if (replyTo !== null && !(await isReplyableUpdate(tx, input.organizationId, input.taskId, replyTo))) {
      throw new AgentTaskError('AGENT_TASK_REPLY_NOT_ALLOWED', 'Si risponde solo a un aggiornamento completato di questo compito.', 'replyToReportId');
    }
    const [row] = await tx
      .insert(agentTaskNotes)
      .values({
        organizationId: input.organizationId,
        agentTaskId: input.taskId,
        body: input.body,
        createdBy: input.userId,
        createdAt: input.now.toISOString(),
        replyToReportId: replyTo,
        expectsAnswer: input.expectsAnswer ?? false,
      })
      .returning();
    return row ?? null;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Letture
// ---------------------------------------------------------------------------------------------------------------

/** Compiti scaduti: la regola `agentTaskOverdue` di core come condizione dell'elenco (il giorno stesso non è scaduto). */
export function overdueTaskFilter(now: Date): SQL {
  return and(inArray(agentTasks.status, [...OVERDUE_TASK_STATUSES]), lt(agentTasks.deadline, romeDate(now))) as SQL;
}

export async function countOverdueAgentTasks(db: Pick<Executor, 'select'>, organizationId: string, now: Date): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(agentTasks)
    .where(and(eq(agentTasks.organizationId, organizationId), overdueTaskFilter(now)));
  return Number(row?.n ?? 0);
}

export async function loadAgentTask(db: Pick<Executor, 'select'>, organizationId: string, taskId: string): Promise<AgentTaskRow | null> {
  const [row] = await db
    .select()
    .from(agentTasks)
    .where(and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.id, taskId)))
    .limit(1);
  return row ?? null;
}

export async function agentTaskHistory(db: Pick<Executor, 'select'>, organizationId: string, taskId: string): Promise<AgentTaskTransitionRow[]> {
  return db
    .select()
    .from(agentTaskTransitions)
    .where(and(eq(agentTaskTransitions.organizationId, organizationId), eq(agentTaskTransitions.agentTaskId, taskId)))
    .orderBy(asc(agentTaskTransitions.version));
}

export async function listAgentTaskNotes(
  db: Pick<Executor, 'select'>,
  input: { organizationId: string; taskId: string; limit: number; offset: number },
): Promise<{ items: AgentTaskNoteRow[]; total: number }> {
  const where = and(eq(agentTaskNotes.organizationId, input.organizationId), eq(agentTaskNotes.agentTaskId, input.taskId));
  const [items, [counted]] = await Promise.all([
    db.select().from(agentTaskNotes).where(where).orderBy(desc(agentTaskNotes.createdAt), desc(agentTaskNotes.id)).limit(input.limit).offset(input.offset),
    db.select({ n: sql<number>`count(*)::int` }).from(agentTaskNotes).where(where),
  ]);
  return { items, total: counted?.n ?? 0 };
}

/** Note per compito, per una pagina di compiti. */
export async function countAgentTaskNotes(db: Pick<Executor, 'select'>, organizationId: string, taskIds: readonly string[]): Promise<Map<string, number>> {
  if (taskIds.length === 0) return new Map();
  const rows = await db
    .select({ taskId: agentTaskNotes.agentTaskId, n: sql<number>`count(*)::int` })
    .from(agentTaskNotes)
    .where(and(eq(agentTaskNotes.organizationId, organizationId), inArray(agentTaskNotes.agentTaskId, [...taskIds])))
    .groupBy(agentTaskNotes.agentTaskId);
  return new Map(rows.map((row) => [row.taskId, Number(row.n)]));
}

/** Spesa dei modelli per compito (euro, quattro decimali): addebitato e prenotato ancora aperto delle chiamate collegate. */
export interface AgentTaskSpendingRow {
  chargedEur: string;
  reservedEur: string;
}

export async function readAgentTaskSpending(
  db: Pick<Executor, 'execute'>,
  organizationId: string,
  taskIds: readonly string[],
): Promise<Map<string, AgentTaskSpendingRow>> {
  if (taskIds.length === 0) return new Map();
  const ids = sql.join(
    taskIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const rows = await db.execute<{ task_id: string; charged: string; reserved: string }>(sql`
    select r.agent_task_id as task_id,
      coalesce(sum(c.cost_eur), 0)::numeric(18, 4)::text as charged,
      coalesce(sum(c.reserved_eur) filter (where c.status = 'started'), 0)::numeric(18, 4)::text as reserved
    from agent_reports r
    left join lateral unnest(r.model_call_ids) as u(call_id) on true
    left join model_calls c on c.organization_id = r.organization_id and c.id = u.call_id
    where r.organization_id = ${organizationId} and r.agent_task_id in (${ids})
    group by r.agent_task_id`);
  return new Map([...rows].map((row) => [row.task_id, { chargedEur: row.charged, reservedEur: row.reserved }]));
}

/** Ultimo aggiornamento chiesto per compito (qualunque esito e origine). */
export async function lastAgentTaskUpdates(
  db: Pick<Executor, 'execute'>,
  organizationId: string,
  taskIds: readonly string[],
): Promise<Map<string, { id: string; status: string; origin: string; requestedAt: string; finishedAt: string | null }>> {
  if (taskIds.length === 0) return new Map();
  const ids = sql.join(
    taskIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const rows = await db.execute<{ task_id: string; id: string; status: string; origin: string; requested_at: string; finished_at: string | null }>(sql`
    select distinct on (r.agent_task_id) r.agent_task_id as task_id, r.id, r.status, r.origin,
      to_char(r.requested_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as requested_at,
      to_char(r.finished_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as finished_at
    from agent_reports r
    where r.organization_id = ${organizationId} and r.agent_task_id in (${ids})
    order by r.agent_task_id, r.requested_at desc, r.id desc`);
  return new Map(
    [...rows].map((row) => [
      row.task_id,
      { id: row.id, status: row.status, origin: row.origin, requestedAt: row.requested_at, finishedAt: row.finished_at },
    ]),
  );
}

/** Titolo o nome del collegamento letto adesso. Del lead l'azienda, altrimenti il nome del contatto; del cliente il nome. */
export async function agentTaskLinkTitles(
  db: Pick<Executor, 'select'>,
  organizationId: string,
  rows: readonly Pick<AgentTaskRow, 'initiativeId' | 'opportunityId' | 'leadId' | 'clientId'>[],
): Promise<Map<string, string>> {
  const pick = (field: keyof AgentTaskLinkInput) => [...new Set(rows.map((row) => row[field]).filter((id): id is string => id !== null))];
  const titles = new Map<string, string>();
  const initiativeIds = pick('initiativeId');
  const opportunityIds = pick('opportunityId');
  const leadIds = pick('leadId');
  const clientIds = pick('clientId');
  if (initiativeIds.length > 0) {
    for (const row of await db
      .select({ id: initiatives.id, title: initiatives.title })
      .from(initiatives)
      .where(and(eq(initiatives.organizationId, organizationId), inArray(initiatives.id, initiativeIds)))) {
      titles.set(row.id, row.title);
    }
  }
  if (opportunityIds.length > 0) {
    for (const row of await db
      .select({ id: opportunities.id, title: opportunities.title })
      .from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationId), inArray(opportunities.id, opportunityIds)))) {
      titles.set(row.id, row.title);
    }
  }
  if (leadIds.length > 0) {
    for (const row of await db
      .select({ id: leads.id, company: leads.companyName, contact: leads.contactName })
      .from(leads)
      .where(and(eq(leads.organizationId, organizationId), inArray(leads.id, leadIds)))) {
      const title = row.company ?? row.contact;
      if (title) titles.set(row.id, title);
    }
  }
  if (clientIds.length > 0) {
    for (const row of await db
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(and(eq(clients.organizationId, organizationId), inArray(clients.id, clientIds)))) {
      titles.set(row.id, row.name);
    }
  }
  return titles;
}

/** Collegamento di un compito: tipo e identificativo, o null. */
export function agentTaskLinkOf(row: Pick<AgentTaskRow, 'initiativeId' | 'opportunityId' | 'leadId' | 'clientId'>): { kind: AgentTaskLinkKind; id: string } | null {
  if (row.initiativeId) return { kind: 'initiative', id: row.initiativeId };
  if (row.opportunityId) return { kind: 'opportunity', id: row.opportunityId };
  if (row.leadId) return { kind: 'lead', id: row.leadId };
  if (row.clientId) return { kind: 'client', id: row.clientId };
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Battito: impostazione a versioni e salti
// ---------------------------------------------------------------------------------------------------------------

/** Lock consultivo del battito dell'azienda: cambi dell'impostazione e giri del worker in fila. */
export const agentTaskHeartbeatLockKey = (organizationId: string): string => `agent-task-heartbeat:${organizationId}`;

export async function latestHeartbeatVersion(
  db: Pick<Executor, 'select'>,
  organizationId: string,
): Promise<AgentTaskHeartbeatVersionRow | null> {
  const [row] = await db
    .select()
    .from(agentTaskHeartbeatVersions)
    .where(eq(agentTaskHeartbeatVersions.organizationId, organizationId))
    .orderBy(desc(agentTaskHeartbeatVersions.version))
    .limit(1);
  return row ?? null;
}

/**
 * Versione nuova del battito (sola aggiunta) con il compare-and-set sulla versione letta, sotto il lock del battito.
 */
export async function setAgentTaskHeartbeat(
  db: Database,
  input: {
    organizationId: string;
    userId: string;
    now: Date;
    expectedVersion: number;
    enabled: boolean;
    interval: HeartbeatInterval | null;
    reason: string;
  },
): Promise<AgentTaskHeartbeatVersionRow> {
  if (input.enabled && input.interval === null) {
    throw new AgentTaskError('AGENT_TASK_HEARTBEAT_INVALID', 'Per accendere il battito scegli un intervallo.', 'interval');
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${agentTaskHeartbeatLockKey(input.organizationId)}))`);
    const current = await latestHeartbeatVersion(tx, input.organizationId);
    const version = current?.version ?? 0;
    if (version !== input.expectedVersion) {
      throw new AgentTaskError(
        'AGENT_TASK_HEARTBEAT_VERSION_CONFLICT',
        `Il battito è alla versione ${version}, non ${input.expectedVersion}: rileggilo prima di salvare.`,
        'expectedVersion',
        version,
      );
    }
    const [row] = await tx
      .insert(agentTaskHeartbeatVersions)
      .values({
        organizationId: input.organizationId,
        version: version + 1,
        enabled: input.enabled,
        intervalCode: input.interval,
        reason: input.reason,
        createdBy: input.userId,
        createdAt: input.now.toISOString(),
      })
      .returning();
    if (!row) throw new Error('Versione del battito non salvata');
    return row;
  });
}

export async function listHeartbeatVersions(
  db: Pick<Executor, 'select'>,
  input: { organizationId: string; limit: number; offset: number },
): Promise<{ items: AgentTaskHeartbeatVersionRow[]; total: number }> {
  const where = eq(agentTaskHeartbeatVersions.organizationId, input.organizationId);
  const [items, [counted]] = await Promise.all([
    db.select().from(agentTaskHeartbeatVersions).where(where).orderBy(desc(agentTaskHeartbeatVersions.version)).limit(input.limit).offset(input.offset),
    db.select({ n: sql<number>`count(*)::int` }).from(agentTaskHeartbeatVersions).where(where),
  ]);
  return { items, total: counted?.n ?? 0 };
}

/** Salti attuali (con un motivo) dell'azienda, dal più recente; con `taskIds` solo quelli. */
export async function loadHeartbeatSkips(
  db: Pick<Executor, 'select'>,
  organizationId: string,
  taskIds?: readonly string[],
): Promise<AgentTaskHeartbeatSkipRow[]> {
  if (taskIds && taskIds.length === 0) return [];
  return db
    .select()
    .from(agentTaskHeartbeatSkips)
    .where(
      and(
        eq(agentTaskHeartbeatSkips.organizationId, organizationId),
        isNotNull(agentTaskHeartbeatSkips.skipCode),
        taskIds ? inArray(agentTaskHeartbeatSkips.agentTaskId, [...taskIds]) : undefined,
      ),
    )
    .orderBy(desc(agentTaskHeartbeatSkips.since));
}

/**
 * Salto del battito per un compito, col motivo: la riga nasce o si riscrive solo se il motivo cambia (lo stesso motivo
 * a ogni giro non tocca nulla). Restituisce vero se ha scritto.
 */
export async function writeHeartbeatSkip(
  tx: Executor,
  input: { organizationId: string; taskId: string; code: HeartbeatSkipCode; heartbeatVersionId: string; now: Date },
): Promise<boolean> {
  const nowIso = input.now.toISOString();
  const rows = await tx
    .insert(agentTaskHeartbeatSkips)
    .values({
      organizationId: input.organizationId,
      agentTaskId: input.taskId,
      skipCode: input.code,
      since: nowIso,
      updatedAt: nowIso,
      heartbeatVersionId: input.heartbeatVersionId,
    })
    .onConflictDoUpdate({
      target: [agentTaskHeartbeatSkips.organizationId, agentTaskHeartbeatSkips.agentTaskId],
      set: { skipCode: input.code, since: nowIso, updatedAt: nowIso, heartbeatVersionId: input.heartbeatVersionId },
      setWhere: sql`${agentTaskHeartbeatSkips.skipCode} is distinct from ${input.code}`,
    })
    .returning({ id: agentTaskHeartbeatSkips.id });
  return rows.length > 0;
}

/**
 * Svuota i salti che non valgono più (puntata 96): per ogni motivo, i compiti indicati. Un'istruzione sola per motivo, che
 * non tocca nulla se la riga ha già un altro motivo.
 */
export async function clearStaleHeartbeatSkips(
  db: Pick<Executor, 'update'>,
  input: {
    organizationId: string;
    heartbeatVersionId: string;
    now: Date;
    stale: Partial<Record<HeartbeatSkipCode, readonly string[]>>;
  },
): Promise<void> {
  const nowIso = input.now.toISOString();
  for (const [code, taskIds] of Object.entries(input.stale)) {
    if (taskIds.length === 0) continue;
    await db
      .update(agentTaskHeartbeatSkips)
      .set({
        skipCode: null,
        since: sql`greatest(${agentTaskHeartbeatSkips.since}, ${nowIso}::timestamptz)`,
        updatedAt: sql`greatest(${agentTaskHeartbeatSkips.updatedAt}, ${nowIso}::timestamptz)`,
        heartbeatVersionId: input.heartbeatVersionId,
      })
      .where(
        and(
          eq(agentTaskHeartbeatSkips.organizationId, input.organizationId),
          eq(agentTaskHeartbeatSkips.skipCode, code),
          inArray(agentTaskHeartbeatSkips.agentTaskId, [...taskIds]),
        ),
      );
  }
}

/** Compiti che il battito guarda: aperti o in corso col battito acceso. */
export async function heartbeatTasks(db: Pick<Executor, 'select'>, organizationId: string): Promise<AgentTaskRow[]> {
  return db
    .select()
    .from(agentTasks)
    .where(
      and(
        eq(agentTasks.organizationId, organizationId),
        eq(agentTasks.heartbeatEnabled, true),
        inArray(agentTasks.status, ['open', 'in_progress']),
      ),
    )
    .orderBy(asc(agentTasks.createdAt), asc(agentTasks.id));
}

/** Aggiornamenti in coda o in corso per i compiti indicati. */
export async function pendingAgentTaskUpdates(db: Pick<Executor, 'select'>, organizationId: string, taskIds: readonly string[]): Promise<Set<string>> {
  if (taskIds.length === 0) return new Set();
  const rows = await db
    .select({ taskId: agentReports.agentTaskId })
    .from(agentReports)
    .where(
      and(
        eq(agentReports.organizationId, organizationId),
        inArray(agentReports.agentTaskId, [...taskIds]),
        inArray(agentReports.status, ['queued', 'running']),
      ),
    );
  return new Set(rows.map((row) => row.taskId).filter((id): id is string => id !== null));
}
