import { and, asc, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import { initiatives, initiativeTransitions } from './generated/schema.js';
import type { Database } from './index.js';

// Registro delle iniziative (migrazione 0043): scritture che tengono insieme la riga e la sua storia. Ogni creazione e
// ogni cambio di stato scrivono la riga della storia nella stessa transazione (il database rifiuta il commit senza);
// i tetti li controlla chi chiama sotto il lock consultivo `iconweave:initiative-caps:<azienda>`, e il database di nuovo
// sotto lo stesso lock. Le regole del ciclo stanno in `initiative-rules.ts` di core; qui solo le scritture.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type InitiativeRow = typeof initiatives.$inferSelect;
export type InitiativeTransitionRow = typeof initiativeTransitions.$inferSelect;

/** Stati in cui un'iniziativa di ricerca conta nel tetto della ricerca contemporanea (come nella migrazione). */
const ACTIVE_RESEARCH = ['AUTHORIZED', 'IN_PROGRESS', 'UNDER_REVIEW', 'BLOCKED'];

/** Chiave del lock consultivo dei tetti delle iniziative (uguale a quella dei trigger della 0043). */
export const initiativeCapsLockKey = (organizationId: string) => `iconweave:initiative-caps:${organizationId}`;

/** Lock consultivo per azienda fino alla fine della transazione: creazioni e autorizzazioni passano una alla volta. */
export async function lockInitiativeCaps(tx: Executor, organizationId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${initiativeCapsLockKey(organizationId)}, 0))`);
}

/** Inizio e fine (esclusa) di un giorno `AAAA-MM-GG` nel fuso Europe/Rome, come istanti. */
async function romeDayBounds(db: Executor, day: string): Promise<{ from: string; to: string }> {
  const [row] = await db.execute<{ from: string; to: string }>(sql`
    select (${day}::date::timestamp at time zone 'Europe/Rome')::text as "from",
           ((${day}::date + 1)::timestamp at time zone 'Europe/Rome')::text as "to"`);
  if (!row) throw new Error('Limiti del giorno non calcolati');
  return row;
}

/** Iniziative autonome (origine diversa dal proprietario) create nel giorno `day` (fuso Europe/Rome). */
export async function countAutonomousInitiatives(db: Executor, organizationId: string, day: string): Promise<number> {
  const { from, to } = await romeDayBounds(db, day);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(initiatives)
    .where(
      and(
        eq(initiatives.organizationId, organizationId),
        ne(initiatives.origin, 'owner'),
        gte(initiatives.createdAt, from),
        lt(initiatives.createdAt, to),
      ),
    );
  return row?.n ?? 0;
}

/** Iniziative di ricerca autorizzate e non concluse (AUTHORIZED, IN_PROGRESS, UNDER_REVIEW, BLOCKED). */
export async function countActiveResearch(db: Executor, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(initiatives)
    .where(
      and(
        eq(initiatives.organizationId, organizationId),
        eq(initiatives.kind, 'research'),
        inArray(initiatives.status, ACTIVE_RESEARCH),
      ),
    );
  return row?.n ?? 0;
}

/** Chi fa il cambio di stato: un utente (il proprietario) o un agente. */
export type InitiativeActor = { userId: string } | { agentKey: string };

const actorColumns = (actor: InitiativeActor) =>
  'userId' in actor ? { actorUserId: actor.userId, actorAgentKey: null } : { actorUserId: null, actorAgentKey: actor.agentKey };

export interface InitiativeContent {
  title: string;
  objective: string;
  responsibleAgentKey: string;
  evidence: ReadonlyArray<{ source: string; certainty: string; note: string | null }>;
  risks: readonly string[];
  alternatives: readonly string[];
  maxCostEur: string | null;
  deadline: string | null;
  environment: string | null;
  completionCriterion: string | null;
  stopRule: string | null;
  leadId: string | null;
  opportunityId: string | null;
}

export interface InitiativeInsert extends InitiativeContent {
  organizationId: string;
  /**
   * Origine: `owner` dal proprietario (con `createdBy`), `ceo` o `rnd` da un agente (senza utente: la creazione è
   * dell'agente dell'origine). Oggi l'API crea solo `owner`; le altre servono alle prove del tetto giornaliero.
   */
  origin: 'owner' | 'ceo' | 'rnd';
  kind: 'strategic' | 'research';
  createdBy: string | null;
  now: Date;
}

/**
 * Nuova iniziativa in DRAFT con la sua prima riga di storia. Per un'origine autonoma il tetto giornaliero lo fa rispettare
 * il database sotto il lock consultivo (preso qui per primo, così il controllo di chi chiama e quello del database leggono
 * lo stesso conteggio).
 */
export async function insertInitiative(tx: Executor, input: InitiativeInsert): Promise<InitiativeRow> {
  if (input.origin !== 'owner') await lockInitiativeCaps(tx, input.organizationId);
  const at = input.now.toISOString();
  const [row] = await tx
    .insert(initiatives)
    .values({
      organizationId: input.organizationId,
      origin: input.origin,
      kind: input.kind,
      title: input.title,
      objective: input.objective,
      responsibleAgentKey: input.responsibleAgentKey,
      evidence: input.evidence,
      risks: input.risks,
      alternatives: input.alternatives,
      maxCostEur: input.maxCostEur,
      deadline: input.deadline,
      environment: input.environment,
      completionCriterion: input.completionCriterion,
      stopRule: input.stopRule,
      leadId: input.leadId,
      opportunityId: input.opportunityId,
      createdBy: input.createdBy,
      createdAt: at,
      updatedAt: at,
    })
    .returning();
  if (!row) throw new Error("Iniziativa non scritta");
  const actor: InitiativeActor = input.origin === 'owner' ? { userId: input.createdBy ?? '' } : { agentKey: input.origin };
  await tx.insert(initiativeTransitions).values({
    organizationId: input.organizationId,
    initiativeId: row.id,
    version: 1,
    fromStatus: null,
    toStatus: 'DRAFT',
    reason: null,
    ...actorColumns(actor),
    createdAt: at,
  });
  return row;
}

/**
 * Modifica del contenuto con il compare-and-set sulla versione attesa: undefined se la versione non è più quella (o
 * l'iniziativa non c'è). Lo stato in cui si modifica lo controlla il database (DRAFT, PROPOSED, EVALUATING).
 */
export async function updateInitiativeContent(
  tx: Executor,
  input: { organizationId: string; id: string; expectedVersion: number; changes: Partial<InitiativeContent>; now: Date },
): Promise<InitiativeRow | undefined> {
  const [row] = await tx
    .update(initiatives)
    .set({ ...input.changes, version: input.expectedVersion + 1, updatedAt: input.now.toISOString() })
    .where(
      and(
        eq(initiatives.organizationId, input.organizationId),
        eq(initiatives.id, input.id),
        eq(initiatives.version, input.expectedVersion),
      ),
    )
    .returning();
  return row;
}

export interface InitiativeTransitionInput {
  organizationId: string;
  id: string;
  expectedVersion: number;
  from: string;
  to: string;
  reason: string | null;
  actor: InitiativeActor;
  /** Solo per COMPLETED: il consuntivo, con il revisore (l'utente che chiude). */
  report?: { outcome: string; actualCostEur: string; decision: string; report: string; reviewedBy: string } | undefined;
  now: Date;
}

/**
 * Cambio di stato con il compare-and-set sulla versione e sullo stato letti, più la riga della storia nella stessa
 * transazione: undefined se nel frattempo è cambiato qualcosa. Transizioni ammesse, requisiti e tetto della ricerca li
 * controlla anche il database.
 */
export async function applyInitiativeTransition(tx: Executor, input: InitiativeTransitionInput): Promise<InitiativeRow | undefined> {
  if (input.to === 'AUTHORIZED') await lockInitiativeCaps(tx, input.organizationId);
  const at = input.now.toISOString();
  const report = input.report;
  const [row] = await tx
    .update(initiatives)
    .set({
      status: input.to,
      version: input.expectedVersion + 1,
      updatedAt: at,
      ...(report
        ? {
            outcome: report.outcome,
            actualCostEur: report.actualCostEur,
            decision: report.decision,
            report: report.report,
            reviewedBy: report.reviewedBy,
            completedAt: at,
          }
        : {}),
    })
    .where(
      and(
        eq(initiatives.organizationId, input.organizationId),
        eq(initiatives.id, input.id),
        eq(initiatives.version, input.expectedVersion),
        eq(initiatives.status, input.from),
      ),
    )
    .returning();
  if (!row) return undefined;
  await tx.insert(initiativeTransitions).values({
    organizationId: input.organizationId,
    initiativeId: row.id,
    version: row.version,
    fromStatus: input.from,
    toStatus: input.to,
    reason: input.reason,
    ...actorColumns(input.actor),
    createdAt: at,
  });
  return row;
}

/** Storia di un'iniziativa, dalla creazione. */
export async function initiativeHistory(db: Executor, organizationId: string, id: string): Promise<InitiativeTransitionRow[]> {
  return db
    .select()
    .from(initiativeTransitions)
    .where(and(eq(initiativeTransitions.organizationId, organizationId), eq(initiativeTransitions.initiativeId, id)))
    .orderBy(asc(initiativeTransitions.version));
}
