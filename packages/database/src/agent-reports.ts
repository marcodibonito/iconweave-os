import {
  AGENT_REPORT_LEASE_SECONDS,
  AGENT_REPORT_QUEUED_EXPIRY_SECONDS,
  type AgentReportOutput,
  type AgentReportRequestErrorCode,
  type AgentReportTaskKey,
  CFO_COMMENTARY_MAX_YEAR,
  CFO_COMMENTARY_MIN_YEAR,
  isAgentReportTaskKey,
  OFFER_ASSESSMENT_TASK,
  OFFER_REVIEW_TASK,
  reportNeedsPeriod,
  reportSubjectKind,
  WEEKLY_REVIEW_TASK,
} from '@iconweave/contracts';
import {
  type DataRegion,
  findModelTask,
  FINAL_AGENT_TASK_STATUSES,
  HEARTBEAT_TASK_STATUSES,
  heartbeatMayRequest,
  heartbeatWaitsForAnswers,
  isInterruptionCode,
  type HeartbeatInterval,
  type JsonObject,
  type AgentTaskStatus,
  payloadHash,
} from '@iconweave/core';
import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import {
  agentReports,
  agentReportSchedules,
  agentTaskHeartbeatSkips,
  agentTaskHeartbeatVersions,
  agentTasks,
  agentReportScheduleTurns,
  agents,
  leads,
  mailLeadCandidates,
  opportunities,
} from './generated/schema.js';
import { latestHeartbeatMessages } from './agent-task-conversation.js';
import { readAgentTaskUpdateFailures } from './agent-task-failures.js';
import { readOpenAgentTaskQuestions } from './agent-task-questions.js';
import { lockAndReadTaskHold } from './delegations.js';
import type { Database } from './index.js';
import { readOfferReviewMarginStateIn } from './offer-review-facts.js';
import { countWeeklyReviewInitiatives } from './weekly-review-facts.js';
import { readInitiativeDossierSubject } from './initiative-dossier-facts.js';

// Rapporti degli agenti (migrazione 0023), condivisi da API (richiesta del proprietario) e worker (presa in carico,
// esito, scadenza). Come importazioni e sincronizzazioni: la riga e il lavoro in coda nascono nella stessa transazione.
// La presa in carico è un compare-and-set `queued → running` che salva nello stesso istante i dati in ingresso; la
// chiamata al modello avviene fuori da ogni transazione; l'esito si scrive con un secondo compare-and-set su `running`.
// Un rapporto rimasto `running` oltre il lease si chiude `failed LEASE_EXPIRED`, mai richiamando il modello.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'execute'>;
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
      /**
       * Lead soggetto del rapporto (migrazione 0027): obbligatorio per `cmo.lead_qualification`, vietato per gli altri.
       */
      leadId?: string | null;
      /**
       * Candidato della posta soggetto del rapporto (migrazione 0028): obbligatorio per `cmo.mail_triage`, vietato per
       * gli altri; deve essere ancora in attesa.
       */
      mailCandidateId?: string | null;
      /**
       * Trattativa soggetto del rapporto (migrazioni 0029, 0031, 0033 e 0036): obbligatoria per `cmo.offer_draft`,
       * `cto.offer_estimate`, `cfo.offer_review` e `ceo.offer_assessment`, vietata per gli altri; deve essere aperta. Per
       * il parere del CFO e la valutazione del CEO l'ultima versione dell'offerta deve avere il margine calcolato.
       */
      opportunityId?: string | null;
      /**
       * Iniziativa soggetto del rapporto (migrazioni 0046 e 0047): obbligatoria per `rnd.initiative_dossier` e per i pareri
       * sull'iniziativa (`cmo.initiative_review`, `cto.initiative_review`, `cfo.initiative_review`,
       * `ceo.initiative_recommendation`), vietata per gli altri; non deve essere in uno stato finale (COMPLETED, REJECTED, CANCELLED).
       */
      initiativeId?: string | null;
      /**
       * Anno del rapporto (migrazione 0040): obbligatorio per `cfo.commentary` (l'anno del cruscotto commentato, 2000–2099),
       * vietato per gli altri. Non è un soggetto: un solo commento in coda o in corso per azienda, qualunque sia l'anno.
       */
      periodYear?: number | null;
      /**
       * Compito soggetto dell'aggiornamento (migrazione 0060): obbligatorio per `<agente>.task_update`, vietato per gli
       * altri; il compito è dell'agente del rapporto e aperto, in corso o bloccato.
       */
      agentTaskId?: string | null;
      /**
       * Rapporto interrotto che questo riprende (migrazione 0063, «Chiedi di nuovo»): solo da `resumeAgentReport`, che
       * passa lo stesso compito e lo stesso soggetto; il database lo ricontrolla.
       */
      resumesReportId?: string | null;
      /**
       * Catena commerciale del passo (migrazione 0069): solo da `advanceCommercialChainIn` e dall'avvio della catena, a
       * nome di chi l'ha avviata; il database impone catena in corso a questo passo e un solo rapporto per passo.
       */
      commercialChainId?: string | null;
    }
  | {
      /**
       * Battito dei compiti (migrazione 0060): il giro del worker, per il compito indicato, con la versione del battito
       * letta (`heartbeatVersionId`) e il suo intervallo. Chi lo «chiede» è l'autore di quella versione (lo impone anche il
       * database); il salto del compito si svuota nella stessa transazione.
       */
      origin: 'heartbeat';
      agentTaskId: string;
      heartbeatVersionId: string;
      interval: HeartbeatInterval;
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

/**
 * Lock consultivo per azienda e compito (e soggetto, se il compito ne ha uno): richieste di rapporto e modifiche della
 * pianificazione in fila. Due lead diversi non si aspettano a vicenda.
 */
export const agentReportLockKey = (organizationId: string, taskKey: string, subjectId: string | null = null): string =>
  subjectId === null ? `agent-report:${organizationId}:${taskKey}` : `agent-report:${organizationId}:${taskKey}:${subjectId}`;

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

interface RequestSubject {
  leadId: string | null;
  mailCandidateId: string | null;
  opportunityId: string | null;
  initiativeId: string | null;
  agentTaskId: string | null;
}

/** Lock dell'aggiornamento di un compito: lo stesso per ogni agente (il responsabile può cambiare) e ogni origine. */
export const agentTaskUpdateLockKey = (organizationId: string, agentTaskId: string): string =>
  `agent-task-update:${organizationId}:${agentTaskId}`;

/** Soggetto della richiesta, controllato contro il compito: lead, candidato della posta, trattativa o nessuno. */
function requestSubject(input: RequestAgentReportInput, taskKey: string): RequestSubject {
  const subjectKind = reportSubjectKind(taskKey);
  const manual = input.origin === 'scheduled' || input.origin === 'heartbeat' ? null : input;
  const subject: RequestSubject = {
    leadId: manual?.leadId ?? null,
    mailCandidateId: manual?.mailCandidateId ?? null,
    opportunityId: manual?.opportunityId ?? null,
    initiativeId: manual?.initiativeId ?? null,
    agentTaskId: input.origin === 'heartbeat' ? input.agentTaskId : (manual?.agentTaskId ?? null),
  };
  if (subjectKind !== null && input.origin === 'scheduled') {
    throw new AgentReportError('AGENT_REPORT_TASK_NOT_ALLOWED', 'Questo rapporto si chiede a mano, soggetto per soggetto: non si pianifica.');
  }
  if (input.origin === 'heartbeat' && subjectKind !== 'agent_task') {
    throw new AgentReportError('AGENT_REPORT_TASK_NOT_ALLOWED', 'Il battito chiede solo aggiornamenti sui compiti.');
  }
  if (subjectKind === 'agent_task' && subject.agentTaskId === null) {
    throw new AgentReportError('AGENT_REPORT_SUBJECT_REQUIRED', 'Indica il compito dell’aggiornamento.');
  }
  if (subjectKind !== 'agent_task' && subject.agentTaskId !== null) {
    throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_ALLOWED', 'Questo rapporto non riguarda un compito.');
  }
  if (subjectKind === 'lead' && subject.leadId === null) {
    throw new AgentReportError('AGENT_REPORT_SUBJECT_REQUIRED', 'Indica il lead da qualificare.');
  }
  if (subjectKind === 'mail_candidate' && subject.mailCandidateId === null) {
    throw new AgentReportError('AGENT_REPORT_SUBJECT_REQUIRED', 'Indica il candidato della posta da smistare.');
  }
  if (subjectKind === 'opportunity' && subject.opportunityId === null) {
    throw new AgentReportError('AGENT_REPORT_SUBJECT_REQUIRED', 'Indica la trattativa del rapporto.');
  }
  if (subjectKind === 'initiative' && subject.initiativeId === null) {
    throw new AgentReportError('AGENT_REPORT_SUBJECT_REQUIRED', 'Indica l’iniziativa del rapporto.');
  }
  if (subjectKind !== 'lead' && subject.leadId !== null) {
    throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_ALLOWED', 'Questo rapporto non riguarda un lead.');
  }
  if (subjectKind !== 'mail_candidate' && subject.mailCandidateId !== null) {
    throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_ALLOWED', 'Questo rapporto non riguarda un candidato della posta.');
  }
  if (subjectKind !== 'opportunity' && subject.opportunityId !== null) {
    throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_ALLOWED', 'Questo rapporto non riguarda una trattativa.');
  }
  if (subjectKind !== 'initiative' && subject.initiativeId !== null) {
    throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_ALLOWED', 'Questo rapporto non riguarda un’iniziativa.');
  }
  return subject;
}

/** Anno della richiesta, controllato contro il compito (solo `cfo.commentary`, solo a mano). */
function requestPeriod(input: RequestAgentReportInput, taskKey: string): number | null {
  const needsPeriod = reportNeedsPeriod(taskKey);
  if (input.origin === 'heartbeat') return null;
  if (input.origin === 'scheduled') {
    if (needsPeriod) {
      throw new AgentReportError('AGENT_REPORT_TASK_NOT_ALLOWED', 'Il commento del CFO si chiede a mano, anno per anno: non si pianifica.');
    }
    return null;
  }
  const periodYear = input.periodYear ?? null;
  if (needsPeriod) {
    if (periodYear === null) throw new AgentReportError('AGENT_REPORT_PERIOD_REQUIRED', 'Indica l’anno del cruscotto da commentare.');
    if (!Number.isInteger(periodYear) || periodYear < CFO_COMMENTARY_MIN_YEAR || periodYear > CFO_COMMENTARY_MAX_YEAR) {
      throw new AgentReportError(
        'AGENT_REPORT_PERIOD_INVALID',
        `Anno non valido: tra il ${CFO_COMMENTARY_MIN_YEAR} e il ${CFO_COMMENTARY_MAX_YEAR}.`,
      );
    }
    return periodYear;
  }
  if (periodYear !== null) throw new AgentReportError('AGENT_REPORT_PERIOD_NOT_ALLOWED', 'Questo rapporto non riguarda un anno.');
  return null;
}

/**
 * Chiede un rapporto: riga `queued` e lavoro accodato nella stessa transazione, richieste concorrenti in fila (lock
 * consultivo per azienda e compito). Prima chiude i rapporti rimasti a metà della stessa azienda e compito (lease
 * scaduto, coda persa), così un lavoro morto non blocca per sempre le richieste.
 * Errori: compito non ammesso (`AGENT_REPORT_TASK_NOT_ALLOWED`, anche un compito con soggetto chiesto dalla
 * pianificazione), uno già in coda o in corso (`AGENT_REPORT_PENDING`; per i compiti con soggetto: per lo stesso
 * soggetto), agente non registrato nell'azienda (`AGENT_REPORT_AGENT_MISSING`), soggetto mancante, di troppo o non
 * trovato nell'azienda (`AGENT_REPORT_SUBJECT_REQUIRED`, `AGENT_REPORT_SUBJECT_NOT_ALLOWED`,
 * `AGENT_REPORT_SUBJECT_NOT_FOUND`), candidato della posta non più in attesa (`AGENT_REPORT_SUBJECT_NOT_PENDING`),
 * trattativa chiusa o iniziativa in uno stato finale (`AGENT_REPORT_SUBJECT_CLOSED`), parere del CFO senza il margine dell'ultima versione
 * (`AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE`).
 */
export async function requestAgentReport(db: Database, send: AgentReportSend, input: RequestAgentReportInput): Promise<AgentReportRow> {
  // Errori di forma prima di aprire la transazione.
  requestSubject(input, checkedTaskKey(input.taskKey));
  requestPeriod(input, checkedTaskKey(input.taskKey));
  try {
    return await db.transaction((tx) => requestAgentReportIn(tx, send, input));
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
 * «Chiedi di nuovo» (puntata 65): un rapporto nuovo, chiesto a mano dal proprietario, con lo stesso compito, lo stesso
 * soggetto e lo stesso anno di un rapporto interrotto (`failed` con `WORKER_STOPPED`, `WORKER_LOST` o
 * `LEASE_EXPIRED`), sulla strada di sempre (`requestAgentReportIn`: lock, controlli del soggetto, uno solo in coda).
 * Il rapporto vecchio non cambia. La riga del rapporto vecchio si blocca `for update`: due richieste in corsa ne creano
 * uno solo, l'altra riceve `AGENT_REPORT_ALREADY_RESUMED` (anche dall'indice unico `agent_reports_resumes_uq`).
 * Ripreso è anche un rapporto seguito da uno successivo dello stesso compito e soggetto (pianificazione, battito o
 * richiesta a mano). Null se il rapporto non è dell'azienda.
 */
export async function resumeAgentReport(
  db: Database,
  send: AgentReportSend,
  input: { organizationId: string; reportId: string; userId: string; now: Date },
): Promise<AgentReportRow | null> {
  try {
    return await db.transaction(async (tx) => {
      const [old] = await tx
        .select()
        .from(agentReports)
        .where(and(eq(agentReports.organizationId, input.organizationId), eq(agentReports.id, input.reportId)))
        .for('update')
        .limit(1);
      if (!old) return null;
      if (old.status !== 'failed' || !isInterruptionCode(old.outcomeCode)) {
        throw new AgentReportError('AGENT_REPORT_NOT_INTERRUPTED', 'Il rapporto non è stato interrotto: non c’è nulla da riprendere.');
      }
      const resumedBy = await readResumedBy(tx, input.organizationId, [old]);
      const already = resumedBy.get(old.id);
      if (already) {
        throw new AgentReportError('AGENT_REPORT_ALREADY_RESUMED', 'Il rapporto è già stato ripreso.', already.id);
      }
      return requestAgentReportIn(tx, send, {
        organizationId: input.organizationId,
        taskKey: old.taskKey,
        now: input.now,
        userId: input.userId,
        leadId: old.leadId,
        mailCandidateId: old.mailCandidateId,
        opportunityId: old.opportunityId,
        initiativeId: old.initiativeId,
        agentTaskId: old.agentTaskId,
        periodYear: old.periodYear,
        resumesReportId: old.id,
      });
    });
  } catch (error) {
    if (isUniqueViolation(error) && uniqueConstraintOf(error) === 'agent_reports_resumes_uq') {
      throw new AgentReportError('AGENT_REPORT_ALREADY_RESUMED', 'Il rapporto è già stato ripreso.');
    }
    if (isUniqueViolation(error)) {
      throw new AgentReportError('AGENT_REPORT_PENDING', 'C’è già un rapporto in coda o in preparazione: aspetta il suo esito.');
    }
    throw error;
  }
}

/**
 * Per ogni rapporto interrotto, quello che lo ha ripreso: il rapporto con `resumes_report_id` uguale, altrimenti il
 * primo rapporto successivo (chiesto dopo la fine) con lo stesso compito e lo stesso soggetto. Una lettura sola.
 */
export async function readResumedBy(
  db: Executor,
  organizationId: string,
  reports: ReadonlyArray<Pick<AgentReportRow, 'id' | 'status' | 'outcomeCode'>>,
): Promise<Map<string, { id: string; requestedAt: string }>> {
  const ids = reports.filter((r) => r.status === 'failed' && isInterruptionCode(r.outcomeCode)).map((r) => r.id);
  const out = new Map<string, { id: string; requestedAt: string }>();
  if (ids.length === 0) return out;
  const rows = await db.execute<{ old_id: string; id: string; requested_at: string }>(sql`
    select o.id as old_id, n.id, n.requested_at::text as requested_at
    from agent_reports o
    cross join lateral (
      select r.id, r.requested_at from agent_reports r
      where r.organization_id = o.organization_id and r.id <> o.id
        and (r.resumes_report_id = o.id
          or (r.task_key = o.task_key and r.requested_at >= coalesce(o.finished_at, o.requested_at)
            and r.lead_id is not distinct from o.lead_id
            and r.mail_candidate_id is not distinct from o.mail_candidate_id
            and r.opportunity_id is not distinct from o.opportunity_id
            and r.initiative_id is not distinct from o.initiative_id
            and r.agent_task_id is not distinct from o.agent_task_id
            and r.period_year is not distinct from o.period_year))
      order by (r.resumes_report_id = o.id) desc nulls last, r.requested_at, r.id
      limit 1
    ) n
    where o.organization_id = ${organizationId} and o.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
  for (const row of rows) out.set(row.old_id, { id: row.id, requestedAt: new Date(row.requested_at).toISOString() });
  return out;
}

function checkedTaskKey(taskKey: string): AgentReportTaskKey {
  if (!isAgentReportTaskKey(taskKey) || !findModelTask(taskKey)) {
    throw new AgentReportError('AGENT_REPORT_TASK_NOT_ALLOWED', 'Rapporto non previsto per questo compito.');
  }
  return taskKey;
}

/**
 * La richiesta dentro una transazione già aperta (la usa anche il lotto dello smistamento, che crea più rapporti nella
 * stessa transazione): lock consultivo per azienda, compito e soggetto, chiusura dei rapporti rimasti a metà, controlli,
 * riga e lavoro accodato. Gli errori sono quelli di `requestAgentReport` (l'indice unico, qui, arriva com'è).
 */
export async function requestAgentReportIn(tx: Transaction, send: AgentReportSend, input: RequestAgentReportInput): Promise<AgentReportRow> {
  const { organizationId, now } = input;
  const taskKey = checkedTaskKey(input.taskKey);
  const task = findModelTask(taskKey);
  if (!task) throw new AgentReportError('AGENT_REPORT_TASK_NOT_ALLOWED', 'Rapporto non previsto per questo compito.');
  const { leadId, mailCandidateId, opportunityId, initiativeId, agentTaskId } = requestSubject(input, taskKey);
  const periodYear = requestPeriod(input, taskKey);
  const subjectId = leadId ?? mailCandidateId ?? opportunityId ?? initiativeId;
  if (input.origin === 'heartbeat') {
    // Compito aperto con una delega (puntata 80): il lock del governo prima di ogni altro, poi la delega deve valere.
    const hold = await lockAndReadTaskHold(tx, { organizationId, taskId: input.agentTaskId, now });
    if (hold !== null) {
      throw new AgentReportError('AGENT_REPORT_DELEGATION_NOT_VALID', 'La delega con cui il compito è stato aperto non vale: prendilo in carico per farlo proseguire.');
    }
  }
  const lockKey = agentTaskId !== null ? agentTaskUpdateLockKey(organizationId, agentTaskId) : agentReportLockKey(organizationId, taskKey, subjectId);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
  await expireStaleReports(tx, { organizationId, taskKey, now });
  if (agentTaskId !== null) await expireStaleReports(tx, { organizationId, agentTaskId, now });
  if (mailCandidateId !== null) {
    // Il candidato dell'azienda, ancora in attesa; la riga resta bloccata in condivisione fino alla fine, così non
    // cambia stato sotto la richiesta (accettarlo o scartarlo la blocca in scrittura e aspetta).
    const [candidate] = await tx
      .select({ id: mailLeadCandidates.id, status: mailLeadCandidates.status })
      .from(mailLeadCandidates)
      .where(and(eq(mailLeadCandidates.organizationId, organizationId), eq(mailLeadCandidates.id, mailCandidateId)))
      .for('share')
      .limit(1);
    if (!candidate) throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_FOUND', 'Candidato della posta non trovato.');
    if (candidate.status !== 'pending') {
      throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_PENDING', 'Il candidato è già stato deciso: non si smista più.');
    }
  }
  if (leadId !== null) {
    // Il lead dell'azienda (un altro, o di un'altra azienda, non si trova); la riga resta bloccata in condivisione
    // fino alla fine, così non sparisce sotto la richiesta (i lead non si cancellano, ma il vincolo lo dice comunque).
    const [lead] = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.organizationId, organizationId), eq(leads.id, leadId)))
      .for('share')
      .limit(1);
    if (!lead) throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_FOUND', 'Lead non trovato.');
  }
  if (opportunityId !== null) {
    // La trattativa dell'azienda, ancora aperta; la riga resta bloccata in condivisione fino alla fine, così non si
    // chiude sotto la richiesta (la chiusura la blocca in scrittura e aspetta).
    const [opportunity] = await tx
      .select({ id: opportunities.id, stage: opportunities.stage })
      .from(opportunities)
      .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, opportunityId)))
      .for('share')
      .limit(1);
    if (!opportunity) throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_FOUND', 'Trattativa non trovata.');
    if (opportunity.stage !== 'open' && opportunity.stage !== 'proposal') {
      throw new AgentReportError('AGENT_REPORT_SUBJECT_CLOSED', 'La trattativa è chiusa: niente bozza d’offerta, stima, parere né valutazione.');
    }
    if (taskKey === OFFER_REVIEW_TASK || taskKey === OFFER_ASSESSMENT_TASK) {
      // Il parere del CFO e la valutazione del CEO partono solo con il margine dell'ultima versione calcolato (la stessa
      // funzione dell'API): senza, non avrebbero i numeri su cui dare un parere.
      const { state } = await readOfferReviewMarginStateIn(tx, { organizationId, opportunityId, now });
      if (!state.available) {
        const who = taskKey === OFFER_REVIEW_TASK ? 'CFO' : 'CEO';
        throw new AgentReportError(
          'AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE',
          state.version === null
            ? `La trattativa non ha ancora una versione dell’offerta: il ${who} non ha un margine da guardare.`
            : `Il margine dell’ultima versione dell’offerta non si calcola: il ${who} non ha i numeri da guardare.`,
        );
      }
    }
  }
  if (initiativeId !== null) {
    // L'iniziativa dell'azienda, non in uno stato finale; la riga resta bloccata in condivisione fino alla fine, così
    // non si chiude sotto la richiesta (una transizione la blocca in scrittura e aspetta).
    const subject = await readInitiativeDossierSubject(tx, organizationId, initiativeId, { lock: true });
    if (subject === null) throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_FOUND', 'Iniziativa non trovata.');
    if (!subject.allowed) {
      throw new AgentReportError('AGENT_REPORT_SUBJECT_CLOSED', 'L’iniziativa è conclusa, respinta o annullata: niente dossier né pareri.');
    }
  }
  let heartbeatAuthor: string | null = null;
  if (agentTaskId !== null) {
    // Il compito dell'azienda, del responsabile del rapporto, non concluso; la riga resta bloccata in condivisione fino
    // alla fine, così stato e responsabile non cambiano sotto la richiesta.
    const [agentTask] = await tx
      .select({ id: agentTasks.id, status: agentTasks.status, agentKey: agentTasks.agentKey, heartbeatEnabled: agentTasks.heartbeatEnabled })
      .from(agentTasks)
      .where(and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.id, agentTaskId)))
      .for('share')
      .limit(1);
    if (!agentTask) throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_FOUND', 'Compito non trovato.');
    const status = agentTask.status as AgentTaskStatus;
    if (FINAL_AGENT_TASK_STATUSES.includes(status)) {
      throw new AgentReportError('AGENT_REPORT_SUBJECT_CLOSED', 'Il compito è concluso, respinto o annullato: niente aggiornamenti.');
    }
    if (status === 'proposed') {
      throw new AgentReportError('AGENT_REPORT_SUBJECT_NOT_OPEN', 'Il compito è solo proposto: accettalo prima di chiedere un aggiornamento.');
    }
    if (agentTask.agentKey !== task.agentKey) {
      throw new AgentReportError('AGENT_REPORT_SUBJECT_AGENT_MISMATCH', 'Il compito è affidato a un altro agente: l’aggiornamento è del suo responsabile.');
    }
    if (input.origin === 'heartbeat') {
      const [heartbeat] = await tx
        .select({ id: agentTaskHeartbeatVersions.id, enabled: agentTaskHeartbeatVersions.enabled, createdBy: agentTaskHeartbeatVersions.createdBy })
        .from(agentTaskHeartbeatVersions)
        .where(eq(agentTaskHeartbeatVersions.organizationId, organizationId))
        .orderBy(desc(agentTaskHeartbeatVersions.version))
        .limit(1);
      if (
        !heartbeat ||
        heartbeat.id !== input.heartbeatVersionId ||
        !heartbeat.enabled ||
        !agentTask.heartbeatEnabled ||
        !HEARTBEAT_TASK_STATUSES.includes(status)
      ) {
        throw new AgentReportError('AGENT_REPORT_HEARTBEAT_OFF', 'Il battito è spento, o è cambiato: il compito si rilegge al prossimo giro.');
      }
      // Ancora dovuto, sotto il lock del compito: due giri in corsa ne creano uno solo.
      const [last] = await tx
        .select({ requestedAt: agentReports.requestedAt })
        .from(agentReports)
        .where(and(eq(agentReports.organizationId, organizationId), eq(agentReports.agentTaskId, agentTaskId)))
        .orderBy(desc(agentReports.requestedAt))
        .limit(1);
      // Un messaggio del proprietario da leggere (in attesa di risposta, o che risponde alle domande) scritto dopo
      // l'ultima richiesta lo rende dovuto (puntate 87 e 98).
      const messages = await latestHeartbeatMessages(tx, organizationId, [agentTaskId]);
      // Gli errori di fila allungano l'attesa e al terzo fermano il battito (puntata 96): stessa regola del giro.
      const failures = (await readAgentTaskUpdateFailures(tx, organizationId, [agentTaskId])).get(agentTaskId)?.count ?? 0;
      // Domande senza risposta sullo stesso compito: si aspetta il proprietario (puntata 98), stessa regola del giro.
      const [questions] = await readOpenAgentTaskQuestions(tx, organizationId, { taskIds: [agentTaskId] });
      const waitsForAnswers = heartbeatWaitsForAnswers(questions);
      if (!heartbeatMayRequest(now, last ? new Date(last.requestedAt) : null, input.interval, messages.get(agentTaskId) ?? null, failures, waitsForAnswers)) {
        throw new AgentReportError(
          'AGENT_REPORT_HEARTBEAT_NOT_DUE',
          'L’ultimo aggiornamento del compito è recente, fa domande senza risposta, o gli ultimi non sono riusciti: il battito aspetta.',
        );
      }
      heartbeatAuthor = heartbeat.createdBy;
    }
  }
  let requestedBy: string;
  if (input.origin === 'heartbeat') {
    requestedBy = heartbeatAuthor as string;
  } else if (input.origin === 'scheduled') {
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
  // Un solo aggiornamento in coda o in corso per compito, qualunque sia l'agente (come l'indice unico).
  const [pending] = await tx
    .select({ id: agentReports.id })
    .from(agentReports)
    .where(
      and(
        eq(agentReports.organizationId, organizationId),
        agentTaskId === null ? eq(agentReports.taskKey, taskKey) : undefined,
        agentTaskId === null ? isNull(agentReports.agentTaskId) : eq(agentReports.agentTaskId, agentTaskId),
        leadId === null ? isNull(agentReports.leadId) : eq(agentReports.leadId, leadId),
        mailCandidateId === null ? isNull(agentReports.mailCandidateId) : eq(agentReports.mailCandidateId, mailCandidateId),
        opportunityId === null ? isNull(agentReports.opportunityId) : eq(agentReports.opportunityId, opportunityId),
        initiativeId === null ? isNull(agentReports.initiativeId) : eq(agentReports.initiativeId, initiativeId),
        inArray(agentReports.status, ['queued', 'running']),
      ),
    )
    .limit(1);
  if (pending) {
    throw new AgentReportError('AGENT_REPORT_PENDING', 'C’è già un rapporto in coda o in preparazione: aspetta il suo esito.', pending.id);
  }
  if (taskKey === WEEKLY_REVIEW_TASK && (await countWeeklyReviewInitiatives(tx, organizationId, now)) === 0) {
    // La rassegna della ricerca senza iniziative della settimana non ha niente da guardare: nulla nasce (il turno
    // pianificato si salta con `NOTHING_TO_REVIEW`).
    throw new AgentReportError(
      'AGENT_REPORT_NOTHING_TO_REVIEW',
      'Nessuna iniziativa da esaminare: né aperte né chiuse negli ultimi 7 giorni.',
    );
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
      origin: scheduled ? 'scheduled' : input.origin === 'heartbeat' ? 'heartbeat' : 'manual',
      scheduledFor: scheduled ? scheduled.scheduledFor : null,
      leadId,
      mailCandidateId,
      opportunityId,
      initiativeId,
      agentTaskId,
      periodYear,
      resumesReportId: input.origin === undefined || input.origin === 'manual' ? (input.resumesReportId ?? null) : null,
      commercialChainId: input.origin === undefined || input.origin === 'manual' ? (input.commercialChainId ?? null) : null,
    })
    .returning();
  if (!row) throw new Error('Rapporto non accodato');
  if (input.origin === 'heartbeat') {
    // Il battito ha creato l'aggiornamento: il salto del compito si svuota (la prossima volta che salta, si riscrive).
    const nowIso = now.toISOString();
    await tx
      .insert(agentTaskHeartbeatSkips)
      .values({
        organizationId,
        agentTaskId: input.agentTaskId,
        skipCode: null,
        since: nowIso,
        updatedAt: nowIso,
        heartbeatVersionId: input.heartbeatVersionId,
      })
      .onConflictDoUpdate({
        target: [agentTaskHeartbeatSkips.organizationId, agentTaskHeartbeatSkips.agentTaskId],
        set: { skipCode: null, since: nowIso, updatedAt: nowIso, heartbeatVersionId: input.heartbeatVersionId },
      });
  }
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
}

/**
 * Chiude i rapporti rimasti a metà: `running` con il lease scaduto ⇒ `failed LEASE_EXPIRED`; `queued` da oltre
 * `AGENT_REPORT_QUEUED_EXPIRY_SECONDS` ⇒ `failed QUEUE_EXPIRED`. Mai una nuova chiamata al modello. Senza azienda:
 * tutte le aziende (controllo periodico del worker). Restituisce le righe chiuse, solo con le colonne che servono ai
 * log (così il controllo all'avvio del worker funziona anche su un database con colonne nuove non ancora migrate).
 */
export type ExpiredAgentReport = Pick<AgentReportRow, 'id' | 'organizationId' | 'taskKey' | 'status' | 'outcomeCode'>;

const EXPIRED_COLUMNS = {
  id: agentReports.id,
  organizationId: agentReports.organizationId,
  taskKey: agentReports.taskKey,
  status: agentReports.status,
  outcomeCode: agentReports.outcomeCode,
};

export async function expireStaleReports(
  db: Pick<Transaction, 'update'>,
  input: { organizationId?: string; taskKey?: string; agentTaskId?: string; now: Date; queuedExpirySeconds?: number },
): Promise<ExpiredAgentReport[]> {
  const nowIso = input.now.toISOString();
  const queuedLimit = new Date(input.now.getTime() - (input.queuedExpirySeconds ?? AGENT_REPORT_QUEUED_EXPIRY_SECONDS) * 1000).toISOString();
  const scope = and(
    input.organizationId ? eq(agentReports.organizationId, input.organizationId) : undefined,
    input.taskKey ? eq(agentReports.taskKey, input.taskKey) : undefined,
    input.agentTaskId ? eq(agentReports.agentTaskId, input.agentTaskId) : undefined,
  );
  const leaseExpired = await db
    .update(agentReports)
    .set({ status: 'failed', outcomeCode: 'LEASE_EXPIRED', finishedAt: nowIso, leaseUntil: null })
    .where(and(scope, eq(agentReports.status, 'running'), lt(agentReports.leaseUntil, nowIso)))
    .returning(EXPIRED_COLUMNS);
  const queueExpired = await db
    .update(agentReports)
    .set({ status: 'failed', outcomeCode: 'QUEUE_EXPIRED', finishedAt: nowIso })
    .where(and(scope, eq(agentReports.status, 'queued'), lt(agentReports.requestedAt, queuedLimit)))
    .returning(EXPIRED_COLUMNS);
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
  /** Istanza del worker che lo prende (puntata 65): chiude il rapporto se si ferma o si perde. */
  workerInstanceId?: string | null;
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
    // Aggiornamento del battito su un compito aperto con una delega: si ricontrolla adesso, non solo all'accodamento.
    const [pending] = await tx
      .select({ origin: agentReports.origin, agentTaskId: agentReports.agentTaskId })
      .from(agentReports)
      .where(and(eq(agentReports.organizationId, claim.organizationId), eq(agentReports.id, claim.reportId), eq(agentReports.status, 'queued')))
      .limit(1);
    if (pending?.origin === 'heartbeat' && pending.agentTaskId !== null) {
      const hold = await lockAndReadTaskHold(tx, { organizationId: claim.organizationId, taskId: pending.agentTaskId, now: claim.now });
      if (hold !== null) throw new AgentReportError('AGENT_REPORT_DELEGATION_NOT_VALID', 'La delega del compito non vale più.');
    }
    const [row] = await tx
      .update(agentReports)
      .set({
        status: 'running',
        startedAt: nowIso,
        leaseUntil,
        input: claim.input,
        inputHash: payloadHash(claim.input),
        workerInstanceId: claim.workerInstanceId ?? null,
      })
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
      /** Esito dei controlli deterministici sulla risposta (obbligatorio per la qualificazione di un lead). */
      outputChecks?: JsonObject | null;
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
  input: {
    organizationId: string;
    reportId: string;
    now: Date;
    outcome: AgentReportOutcome;
    /**
     * Scritture del compito da fare nella stessa transazione che completa il rapporto (solo `completed`): le proposte di
     * compito del CEO (`applyTaskProposals`). Un errore annulla anche la chiusura: il rapporto resta `running` e il
     * controllo di scadenza lo chiude come gli altri.
     */
    onCompleted?: (tx: AgentReportTransaction, row: AgentReportRow) => Promise<void>;
  },
): Promise<AgentReportRow | null> {
  const { onCompleted } = input;
  if (onCompleted && input.outcome.status === 'completed') {
    return db.transaction(async (tx) => {
      const row = await finishAgentReportIn(tx, input);
      if (row) await onCompleted(tx, row);
      return row;
    });
  }
  return finishAgentReportIn(db, input);
}

export type AgentReportTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

async function finishAgentReportIn(
  db: Pick<AgentReportTransaction, 'update'>,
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
          outputChecks: outcome.outputChecks ?? null,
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
 * `queued → failed`, oppure `queued → denied` (`status: 'denied'`, per esempio il candidato della posta non è più in
 * attesa). Null se non è più `queued`.
 */
export async function failQueuedAgentReport(
  db: Database,
  input: { organizationId: string; reportId: string; now: Date; outcomeCode: string; status?: 'failed' | 'denied' },
): Promise<AgentReportRow | null> {
  const [row] = await db
    .update(agentReports)
    .set({ status: input.status ?? 'failed', outcomeCode: input.outcomeCode, finishedAt: input.now.toISOString() })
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
