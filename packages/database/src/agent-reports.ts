import {
  AGENT_REPORT_LEASE_SECONDS,
  AGENT_REPORT_QUEUED_EXPIRY_SECONDS,
  type AgentReportOutput,
  type AgentReportRequestErrorCode,
  type AgentReportTaskKey,
  isAgentReportTaskKey,
} from '@iconweave/contracts';
import { type DataRegion, findModelTask, type JsonObject, payloadHash } from '@iconweave/core';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { agentReports, agentReportSchedules, agentReportScheduleTurns, agents } from './generated/schema.js';
import type { Database } from './index.js';

// Rapporti degli agenti (migrazione 0023), condivisi da API (richiesta del proprietario) e worker (presa in carico,
// esito, scadenza). Come importazioni e sincronizzazioni: la riga e il lavoro in coda nascono nella stessa transazione.
// La presa in carico è un compare-and-set `queued → running` che salva nello stesso istante i dati in ingresso; la
// chiamata al modello avviene fuori da ogni transazione; l'esito si scrive con un secondo compare-and-set su `running`.
// Un rapporto rimasto `running` oltre il lease si chiude `failed LEASE_EXPIRED`, mai richiamando il modello.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type AgentReportRow = typeof agentReports.$inferSelect;

export class AgentReportError extends Error {
  constructor(
    readonly code: AgentReportRequestErrorCode,
    message: string,
    /** Rapporto già in coda o in corso (per `AGENT_REPORT_PENDING`). */
    readonly reportId: string | null = null,
  ) {
    super(message);
    this.name = 'AgentReportError';
  }
}

/**
 * Richiesta di un rapporto. A mano (`origin` assente o `manual`): `userId` è il proprietario che lo chiede.
 * Pianificato (`scheduled`): il giro della pianificazione, per il turno del giorno `scheduledFor` con la versione
 * `scheduleId` in uso; chi lo «chiede» è l'autore di quella versione (lo impone anche il database), e il turno si segna
 * `created` nella stessa transazione.
 */
export type RequestAgentReportInput = {
  organizationId: string;
  taskKey: string;
  now: Date;
} & (
  | {
      origin?: 'manual';
      /** Proprietario che lo chiede (utente della stessa azienda). */
      userId: string;
    }
  | {
      origin: 'scheduled';
      /** Giorno di Roma del turno (`AAAA-MM-GG`). */
      scheduledFor: string;
      /** Versione della pianificazione in uso, letta dal giro: se nel frattempo è cambiata, nulla nasce. */
      scheduleId: string;
    }
);

/** Accoda il lavoro nella transazione indicata (pg-boss con `fromDrizzle(tx, sql)`). */
export type AgentReportSend = (tx: Transaction, job: { organizationId: string; reportId: string }) => Promise<void>;

/** Lock consultivo per azienda e compito: richieste di rapporto e modifiche della pianificazione in fila. */
export const agentReportLockKey = (organizationId: string, taskKey: string): string => `agent-report:${organizationId}:${taskKey}`;

/** Nome del vincolo (o indice) unico violato, se si legge. */
const uniqueConstraintOf = (error: unknown): string | null => {
  for (let current: unknown = error; current; current = (current as { cause?: unknown }).cause) {
    const name = (current as { constraint_name?: unknown; constraint?: unknown }).constraint_name ?? (current as { constraint?: unknown }).constraint;
    if (typeof name === 'string') return name;
  }
  return null;
};

const isUniqueViolation = (error: unknown): boolean => {
  for (let current: unknown = error; current; current = (current as { cause?: unknown }).cause) {
    if ((current as { code?: unknown }).code === '23505') return true;
  }
  return false;
};

/**
 * Chiede un rapporto: riga `queued` e lavoro accodato nella stessa transazione, richieste concorrenti in fila (lock
 * consultivo per azienda e compito). Prima chiude i rapporti rimasti a metà della stessa azienda e compito (lease
 * scaduto, coda persa), così un lavoro morto non blocca per sempre le richieste.
 * Errori: compito non ammesso (`AGENT_REPORT_TASK_NOT_ALLOWED`), uno già in coda o in corso (`AGENT_REPORT_PENDING`),
 * agente non registrato nell'azienda (`AGENT_REPORT_AGENT_MISSING`).
 */
export async function requestAgentReport(db: Database, send: AgentReportSend, input: RequestAgentReportInput): Promise<AgentReportRow> {
  const { organizationId, taskKey, now } = input;
  if (!isAgentReportTaskKey(taskKey)) {
    throw new AgentReportError('AGENT_REPORT_TASK_NOT_ALLOWED', 'Rapporto non previsto per questo compito.');
  }
  const task = findModelTask(taskKey);
  if (!task) throw new AgentReportError('AGENT_REPORT_TASK_NOT_ALLOWED', 'Rapporto non previsto per questo compito.');
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${agentReportLockKey(organizationId, taskKey)}))`);
      await expireStaleReports(tx, { organizationId, taskKey, now });
      let requestedBy: string;
      if (input.origin === 'scheduled') {
        // Pianificazione ancora quella letta dal giro, e accesa (sotto lo stesso lock della sua modifica).
        const [schedule] = await tx
          .select({ id: agentReportSchedules.id, enabled: agentReportSchedules.enabled, createdBy: agentReportSchedules.createdBy })
          .from(agentReportSchedules)
          .where(and(eq(agentReportSchedules.organizationId, organizationId), eq(agentReportSchedules.taskKey, taskKey)))
          .orderBy(desc(agentReportSchedules.version))
          .limit(1);
        if (!schedule || schedule.id !== input.scheduleId || !schedule.enabled) {
          throw new AgentReportError('AGENT_REPORT_SCHEDULE_CHANGED', 'La pianificazione è cambiata: il turno si rilegge al prossimo giro.');
        }
        const [already] = await tx
          .select({ id: agentReports.id })
          .from(agentReports)
          .where(
            and(
              eq(agentReports.organizationId, organizationId),
              eq(agentReports.taskKey, taskKey),
              eq(agentReports.origin, 'scheduled'),
              eq(agentReports.scheduledFor, input.scheduledFor),
            ),
          )
          .limit(1);
        if (already) {
          throw new AgentReportError('AGENT_REPORT_ALREADY_SCHEDULED', 'Il rapporto pianificato di questo giorno esiste già.', already.id);
        }
        requestedBy = schedule.createdBy;
      } else {
        requestedBy = input.userId;
      }
      const [pending] = await tx
        .select({ id: agentReports.id })
        .from(agentReports)
        .where(
          and(
            eq(agentReports.organizationId, organizationId),
            eq(agentReports.taskKey, taskKey),
            inArray(agentReports.status, ['queued', 'running']),
          ),
        )
        .limit(1);
      if (pending) {
        throw new AgentReportError('AGENT_REPORT_PENDING', 'C’è già un rapporto in coda o in preparazione: aspetta il suo esito.', pending.id);
      }
      const [agent] = await tx
        .select({ id: agents.id })
        .from(agents)
        .where(and(eq(agents.organizationId, organizationId), eq(agents.key, task.agentKey)))
        .limit(1);
      if (!agent) throw new AgentReportError('AGENT_REPORT_AGENT_MISSING', 'L’agente del compito non è registrato in questa azienda.');
      const scheduled = input.origin === 'scheduled' ? input : null;
      const [row] = await tx
        .insert(agentReports)
        .values({
          organizationId,
          agentId: agent.id,
          taskKey,
          requestedBy,
          requestedAt: now.toISOString(),
          origin: scheduled ? 'scheduled' : 'manual',
          scheduledFor: scheduled ? scheduled.scheduledFor : null,
        })
        .returning();
      if (!row) throw new Error('Rapporto non accodato');
      if (scheduled) {
        // Turno del giorno: creato, nella stessa transazione del rapporto (da saltato, se lo era).
        const nowIso = now.toISOString();
        await tx
          .insert(agentReportScheduleTurns)
          .values({
            organizationId,
            taskKey,
            scheduledFor: scheduled.scheduledFor,
            scheduleId: scheduled.scheduleId,
            status: 'created',
            reportId: row.id,
            firstAt: nowIso,
            updatedAt: nowIso,
          })
          .onConflictDoUpdate({
            target: [agentReportScheduleTurns.organizationId, agentReportScheduleTurns.taskKey, agentReportScheduleTurns.scheduledFor],
            set: { status: 'created', reportId: row.id, skipCode: null, scheduleId: scheduled.scheduleId, updatedAt: nowIso },
            setWhere: eq(agentReportScheduleTurns.status, 'skipped'),
          });
      }
      await send(tx, { organizationId, reportId: row.id });
      return row;
    });
  } catch (error) {
    // Due richieste in corsa nonostante il lock (per esempio su connessioni diverse senza lock): vince l'indice unico.
    if (isUniqueViolation(error) && input.origin === 'scheduled' && uniqueConstraintOf(error) === 'agent_reports_scheduled_uq') {
      throw new AgentReportError('AGENT_REPORT_ALREADY_SCHEDULED', 'Il rapporto pianificato di questo giorno esiste già.');
    }
    if (isUniqueViolation(error)) {
      throw new AgentReportError('AGENT_REPORT_PENDING', 'C’è già un rapporto in coda o in preparazione: aspetta il suo esito.');
    }
    throw error;
  }
}

/**
 * Chiude i rapporti rimasti a metà: `running` con il lease scaduto ⇒ `failed LEASE_EXPIRED`; `queued` da oltre
 * `AGENT_REPORT_QUEUED_EXPIRY_SECONDS` ⇒ `failed QUEUE_EXPIRED`. Mai una nuova chiamata al modello. Senza azienda:
 * tutte le aziende (controllo periodico del worker). Restituisce le righe chiuse.
 */
export async function expireStaleReports(
  db: Pick<Transaction, 'update'>,
  input: { organizationId?: string; taskKey?: string; now: Date; queuedExpirySeconds?: number },
): Promise<AgentReportRow[]> {
  const nowIso = input.now.toISOString();
  const queuedLimit = new Date(input.now.getTime() - (input.queuedExpirySeconds ?? AGENT_REPORT_QUEUED_EXPIRY_SECONDS) * 1000).toISOString();
  const scope = and(
    input.organizationId ? eq(agentReports.organizationId, input.organizationId) : undefined,
    input.taskKey ? eq(agentReports.taskKey, input.taskKey) : undefined,
  );
  const leaseExpired = await db
    .update(agentReports)
    .set({ status: 'failed', outcomeCode: 'LEASE_EXPIRED', finishedAt: nowIso, leaseUntil: null })
    .where(and(scope, eq(agentReports.status, 'running'), lt(agentReports.leaseUntil, nowIso)))
    .returning();
  const queueExpired = await db
    .update(agentReports)
    .set({ status: 'failed', outcomeCode: 'QUEUE_EXPIRED', finishedAt: nowIso })
    .where(and(scope, eq(agentReports.status, 'queued'), lt(agentReports.requestedAt, queuedLimit)))
    .returning();
  return [...leaseExpired, ...queueExpired];
}

/** Rapporto dell'azienda, oppure null (un'altra azienda non lo vede). */
export async function loadAgentReport(db: Pick<Database, 'select'>, organizationId: string, reportId: string): Promise<AgentReportRow | null> {
  const [row] = await db
    .select()
    .from(agentReports)
    .where(and(eq(agentReports.organizationId, organizationId), eq(agentReports.id, reportId)))
    .limit(1);
  return row ?? null;
}

export interface ClaimAgentReportInput {
  organizationId: string;
  reportId: string;
  /** Dati in ingresso già letti e ricontrollati: si salvano così come sono, con la loro impronta. */
  input: JsonObject;
  now: Date;
  leaseSeconds?: number;
}

/**
 * Presa in carico: compare-and-set `queued → running` con dati in ingresso, impronta, inizio e lease, in una
 * transazione breve. Null se il rapporto non è (più) `queued` nell'azienda indicata: un'altra consegna del lavoro l'ha
 * già preso, oppure è finito.
 */
export async function claimAgentReport(db: Database, claim: ClaimAgentReportInput): Promise<AgentReportRow | null> {
  const nowIso = claim.now.toISOString();
  const leaseUntil = new Date(claim.now.getTime() + (claim.leaseSeconds ?? AGENT_REPORT_LEASE_SECONDS) * 1000).toISOString();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(agentReports)
      .set({ status: 'running', startedAt: nowIso, leaseUntil, input: claim.input, inputHash: payloadHash(claim.input) })
      .where(
        and(
          eq(agentReports.organizationId, claim.organizationId),
          eq(agentReports.id, claim.reportId),
          eq(agentReports.status, 'queued'),
        ),
      )
      .returning();
    return row ?? null;
  });
}

/** Esito di un rapporto preso in carico. */
export type AgentReportOutcome =
  | {
      status: 'completed';
      output: AgentReportOutput;
      modelCallIds: string[];
      modelEntryId: string;
      region: DataRegion;
      forced: boolean;
      estimatedCost: string;
      currency: 'USD' | 'EUR';
    }
  | {
      status: 'failed' | 'denied';
      outcomeCode: string;
      modelCallIds: string[];
      /** Ultimo candidato provato, se c'è stata una chiamata. */
      modelEntryId?: string | null;
      region?: DataRegion | null;
      forced?: boolean | null;
    };

/**
 * Chiude un rapporto `running` (compare-and-set): null se non è più `running` (per esempio chiuso `LEASE_EXPIRED` dal
 * controllo periodico mentre la chiamata durava): l'esito tardivo si scarta, il rapporto finito non cambia.
 */
export async function finishAgentReport(
  db: Database,
  input: { organizationId: string; reportId: string; now: Date; outcome: AgentReportOutcome },
): Promise<AgentReportRow | null> {
  const { outcome } = input;
  const common = { finishedAt: input.now.toISOString(), leaseUntil: null, modelCallIds: outcome.modelCallIds };
  const values =
    outcome.status === 'completed'
      ? {
          ...common,
          status: 'completed',
          output: outcome.output,
          modelEntryId: outcome.modelEntryId,
          region: outcome.region,
          forced: outcome.forced,
          estimatedCost: outcome.estimatedCost,
          currency: outcome.currency,
        }
      : {
          ...common,
          status: outcome.status,
          outcomeCode: outcome.outcomeCode,
          modelEntryId: outcome.modelEntryId ?? null,
          region: outcome.region ?? null,
          forced: outcome.forced ?? null,
        };
  const [row] = await db
    .update(agentReports)
    .set(values)
    .where(
      and(
        eq(agentReports.organizationId, input.organizationId),
        eq(agentReports.id, input.reportId),
        eq(agentReports.status, 'running'),
      ),
    )
    .returning();
  return row ?? null;
}

/**
 * Chiude senza chiamare il modello un rapporto ancora `queued` (per esempio dati in ingresso non validi): compare-and-set
 * `queued → failed`. Null se non è più `queued`.
 */
export async function failQueuedAgentReport(
  db: Database,
  input: { organizationId: string; reportId: string; now: Date; outcomeCode: string },
): Promise<AgentReportRow | null> {
  const [row] = await db
    .update(agentReports)
    .set({ status: 'failed', outcomeCode: input.outcomeCode, finishedAt: input.now.toISOString() })
    .where(
      and(
        eq(agentReports.organizationId, input.organizationId),
        eq(agentReports.id, input.reportId),
        eq(agentReports.status, 'queued'),
      ),
    )
    .returning();
  return row ?? null;
}

/** Il compito del rapporto, tipizzato (riga letta dal database). */
export function agentReportTaskKey(row: Pick<AgentReportRow, 'taskKey'>): AgentReportTaskKey | null {
  return isAgentReportTaskKey(row.taskKey) ? row.taskKey : null;
}
