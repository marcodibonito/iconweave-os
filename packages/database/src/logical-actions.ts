import type { ActionSubject, ApprovalStatusValue, DecisionOutcome, LedgerStatus, RiskLevel } from '@iconweave/contracts';
import { actionSubjectCandidate, LOGICAL_ACTION_ID_PATTERN } from '@iconweave/contracts';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from './index.js';
import { agents, approvals, auditEvents, externalActionLedger } from './generated/schema.js';

// Letture delle azioni logiche (`logical_action_id`): l'unione degli identificativi del registro, dei consensi e
// dell'audit di UNA azienda, con per ciascuna l'ultima decisione del Governor, l'ultimo esito registrato, la riga del
// registro (al più una: vincolo `external_action_ledger_logical_action_uq`) e il consenso (al più uno:
// `approvals_logical_action_uq`). Una sola istruzione aggregata per tutto l'elenco, mai una lettura per riga; la scheda
// aggiunge la storia, le righe intere e il record del dominio indicato, sempre nella stessa transazione
// `repeatable read, read only`. Lo stato lo compone `composeAction` di `@iconweave/contracts`: qui solo i fatti.

export const LOGICAL_ACTIONS_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

type Executor = Pick<Database, 'execute' | 'select'>;

/** Fatti di un'azione logica come li dà il database (il resto lo calcola l'API con core e governor). */
export interface LogicalActionRecord {
  logicalActionId: string;
  operationType: string | null;
  riskLevel: RiskLevel | null;
  agentKey: string | null;
  resource: string | null;
  payloadHash: string | null;
  policyVersion: number | null;
  /** `details.effect` dell'ultima decisione del Governor (`read`/`effect`), se c'è. */
  decisionEffect: string | null;
  startedAt: string;
  lastActivityAt: string;
  startedOn: string;
  ledger: { id: string; status: LedgerStatus; manual: boolean } | null;
  approval: { id: string; status: ApprovalStatusValue; expiresAt: string | null } | null;
  lastDecision: { outcome: DecisionOutcome; ruleCode: string | null; reason: string | null; at: string } | null;
  lastResult: { status: string; code: string | null; reason: string | null; at: string } | null;
}

interface RawRow extends Record<string, unknown> {
  id: string;
  ledger_id: string | null;
  ledger_status: string | null;
  ledger_manual: boolean | null;
  ledger_operation: string | null;
  ledger_level: string | null;
  ledger_hash: string | null;
  ledger_policy: number | null;
  ledger_agent: string | null;
  approval_id: string | null;
  approval_status: string | null;
  approval_expires_at: string | null;
  approval_operation: string | null;
  approval_level: string | null;
  approval_hash: string | null;
  approval_policy: number | null;
  approval_agent: string | null;
  approval_resource: string | null;
  dec_outcome: string | null;
  dec_rule: string | null;
  dec_reason: string | null;
  dec_at: string | null;
  dec_agent: string | null;
  dec_operation: string | null;
  dec_level: string | null;
  dec_hash: string | null;
  dec_policy: number | null;
  dec_effect: string | null;
  dec_resource: string | null;
  res_status: string | null;
  res_code: string | null;
  res_reason: string | null;
  res_at: string | null;
  res_agent: string | null;
  res_operation: string | null;
  res_level: string | null;
  res_hash: string | null;
  started_at: string;
  last_at: string;
  started_on: string;
}

const iso = (value: string | null): string | null => (value === null ? null : new Date(value).toISOString());
const isoNotNull = (value: string): string => new Date(value).toISOString();

function toRecord(row: RawRow): LogicalActionRecord {
  return {
    logicalActionId: row.id,
    operationType: row.ledger_operation ?? row.approval_operation ?? row.dec_operation ?? row.res_operation,
    riskLevel: (row.ledger_level ?? row.approval_level ?? row.dec_level ?? row.res_level) as RiskLevel | null,
    agentKey: row.ledger_agent ?? row.approval_agent ?? row.dec_agent ?? row.res_agent,
    resource: row.approval_resource ?? row.dec_resource,
    payloadHash: row.ledger_hash ?? row.approval_hash ?? row.dec_hash ?? row.res_hash,
    policyVersion: row.ledger_policy ?? row.approval_policy ?? row.dec_policy,
    decisionEffect: row.dec_effect,
    startedAt: isoNotNull(row.started_at),
    lastActivityAt: isoNotNull(row.last_at),
    startedOn: row.started_on,
    ledger:
      row.ledger_id === null
        ? null
        : { id: row.ledger_id, status: row.ledger_status as LedgerStatus, manual: row.ledger_manual === true },
    approval:
      row.approval_id === null
        ? null
        : { id: row.approval_id, status: row.approval_status as ApprovalStatusValue, expiresAt: iso(row.approval_expires_at) },
    lastDecision:
      row.dec_at === null
        ? null
        : { outcome: row.dec_outcome as DecisionOutcome, ruleCode: row.dec_rule, reason: row.dec_reason, at: isoNotNull(row.dec_at) },
    lastResult:
      row.res_at === null || row.res_status === null
        ? null
        : { status: row.res_status, code: row.res_code, reason: row.res_reason, at: isoNotNull(row.res_at) },
  };
}

/**
 * Le azioni logiche di un'azienda (tutte, o una sola con `logicalActionId`) in UNA istruzione: identificativi come
 * unione di registro, consensi e audit (solo quelli nella forma ammessa), ultimo evento per tipo con `distinct on`,
 * riga del registro e consenso con il loro agente. Filtri, ordine e pagine li applica chi chiama sui dati composti,
 * così elenco e scheda seguono la stessa regola.
 */
export async function readLogicalActionRecordsIn(
  tx: Pick<Database, 'execute'>,
  input: { organizationId: string; logicalActionId?: string },
): Promise<LogicalActionRecord[]> {
  const { organizationId } = input;
  const only = input.logicalActionId;
  const pattern = LOGICAL_ACTION_ID_PATTERN.source;
  const byId = (column: string) => (only === undefined ? sql`` : sql` and ${sql.raw(column)} = ${only}`);
  const rows = await tx.execute<RawRow>(sql`
    with ids as (
      select logical_action_id as id from external_action_ledger where organization_id = ${organizationId}${byId('logical_action_id')}
      union
      select logical_action_id from approvals where organization_id = ${organizationId}${byId('logical_action_id')}
      union
      select logical_action_id from audit_events
       where organization_id = ${organizationId} and logical_action_id is not null${byId('logical_action_id')}
    ),
    ev as (
      select logical_action_id as id, min(created_at) as first_at, max(created_at) as last_at
        from audit_events
       where organization_id = ${organizationId} and logical_action_id is not null${byId('logical_action_id')}
       group by logical_action_id
    ),
    dec as (
      select distinct on (logical_action_id) logical_action_id as id, outcome, rule_code, reason, created_at, agent_key,
             operation_type, risk_level, payload_hash, policy_version, details->>'effect' as effect,
             details->>'resource' as resource
        from audit_events
       where organization_id = ${organizationId} and kind = 'governor_decision' and logical_action_id is not null${byId('logical_action_id')}
       order by logical_action_id, created_at desc, id desc
    ),
    res as (
      select distinct on (logical_action_id) logical_action_id as id, details->>'status' as status,
             details->>'code' as code, details->>'reason' as reason, created_at, agent_key, operation_type, risk_level,
             payload_hash
        from audit_events
       where organization_id = ${organizationId} and kind = 'action_result' and logical_action_id is not null${byId('logical_action_id')}
       order by logical_action_id, created_at desc, id desc
    )
    select ids.id,
           l.id as ledger_id, l.status as ledger_status, (l.reconciled_by is not null) as ledger_manual,
           l.operation_type as ledger_operation, l.risk_level as ledger_level, l.payload_hash as ledger_hash,
           l.policy_version as ledger_policy, la.key as ledger_agent,
           a.id as approval_id, a.status as approval_status, a.expires_at as approval_expires_at,
           a.operation_type as approval_operation, a.risk_level as approval_level, a.payload_hash as approval_hash,
           a.policy_version as approval_policy, aa.key as approval_agent, a.resource as approval_resource,
           dec.outcome as dec_outcome, dec.rule_code as dec_rule, dec.reason as dec_reason, dec.created_at as dec_at,
           dec.agent_key as dec_agent, dec.operation_type as dec_operation, dec.risk_level as dec_level,
           dec.payload_hash as dec_hash, dec.policy_version as dec_policy, dec.effect as dec_effect,
           dec.resource as dec_resource,
           res.status as res_status, res.code as res_code, res.reason as res_reason, res.created_at as res_at,
           res.agent_key as res_agent, res.operation_type as res_operation, res.risk_level as res_level,
           res.payload_hash as res_hash,
           s.started_at, s.last_at,
           ((s.started_at at time zone 'Europe/Rome')::date)::text as started_on
      from ids
      left join external_action_ledger l on l.organization_id = ${organizationId} and l.logical_action_id = ids.id
      left join agents la on la.organization_id = l.organization_id and la.id = l.agent_id
      left join approvals a on a.organization_id = ${organizationId} and a.logical_action_id = ids.id
      left join agents aa on aa.organization_id = a.organization_id and aa.id = a.agent_id
      left join ev on ev.id = ids.id
      left join dec on dec.id = ids.id
      left join res on res.id = ids.id
      cross join lateral (
        select least(ev.first_at, l.created_at, a.requested_at) as started_at,
               greatest(ev.last_at, l.updated_at, a.updated_at) as last_at
      ) s
     where ids.id ~ ${pattern}`);
  return rows.map(toRecord);
}

/** Tutte le azioni logiche dell'azienda, in una transazione di sola lettura. */
export async function readLogicalActionRecords(db: Database, organizationId: string): Promise<LogicalActionRecord[]> {
  return db.transaction((tx) => readLogicalActionRecordsIn(tx, { organizationId }), LOGICAL_ACTIONS_READ_TRANSACTION);
}

export type LogicalActionAuditRow = typeof auditEvents.$inferSelect;
export type LogicalActionLedgerRow = typeof externalActionLedger.$inferSelect;
export type LogicalActionApprovalRow = typeof approvals.$inferSelect;

export interface LogicalActionDetail {
  record: LogicalActionRecord;
  /** Eventi d'audit dell'azione, dal più vecchio. */
  events: LogicalActionAuditRow[];
  ledger: { entry: LogicalActionLedgerRow; agentKey: string } | null;
  approval: LogicalActionApprovalRow | null;
  /** Record del dominio indicato dall'azione logica, confermato nella stessa azienda. */
  subject: ActionSubject | null;
}

/** Il record indicato dalla forma dell'azione logica, se esiste nella stessa azienda (una lettura). */
async function readSubjectIn(tx: Pick<Database, 'execute'>, organizationId: string, logicalActionId: string): Promise<ActionSubject | null> {
  const candidate = actionSubjectCandidate(logicalActionId);
  if (candidate === null) return null;
  const { kind, id } = candidate;
  switch (kind) {
    case 'outbound_email': {
      const [row] = await tx.execute<{ id: string }>(sql`
        select id from outbound_emails where organization_id = ${organizationId} and id = ${id} and logical_action_id = ${logicalActionId}`);
      return row ? { kind, outboundEmailId: row.id } : null;
    }
    case 'invoice_payment': {
      const [row] = await tx.execute<{ id: string; invoice_id: string }>(sql`
        select id, invoice_id from invoice_payment_updates
         where organization_id = ${organizationId} and id = ${id} and logical_action_id = ${logicalActionId}`);
      return row ? { kind, updateId: row.id, invoiceId: row.invoice_id } : null;
    }
    case 'notification': {
      const [row] = await tx.execute<{ id: string }>(sql`
        select id from notification_messages where organization_id = ${organizationId} and id = ${id} and logical_action_id = ${logicalActionId}`);
      return row ? { kind, messageId: row.id } : null;
    }
    case 'calendar_deadline': {
      const [row] = await tx.execute<{ id: string }>(sql`select id from deadlines where organization_id = ${organizationId} and id = ${id}`);
      return row ? { kind, deadlineId: row.id } : null;
    }
    case 'calendar_sync': {
      const [row] = await tx.execute<{ id: string }>(sql`select id from calendar_sync_runs where organization_id = ${organizationId} and id = ${id}`);
      return row ? { kind, runId: row.id } : null;
    }
    case 'mail_import': {
      const [row] = await tx.execute<{ id: string }>(sql`select id from mail_runs where organization_id = ${organizationId} and id = ${id}`);
      return row ? { kind, runId: row.id } : null;
    }
    case 'fic_import': {
      const [row] = await tx.execute<{ id: string }>(sql`select id from import_runs where organization_id = ${organizationId} and id = ${id}`);
      return row ? { kind, runId: row.id } : null;
    }
  }
}

/**
 * Una sola azione logica con la storia, le righe intere di registro e consenso e il record del dominio: cinque letture
 * al più, nella stessa transazione di sola lettura. Null se l'azione non esiste in questa azienda.
 */
export async function readLogicalActionDetail(
  db: Database,
  input: { organizationId: string; logicalActionId: string },
): Promise<LogicalActionDetail | null> {
  if (!LOGICAL_ACTION_ID_PATTERN.test(input.logicalActionId)) return null;
  return db.transaction(async (tx: Executor) => {
    const [record] = await readLogicalActionRecordsIn(tx, input);
    if (!record) return null;
    const { organizationId, logicalActionId } = input;
    const events = await tx
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, organizationId), eq(auditEvents.logicalActionId, logicalActionId)))
      .orderBy(asc(auditEvents.createdAt), asc(auditEvents.id));
    const [ledgerRow] = await tx
      .select({ entry: externalActionLedger, agentKey: agents.key })
      .from(externalActionLedger)
      .innerJoin(agents, and(eq(agents.organizationId, externalActionLedger.organizationId), eq(agents.id, externalActionLedger.agentId)))
      .where(and(eq(externalActionLedger.organizationId, organizationId), eq(externalActionLedger.logicalActionId, logicalActionId)));
    const [approval] = await tx
      .select()
      .from(approvals)
      .where(and(eq(approvals.organizationId, organizationId), eq(approvals.logicalActionId, logicalActionId)));
    const subject = await readSubjectIn(tx, organizationId, logicalActionId);
    return { record, events, ledger: ledgerRow ?? null, approval: approval ?? null, subject };
  }, LOGICAL_ACTIONS_READ_TRANSACTION);
}

/** Le righe intere del registro di alcune azioni logiche, con l'agente (una lettura per pagina). */
export async function readLedgerRowsByLogicalIds(
  db: Pick<Database, 'select'>,
  organizationId: string,
  logicalActionIds: readonly string[],
): Promise<Array<{ entry: LogicalActionLedgerRow; agentKey: string }>> {
  if (logicalActionIds.length === 0) return [];
  return db
    .select({ entry: externalActionLedger, agentKey: agents.key })
    .from(externalActionLedger)
    .innerJoin(agents, and(eq(agents.organizationId, externalActionLedger.organizationId), eq(agents.id, externalActionLedger.agentId)))
    .where(
      and(
        eq(externalActionLedger.organizationId, organizationId),
        inArray(externalActionLedger.logicalActionId, [...logicalActionIds]),
      ),
    );
}
