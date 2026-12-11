import { randomUUID } from 'node:crypto';
import { findDelegationActivity } from '@iconweave/core';
import { asc, count, type Database, desc, eq, lockDelegationGates, readDelegationGates, schema } from '@iconweave/database';
import {
  isDelegationCommand,
  type PolicyActor,
  type PolicyCommand,
  type PolicyDocument,
  type PolicyErrorCode,
  planPolicyChange,
  type PolicySnapshot,
} from '@iconweave/governor';
import { GovernanceError } from './errors.js';
import { currentPolicy, findAgent, lockGovernance, writeAudit } from './store.js';

const { agents, policyVersions } = schema;

export interface PolicyChangeInput {
  organizationId: string;
  actor: PolicyActor;
  expectedVersion: number;
  command: PolicyCommand;
  reason: string;
  evidence: string | null;
  now: Date;
}

export interface PolicyVersionRecord {
  version: number;
  document: PolicyDocument;
  changeKind: 'loosening' | 'restriction';
  actorKind: 'owner' | 'agent';
  actorUserId: string | null;
  actorAgentKey: string | null;
  reason: string;
  evidence: string | null;
  changes: string[];
  createdAt: string;
}

export class PolicyChangeError extends GovernanceError {
  constructor(
    readonly policyCode: PolicyErrorCode,
    message: string,
    /** Gate senza un verbale valido (`DELEGATION_GATE_MISSING`). */
    readonly missingGates: readonly string[] = [],
  ) {
    super(policyCode, message);
    this.name = 'PolicyChangeError';
  }
}

const isUniqueViolation = (error: unknown): boolean => {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    if ((current as { code?: unknown }).code === '23505') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
};

/**
 * Modifica della policy con compare-and-set sulla versione attesa. Le regole sono nel Governor (puro):
 * l'agente può solo restringere, l'allentamento è del proprietario con motivazione ed evidenze.
 * Riuscita ⇒ versione nuova e audit nella stessa transazione. Rifiuto ⇒ audit del rifiuto, policy invariata.
 * Il lock esclusivo per azienda la ordina rispetto alle prenotazioni del Gateway e agli usi delle deleghe. Per una delega
 * l'identificativo nasce qui e i verbali dei gate si leggono nella stessa transazione, fermi fino alla fine.
 */
export async function changePolicy(db: Database, input: PolicyChangeInput): Promise<PolicyVersionRecord> {
  const { organizationId, actor } = input;
  const actorAgent = actor.kind === 'agent' ? await findAgent(db, organizationId, actor.agentKey) : null;
  if (actor.kind === 'agent' && !actorAgent) {
    throw new PolicyChangeError('AGENT_UNKNOWN', "L'agente che chiede la modifica non è registrato.");
  }
  const actorColumns = {
    actorKind: actor.kind,
    actorUserId: actor.kind === 'owner' ? actor.userId : null,
    agentKey: actor.kind === 'agent' ? actor.agentKey : null,
  } as const;

  let outcome: { ok: true; record: PolicyVersionRecord } | { ok: false; code: PolicyErrorCode; message: string; version: number; missingGates?: string[] };
  try {
    outcome = await db.transaction(async (tx) => {
      await lockGovernance(tx, organizationId, 'exclusive');
      const current = await currentPolicy(tx, organizationId);
      const known = await tx.select({ key: agents.key }).from(agents).where(eq(agents.organizationId, organizationId));
      const { command } = input;
      let delegation: { newId: string; gates: Awaited<ReturnType<typeof readDelegationGates>> } | undefined;
      if (isDelegationCommand(command)) {
        const key =
          command.kind === 'grant_delegation'
            ? command.delegation.activity
            : current.document.delegations?.find((d) => d.id === command.delegationId)?.activity;
        const activity = findDelegationActivity(key);
        if (activity) await lockDelegationGates(tx, organizationId, activity);
        delegation = { newId: randomUUID(), gates: await readDelegationGates(tx, organizationId) };
      }
      const plan = planPolicyChange({
        current,
        expectedVersion: input.expectedVersion,
        actor,
        command: input.command,
        reason: input.reason,
        evidence: input.evidence,
        now: input.now,
        knownAgentKeys: known.map((row) => row.key),
        ...(delegation ? { delegation } : {}),
      });
      if (!plan.ok) return { ok: false, code: plan.code, message: plan.message, version: current.version, missingGates: plan.missingGates ?? [] };
      const changes = [...plan.classification.loosenings, ...plan.classification.restrictions];
      const [row] = await tx
        .insert(policyVersions)
        .values({
          organizationId,
          version: plan.version,
          document: plan.document,
          changeKind: plan.changeKind,
          actorKind: actor.kind,
          actorUserId: actor.kind === 'owner' ? actor.userId : null,
          actorAgentId: actorAgent?.id ?? null,
          reason: input.reason.trim(),
          evidence: input.evidence?.trim() || null,
          changes,
        })
        .returning();
      if (!row) throw new Error('versione della policy non salvata');
      await writeAudit(tx, {
        organizationId,
        kind: 'policy_changed',
        ...actorColumns,
        policyVersion: plan.version,
        reason: input.reason.trim(),
        details: { changeKind: plan.changeKind, changes, command: input.command.kind, previousVersion: current.version },
      });
      return {
        ok: true,
        record: {
          version: row.version,
          document: plan.document,
          changeKind: plan.changeKind,
          actorKind: actor.kind,
          actorUserId: row.actorUserId,
          actorAgentKey: actor.kind === 'agent' ? actor.agentKey : null,
          reason: row.reason,
          evidence: row.evidence,
          changes,
          createdAt: new Date(row.createdAt).toISOString(),
        },
      } as const;
    });
  } catch (error) {
    // Due modifiche sulla stessa versione: il vincolo di unicità è l'ultima difesa del compare-and-set.
    if (!isUniqueViolation(error)) throw error;
    outcome = { ok: false, code: 'POLICY_VERSION_CONFLICT', message: 'La policy è cambiata nel frattempo.', version: -1 };
  }
  if (outcome.ok) return outcome.record;

  await writeAudit(db, {
    organizationId,
    kind: 'policy_change_rejected',
    ...actorColumns,
    ruleCode: outcome.code,
    policyVersion: outcome.version >= 0 ? outcome.version : null,
    reason: outcome.message,
    details: { command: input.command, expectedVersion: input.expectedVersion, ...(outcome.missingGates?.length ? { missingGates: outcome.missingGates } : {}) },
  });
  throw new PolicyChangeError(outcome.code, outcome.message, outcome.missingGates);
}

/** Storia delle versioni, dalla più recente. */
export async function policyHistory(
  db: Database,
  organizationId: string,
  page: { limit: number; offset: number },
): Promise<{ items: PolicyVersionRecord[]; total: number }> {
  const where = eq(policyVersions.organizationId, organizationId);
  const [totalRow] = await db.select({ n: count() }).from(policyVersions).where(where);
  const rows = await db
    .select({ version: policyVersions, agentKey: agents.key })
    .from(policyVersions)
    .leftJoin(agents, eq(agents.id, policyVersions.actorAgentId))
    .where(where)
    .orderBy(desc(policyVersions.version), asc(policyVersions.id))
    .limit(page.limit)
    .offset(page.offset);
  return {
    total: totalRow?.n ?? 0,
    items: rows.map(({ version: row, agentKey }) => ({
      version: row.version,
      document: row.document as PolicyDocument,
      changeKind: row.changeKind as PolicyVersionRecord['changeKind'],
      actorKind: row.actorKind as PolicyVersionRecord['actorKind'],
      actorUserId: row.actorUserId,
      actorAgentKey: agentKey,
      reason: row.reason,
      evidence: row.evidence,
      changes: row.changes as string[],
      createdAt: new Date(row.createdAt).toISOString(),
    })),
  };
}

export type { PolicySnapshot };
