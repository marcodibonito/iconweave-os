import { and, type Database, desc, eq, schema, sql } from '@iconweave/database';
import { type AgentRecord, EMPTY_POLICY, type PolicySnapshot } from '@iconweave/governor';
import { AuditWriteError } from './errors.js';

// Accesso al database del governo delle azioni: lock per azienda, contesto del Governor, audit.

const { agents, auditEvents, organizationControls, policyVersions } = schema;

/** Transazione di Drizzle. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
export type Executor = Database | Transaction;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID_PATTERN.test(value);

/**
 * Lock consultivo per azienda, nella transazione. Condiviso: valutazioni, prenotazioni e reclami (possono andare
 * insieme). Esclusivo: modifiche della policy e arresto di emergenza. Così una prenotazione vede o tutta la modifica
 * o niente: mai una policy o un arresto cambiati a metà della decisione.
 */
export async function lockGovernance(tx: Transaction, organizationId: string, mode: 'shared' | 'exclusive') {
  const key = `iconweave:governance:${organizationId}`;
  await (mode === 'shared'
    ? tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`)
    : tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`));
}

/** Policy vigente: l'ultima versione salvata, oppure la versione 0 senza capability. */
export async function currentPolicy(db: Executor, organizationId: string): Promise<PolicySnapshot> {
  const [row] = await db
    .select({ version: policyVersions.version, document: policyVersions.document })
    .from(policyVersions)
    .where(eq(policyVersions.organizationId, organizationId))
    .orderBy(desc(policyVersions.version))
    .limit(1);
  // Il documento si valida nel Governor: un documento illeggibile nega tutto (POLICY_INVALID).
  return row ? { version: row.version, document: row.document as PolicySnapshot['document'] } : EMPTY_POLICY;
}

export async function emergencyStopActive(db: Executor, organizationId: string): Promise<boolean> {
  const [row] = await db
    .select({ active: organizationControls.emergencyStopActive })
    .from(organizationControls)
    .where(eq(organizationControls.organizationId, organizationId))
    .limit(1);
  return row?.active ?? false;
}

export async function findAgent(db: Executor, organizationId: string, key: unknown): Promise<AgentRecord | null> {
  if (typeof key !== 'string') return null;
  const [row] = await db
    .select({ id: agents.id, key: agents.key, active: agents.active })
    .from(agents)
    .where(and(eq(agents.organizationId, organizationId), eq(agents.key, key)))
    .limit(1);
  return row ?? null;
}

export interface GovernorContext {
  agent: AgentRecord | null;
  policy: PolicySnapshot;
  emergencyStop: boolean;
}

/** Contesto del Governor riletto dal database, a ogni valutazione. */
export async function loadContext(db: Executor, organizationId: string, agentKey: unknown): Promise<GovernorContext> {
  const agent = await findAgent(db, organizationId, agentKey);
  const policy = await currentPolicy(db, organizationId);
  const emergencyStop = await emergencyStopActive(db, organizationId);
  return { agent, policy, emergencyStop };
}

export type AuditInsert = typeof auditEvents.$inferInsert;

/**
 * Scrive una riga di audit. Se non riesce l'errore risale come `AuditWriteError`: chi chiama non prosegue
 * (e dentro una transazione questa si annulla insieme a ciò che l'audit doveva accompagnare).
 */
export async function writeAudit(db: Executor, row: AuditInsert): Promise<string> {
  try {
    const [created] = await db.insert(auditEvents).values(row).returning({ id: auditEvents.id });
    if (!created) throw new Error('audit senza identificativo');
    return created.id;
  } catch (error) {
    throw new AuditWriteError(error);
  }
}
