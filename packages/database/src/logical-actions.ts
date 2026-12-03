import type {
  ActionEffect,
  ActionState,
  ActionSubject,
  ApprovalStatusValue,
  DecisionOutcome,
  LedgerStatus,
  RiskLevel,
} from '@iconweave/contracts';
import { actionSubjectCandidate, LOGICAL_ACTION_ID_PATTERN } from '@iconweave/contracts';
import { and, asc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import type { Database } from './index.js';
import { agents, approvals, auditEvents, externalActionLedger } from './generated/schema.js';

// Letture delle azioni logiche (`logical_action_id`): l'unione degli identificativi del registro, dei consensi e
// dell'audit di UNA azienda, con per ciascuna l'ultima decisione del Governor, l'ultimo esito registrato, la riga del
// registro (al più una: vincolo `external_action_ledger_logical_action_uq`) e il consenso (al più uno:
// `approvals_logical_action_uq`). L'elenco (`readLogicalActionPageIn`, puntata 72) fa calcolare al database stato,
// filtri, ordine, totale e pagina con le stesse regole di `composeAction` (copiate ramo per ramo in `actionStateSql`,
// provate uguali su PostgreSQL reale), poi legge i fatti delle sole azioni della pagina: due istruzioni, mai una lettura
// per riga; la scheda aggiunge la storia, le righe intere e il record del dominio indicato, sempre nella stessa
// transazione `repeatable read, read only`. Lo stato mostrato lo compone ancora `composeAction` di
// `@iconweave/contracts` sui fatti.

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
 * La forma ammessa dell'identificativo (`LOGICAL_ACTION_ID_PATTERN`, `^[classe]{1,N}$`) detta al database come lunghezza
 * più «nessun carattere fuori dalla classe». Stesso insieme di stringhe, ma senza la ripetizione limitata `{1,200}`,
 * che nel motore delle espressioni regolari di PostgreSQL costa decine di microsecondi a stringa: sull'audit di
 * un'azienda (180000 righe) erano circa 10 secondi (misurato nella puntata 72). Ricavata dal modello di
 * `@iconweave/contracts`, così le due regole non si separano; un modello di forma diversa ferma il caricamento.
 */
export const LOGICAL_ACTION_ID_FORM = (() => {
  const match = /^\^\[([^\]]+)\]\{1,(\d+)\}\$$/.exec(LOGICAL_ACTION_ID_PATTERN.source);
  if (match === null || LOGICAL_ACTION_ID_PATTERN.flags !== '') {
    throw new Error("Forma dell'identificativo dell'azione logica non riconosciuta: aggiorna LOGICAL_ACTION_ID_FORM");
  }
  return { outsideClass: `[^${match[1]}]`, maxLength: Number(match[2]) };
})();

/** Quali azioni logiche leggere: tutte, una sola o un elenco (la pagina). */
interface LogicalActionScope {
  organizationId: string;
  logicalActionId?: string;
  logicalActionIds?: readonly string[];
}

/**
 * L'istruzione dei fatti di tutte le azioni logiche di un'azienda (o di quelle indicate): identificativi come unione di
 * registro, consensi e audit (solo quelli nella forma ammessa), ultimo evento per tipo con `distinct on`, riga del
 * registro e consenso con il loro agente. Una colonna per fatto (`RawRow`): la usa così com'è la lettura dei record e,
 * come sottoquery, la lettura della pagina che ne ricava lo stato.
 */
function logicalActionFactsSql(scope: LogicalActionScope): SQL {
  const { organizationId } = scope;
  const only = scope.logicalActionId;
  const list = scope.logicalActionIds;
  const byId = (column: string): SQL => {
    const filters: SQL[] = [];
    if (only !== undefined) filters.push(sql` and ${sql.raw(column)} = ${only}`);
    if (list !== undefined) {
      filters.push(sql` and ${sql.raw(column)} = any(array[${sql.join(list.map((id) => sql`${id}::text`), sql`, `)}]::text[])`);
    }
    return sql.join(filters, sql``);
  };
  return sql`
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
     where char_length(ids.id) between 1 and ${LOGICAL_ACTION_ID_FORM.maxLength}
       and ids.id !~ ${LOGICAL_ACTION_ID_FORM.outsideClass}`;
}

/**
 * Le azioni logiche di un'azienda (tutte, una sola con `logicalActionId` o quelle di `logicalActionIds`) in UNA
 * istruzione. Filtri, ordine e pagine dell'elenco li fa `readLogicalActionPageIn`; la scheda legge una sola azione.
 */
export async function readLogicalActionRecordsIn(
  tx: Pick<Database, 'execute'>,
  input: LogicalActionScope,
): Promise<LogicalActionRecord[]> {
  if (input.logicalActionIds !== undefined && input.logicalActionIds.length === 0) return [];
  const rows = await tx.execute<RawRow>(logicalActionFactsSql(input));
  return rows.map(toRecord);
}

// ---------------------------------------------------------------------------------------------------------------
// Pagina dell'elenco: stato, filtri, ordine, totale e pagina calcolati dal database.
// ---------------------------------------------------------------------------------------------------------------

/** Operazioni del registro di `packages/core` per lettura o effetto (chi chiama le ricava da `OPERATIONS`). */
export interface LogicalActionRegistry {
  read: readonly string[];
  effect: readonly string[];
}

/** Filtri dell'elenco, gli stessi di `actionMatches` di `@iconweave/contracts`. */
export interface LogicalActionFilters {
  state?: ActionState;
  operationType?: string;
  agentKey?: string;
  level?: RiskLevel;
  effect?: ActionEffect;
  /** Giorno d'inizio (`AAAA-MM-GG`, Europe/Rome), estremi compresi. */
  from?: string;
  to?: string;
}

/** Ciò che il database ha calcolato per una riga della pagina (per le prove di equivalenza con `composeAction`). */
export interface LogicalActionKey {
  logicalActionId: string;
  state: ActionState;
  effect: ActionEffect | null;
  startedOn: string;
}

export interface LogicalActionPage {
  /** Azioni che passano i filtri, su tutte le pagine. */
  total: number;
  /** I fatti delle azioni della pagina, nell'ordine dell'elenco. */
  records: LogicalActionRecord[];
  /** Stato, effetto e giorno d'inizio calcolati dal database, nello stesso ordine di `records`. */
  keys: LogicalActionKey[];
}

const ms = (column: string): SQL => sql.raw(`date_trunc('milliseconds', ${column})`);
const textArray = (values: readonly string[]): SQL =>
  sql`array[${sql.join(values.map((value) => sql`${value}::text`), sql`, `)}]::text[]`;

/**
 * I soli fatti che decidono stato, filtri e ordine di TUTTE le azioni logiche di un'azienda, con gli stessi nomi di
 * colonna di `logicalActionFactsSql` e la stessa scelta dei fatti (identificativi come unione di registro, consensi e
 * audit nella forma ammessa; ultima decisione e ultimo risultato per `created_at desc, id desc`; inizio come il primo
 * evento noto). Più stretta per i volumi alti: l'audit si legge UNA volta, in un solo ordinamento per azione (byte per
 * byte, collazione C: stessi gruppi, senza i confronti della collazione del database) e dal più recente, da cui escono
 * insieme il primo evento e l'ultima decisione e l'ultimo risultato (`array_agg … filter`, primo elemento); gli
 * identificativi si uniscono dopo l'aggregazione e motivi, regole, impronte e risorse non si leggono affatto.
 */
function logicalActionKeyFactsSql(organizationId: string): SQL {
  const latest = (column: string, kind: 'governor_decision' | 'action_result'): SQL =>
    sql.raw(`(array_agg(${column} order by created_at desc, id desc) filter (where kind = '${kind}'))[1]`);
  return sql`
    with ev as (
      -- la forma ammessa si controlla qui, sull'audit: registro e consensi la impongono già con un CHECK
      -- (i vincoli *_logical_action_id_ck); in fondo all'unione renderebbe cieche le stime del pianificatore
      select (logical_action_id collate "C") collate "default" as id,
             min(created_at) as first_at,
             ${latest('outcome', 'governor_decision')} as dec_outcome,
             ${latest('created_at', 'governor_decision')} as dec_at,
             ${latest("details->>'effect'", 'governor_decision')} as dec_effect,
             ${latest('agent_key', 'governor_decision')} as dec_agent,
             ${latest('operation_type', 'governor_decision')} as dec_operation,
             ${latest('risk_level', 'governor_decision')} as dec_level,
             ${latest("details->>'status'", 'action_result')} as res_status,
             ${latest('created_at', 'action_result')} as res_at,
             ${latest('agent_key', 'action_result')} as res_agent,
             ${latest('operation_type', 'action_result')} as res_operation,
             ${latest('risk_level', 'action_result')} as res_level
        from audit_events
       where organization_id = ${organizationId} and logical_action_id is not null
         and char_length(logical_action_id) between 1 and ${LOGICAL_ACTION_ID_FORM.maxLength}
         and logical_action_id !~ ${LOGICAL_ACTION_ID_FORM.outsideClass}
       group by logical_action_id collate "C"
    ),
    ids as (
      select id from ev
      union
      select logical_action_id from external_action_ledger where organization_id = ${organizationId}
      union
      select logical_action_id from approvals where organization_id = ${organizationId}
    )
    select ids.id,
           l.id as ledger_id, l.status as ledger_status, (l.reconciled_by is not null) as ledger_manual,
           l.operation_type as ledger_operation, l.risk_level as ledger_level, la.key as ledger_agent,
           a.id as approval_id, a.status as approval_status, a.expires_at as approval_expires_at,
           a.operation_type as approval_operation, a.risk_level as approval_level, aa.key as approval_agent,
           ev.dec_outcome, ev.dec_at, ev.dec_effect, ev.dec_agent, ev.dec_operation, ev.dec_level,
           ev.res_status, ev.res_at, ev.res_agent, ev.res_operation, ev.res_level,
           s.started_at,
           ((s.started_at at time zone 'Europe/Rome')::date)::text as started_on
      from ids
      left join external_action_ledger l on l.organization_id = ${organizationId} and l.logical_action_id = ids.id
      left join agents la on la.organization_id = l.organization_id and la.id = l.agent_id
      left join approvals a on a.organization_id = ${organizationId} and a.logical_action_id = ids.id
      left join agents aa on aa.organization_id = a.organization_id and aa.id = a.agent_id
      left join ev on ev.id = ids.id
      cross join lateral (select least(ev.first_at, l.created_at, a.requested_at) as started_at) s`;
}

/**
 * Lo stato di un'azione logica in SQL sui fatti di `logicalActionKeyFactsSql` (alias `f`, con `registry_effect`): la stessa
 * regola di `actionStateOf` di `@iconweave/contracts`, ramo per ramo e nello stesso ordine. Un ramo che in TypeScript non
 * corrisponde (stato sconosciuto della riga o del consenso) prosegue al successivo, come lo `switch` senza `return`.
 * Gli istanti si confrontano al millesimo troncato, come `Date.parse` sulle date in ISO che legge la composizione; la
 * scadenza del consenso con l'orologio dell'API (`now`), mai `now()` del database, come `approvalTimeExpired`.
 */
function actionStateSql(now: Date): SQL {
  const resultAfterDecision = sql`(f.res_at is not null and f.res_status is not null
    and (f.dec_at is null or ${ms('f.res_at')} >= ${ms('f.dec_at')}))`;
  return sql`case
    when f.ledger_id is not null and f.ledger_status = 'PENDING' then 'queued'
    when f.ledger_id is not null and f.ledger_status = 'EXECUTING' then 'executing'
    when f.ledger_id is not null and f.ledger_status in ('COMPLETED', 'FAILED') and f.ledger_manual then 'manually_reconciled'
    when f.ledger_id is not null and f.ledger_status = 'COMPLETED' then 'completed'
    when f.ledger_id is not null and f.ledger_status = 'FAILED' then 'failed'
    when f.ledger_id is not null and f.ledger_status = 'UNKNOWN' then 'uncertain'
    when f.ledger_id is not null and f.ledger_status = 'RECONCILING' then 'reconciling'
    when f.ledger_id is not null and f.ledger_status = 'CANCELLED' then 'cancelled'
    when f.approval_id is not null and f.approval_status = 'PENDING' then 'awaiting_approval'
    when f.approval_id is not null and f.approval_status = 'REJECTED' then 'rejected'
    when f.approval_id is not null and f.approval_status = 'EXPIRED' then 'approval_expired'
    when f.approval_id is not null and f.approval_status = 'REVOKED' then 'approval_revoked'
    when f.approval_id is not null and f.approval_status = 'APPROVED'
         and (f.approval_expires_at is null or ${ms('f.approval_expires_at')} <= ${now.toISOString()}::timestamptz)
      then 'approval_expired'
    when f.approval_id is not null and f.approval_status = 'APPROVED' then 'approved_not_executed'
    when f.approval_id is not null and f.approval_status = 'CONSUMED' then 'no_outcome'
    when f.dec_at is not null and f.dec_outcome = 'DENY' then 'denied'
    when ${resultAfterDecision} and f.res_status = 'READ_COMPLETED' then 'completed'
    when ${resultAfterDecision} and f.res_status = 'READ_FAILED' then 'failed'
    when ${resultAfterDecision} and f.res_status in ('PRECONDITION_FAILED', 'PROVIDER_NOT_REGISTERED') then 'blocked'
    when f.dec_at is not null and f.dec_outcome = 'ALLOW' and coalesce(f.registry_effect, f.dec_effect) = 'read' then 'executing'
    else 'no_outcome'
  end`;
}

/**
 * Una pagina dell'elenco delle azioni logiche: il database ricava per ogni azione stato, operazione, agente, livello,
 * lettura o effetto e giorno d'inizio (le stesse regole di `actionStateOf`, `actionEffectOf` e dei campi di
 * `composeAction`), applica i filtri di `actionMatches`, ordina come `compareActions` (prima le incerte, poi dalla più
 * recente al millesimo, poi l'identificativo byte per byte, `collate "C"`, come il confronto tra stringhe di JavaScript
 * sugli identificativi ASCII), conta e taglia la pagina; poi legge i fatti delle sole azioni della pagina. Due istruzioni
 * nella transazione di chi chiama (`LOGICAL_ACTIONS_READ_TRANSACTION`): totale e pagina vedono gli stessi dati. Lo stato
 * mostrato lo compone ancora `composeAction` sui fatti; le prove controllano che sia identico a quello calcolato qui.
 */
export async function readLogicalActionPageIn(
  tx: Pick<Database, 'execute'>,
  input: {
    organizationId: string;
    filters: LogicalActionFilters;
    limit: number;
    offset: number;
    /** Orologio dell'API, per la scadenza dei consensi. */
    now: Date;
    registry: LogicalActionRegistry;
  },
): Promise<LogicalActionPage> {
  const { organizationId, filters, limit, offset, now, registry } = input;
  const conditions: SQL[] = [sql`true`];
  if (filters.state) conditions.push(sql`k.state = ${filters.state}`);
  if (filters.operationType) conditions.push(sql`k.operation_type = ${filters.operationType}`);
  if (filters.agentKey) conditions.push(sql`k.agent_key = ${filters.agentKey}`);
  if (filters.level) conditions.push(sql`k.risk_level = ${filters.level}`);
  if (filters.effect) conditions.push(sql`k.effect = ${filters.effect}`);
  if (filters.from) conditions.push(sql`k.started_on >= ${filters.from}`);
  if (filters.to) conditions.push(sql`k.started_on <= ${filters.to}`);
  const order = sql`(k.state in ('uncertain', 'reconciling')) desc, ${ms('k.started_at')} desc, k.id collate "C" asc`;
  const [row] = await tx.execute<{ total: number; page: LogicalActionKey[] | string }>(sql`
    with facts as (
      select f0.*,
             coalesce(f0.ledger_operation, f0.approval_operation, f0.dec_operation, f0.res_operation) as operation_type
        from (${logicalActionKeyFactsSql(organizationId)}) f0
    ),
    registered as (
      select facts.*,
             case when facts.operation_type = any(${textArray(registry.read)}) then 'read'
                  when facts.operation_type = any(${textArray(registry.effect)}) then 'effect' end as registry_effect
        from facts
    ),
    keyed as (
      select f.id, f.operation_type, f.started_at, f.started_on,
             ${actionStateSql(now)} as state,
             coalesce(f.registry_effect,
                      case when f.ledger_id is not null then 'effect' end,
                      case when f.dec_effect in ('read', 'effect') then f.dec_effect end) as effect,
             coalesce(f.ledger_agent, f.approval_agent, f.dec_agent, f.res_agent) as agent_key,
             coalesce(f.ledger_level, f.approval_level, f.dec_level, f.res_level) as risk_level
        from registered f
    ),
    filtered as (
      select k.* from keyed k where ${sql.join(conditions, sql` and `)}
    ),
    page as (
      select k.id, k.state, k.effect, k.started_on, row_number() over (order by ${order}) as position
        from filtered k
       order by ${order}
       limit ${limit} offset ${offset}
    )
    select (select count(*)::int from filtered) as total,
           coalesce((select json_agg(json_build_object('logicalActionId', p.id, 'state', p.state, 'effect', p.effect,
                                                       'startedOn', p.started_on) order by p.position)
                       from page p), '[]'::json) as page`);
  const keys: LogicalActionKey[] = typeof row?.page === 'string' ? (JSON.parse(row.page) as LogicalActionKey[]) : (row?.page ?? []);
  const found = await readLogicalActionRecordsIn(tx, { organizationId, logicalActionIds: keys.map((key) => key.logicalActionId) });
  const byId = new Map(found.map((record) => [record.logicalActionId, record]));
  const records = keys.map((key) => {
    const record = byId.get(key.logicalActionId);
    // Stessa transazione `repeatable read`: un'azione della pagina c'è anche nella seconda lettura.
    if (record === undefined) throw new Error(`Azione logica della pagina non trovata: ${key.logicalActionId}`);
    return record;
  });
  return { total: row?.total ?? 0, records, keys };
}

/**
 * Memoria per gli ordinamenti della pagina, solo dentro la sua transazione (`set local`): con il valore predefinito di
 * PostgreSQL (4 MB) l'ultimo evento per azione e tipo e l'ordine dell'elenco si ordinano su disco già a 180000 eventi
 * d'audit. Il compilatore JIT si spegne per la stessa transazione: le stime dell'unione degli identificativi lo
 * accendono e costava da solo circa 90 ms a ogni lettura (misure della puntata 72).
 */
export const LOGICAL_ACTIONS_PAGE_WORK_MEM = '64MB';

/** Una pagina dell'elenco, in una transazione di sola lettura (impostazioni di `LOGICAL_ACTIONS_PAGE_WORK_MEM`). */
export async function readLogicalActionPage(
  db: Database,
  input: Parameters<typeof readLogicalActionPageIn>[1],
): Promise<LogicalActionPage> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local work_mem = '${LOGICAL_ACTIONS_PAGE_WORK_MEM}'`));
    await tx.execute(sql`set local jit = off`);
    return readLogicalActionPageIn(tx, input);
  }, LOGICAL_ACTIONS_READ_TRANSACTION);
}

/**
 * Tutte le azioni logiche dell'azienda con tutti i loro fatti, in una transazione di sola lettura. Era la lettura
 * dell'elenco fino alla puntata 72; resta come riferimento delle prove di equivalenza della pagina.
 */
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
