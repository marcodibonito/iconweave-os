import {
  ACTION_STATES,
  type ActionListQuery,
  actionMatches,
  type ActionResponse,
  type ActionState,
  type ActionSummary,
  compareActions,
  composeAction,
  type ListResponse,
  LOGICAL_ACTION_ID_PATTERN,
} from '@iconweave/contracts';
import {
  type LogicalActionFilters,
  readLogicalActionPage,
  readLogicalActionRecords,
  type SQL,
  sql,
} from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, NOW, startHarness } from '../testing/crm-harness.js';
import { ACTION_OPERATION_REGISTRY, actionFactsOf } from './actions.service.js';

// Elenco delle azioni logiche paginato nel database (puntata 72), su PostgreSQL reale. Il database calcola lo stato,
// filtra, ordina, conta e taglia la pagina; `composeAction` resta l'unica fonte delle regole. Qui:
// 1. equivalenza dello STATO: per ogni combinazione di fatti che `actionStateOf` distingue (riga del registro in ogni
//    stato, chiusa a mano o no; consenso in ogni stato, con la scadenza al limite del millesimo; decisione e risultato
//    nei due ordini, nello stesso millesimo e nello stesso istante; letture, effetti, operazioni tolte dal registro;
//    nessun evento) lo stato, l'effetto e il giorno calcolati dal database sono quelli di `composeAction`;
// 2. equivalenza delle RISPOSTE: filtri, ordine, totale e pagine uguali al vecchio percorso (tutto letto e composto in
//    TypeScript, poi `actionMatches`, `compareActions` e il taglio), anche via HTTP campo per campo;
// 3. un'altra azienda non è mai visibile.
// I fatti si scrivono direttamente (trigger e chiavi esterne spenti per la sola transazione di carico, database usa e
// getta): servono combinazioni che il Tool Gateway da solo non produce. I CHECK restano attivi.

let h: Harness;
const now = new Date(NOW);
let agentCfo: string;
let agentCmo: string;
let agentCfoB: string;

const OP_READ = 'calendar.events.list';
const OP_EFFECT = 'calendar.event.create';
const OP_GONE = 'fic.payments.list';

const hex = (seed: string) => {
  let out = '';
  for (let i = 0; out.length < 64; i += 1) out += ((seed.charCodeAt(i % seed.length) * 31 + i * 7) % 16).toString(16);
  return out;
};
let counter = 0;
const uniqueHex = () => {
  counter += 1;
  return counter.toString(16).padStart(64, '0');
};

/** Istante con i microsecondi (testo per PostgreSQL): millesimi da `base`, più `micros` (0–999) sotto il millesimo. */
const stamp = (baseMs: number, micros = 0) => `${new Date(baseMs).toISOString().replace('Z', '')}${String(micros).padStart(3, '0')}+00`;

type LedgerStatus = 'PENDING' | 'EXECUTING' | 'COMPLETED' | 'FAILED' | 'UNKNOWN' | 'RECONCILING' | 'CANCELLED';
type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'REVOKED' | 'CONSUMED';

interface EventSpec {
  kind: 'governor_decision' | 'action_result';
  at: string;
  outcome?: 'ALLOW' | 'DENY' | 'REQUIRE_APPROVAL';
  status?: string;
  operationType: string;
  effect?: string;
  agentKey?: string;
  riskLevel?: string;
}

interface CaseSpec {
  id: string;
  organization?: 'A' | 'B';
  ledger?: { status: LedgerStatus; manual?: boolean; operationType?: string; createdAt: string };
  approval?: { status: ApprovalStatus; requestedAt: string; expiresAt?: string };
  events?: EventSpec[];
}

async function insertCase(tx: { execute: (query: SQL) => Promise<unknown> }, spec: CaseSpec) {
  const organizationId = spec.organization === 'B' ? h.organizationB : h.organizationA;
  const userId = spec.organization === 'B' ? h.userB : h.userA;
  if (spec.ledger) {
    const { status, manual = false, createdAt } = spec.ledger;
    const evidence = manual
      ? status === 'COMPLETED'
        ? { manual: true, checked: 'controllato', decidedBy: userId, decidedAt: NOW, outcome: 'occurred', remoteReference: 'rif-1' }
        : { manual: true, checked: 'controllato', decidedBy: userId, decidedAt: NOW, outcome: 'not_occurred', duplicatePrevention: 'nessun doppione' }
      : null;
    await tx.execute(sql`
      insert into external_action_ledger (organization_id, logical_action_id, idempotency_key, operation_type, provider,
        agent_id, payload, payload_hash, risk_level, policy_version, status, attempt_count, lease_owner, lease_expires_at,
        result, last_error, reconciled_by, reconciliation_evidence, remote_operation_id, created_at, updated_at)
      values (${organizationId}, ${spec.id}, ${uniqueHex()}, ${spec.ledger.operationType ?? OP_EFFECT}, 'google-calendar',
        ${spec.organization === 'B' ? agentCfoB : agentCfo}, '{"calendarId":"calendar:scadenze"}'::jsonb, ${hex(spec.id)}, 'L1', 3,
        ${status}, ${status === 'PENDING' ? 0 : 1}, ${status === 'EXECUTING' ? 'w1' : null},
        ${status === 'EXECUTING' ? NOW : null}::timestamptz, ${status === 'COMPLETED' && !manual ? '{"ok":true}' : null}::jsonb,
        ${status === 'FAILED' ? 'errore certo' : null}, ${manual ? userId : null}::uuid,
        ${evidence === null ? null : JSON.stringify(evidence)}::jsonb, ${manual && status === 'COMPLETED' ? 'rif-1' : null},
        ${createdAt}::timestamptz, ${createdAt}::timestamptz)`);
  }
  if (spec.approval) {
    const { status, requestedAt } = spec.approval;
    const requested = Date.parse(requestedAt.replace(' ', 'T').replace('+00', 'Z'));
    const decided = status === 'PENDING' ? null : stamp(requested + 1_000);
    const expires = status === 'PENDING' || status === 'REJECTED' ? null : (spec.approval.expiresAt ?? stamp(requested + 3_600_000));
    await tx.execute(sql`
      insert into approvals (organization_id, logical_action_id, idempotency_key, operation_type, provider, agent_id,
        payload, payload_hash, risk_level, policy_version, max_cost_cents, resource, requested_at, status, decided_by,
        decided_at, decision_reason, expires_at, revoked_by, revoked_at, revocation_reason, consumed_at, expired_at,
        presented_at, presentation, updated_at)
      values (${organizationId}, ${spec.id}, ${uniqueHex()}, 'mail.message.send', 'gmail', ${agentCmo}, '{}'::jsonb,
        ${hex(`${spec.id}:a`)}, 'L2', 2, 0, 'info@example.test', ${requestedAt}::timestamptz, ${status},
        ${decided === null ? null : userId}::uuid, ${decided}::timestamptz, ${status === 'REJECTED' ? 'Non ora' : null},
        ${expires}::timestamptz, ${status === 'REVOKED' ? userId : null}::uuid,
        ${status === 'REVOKED' ? stamp(requested + 2_000) : null}::timestamptz, ${status === 'REVOKED' ? 'Ripensato' : null},
        ${status === 'CONSUMED' ? stamp(requested + 2_000) : null}::timestamptz,
        ${status === 'EXPIRED' ? expires : null}::timestamptz,
        ${status === 'PENDING' ? null : stamp(requested + 500)}::timestamptz, ${status === 'PENDING' ? null : 'cap'},
        ${stamp(requested + 3_000)}::timestamptz)`);
  }
  for (const event of spec.events ?? []) {
    const decision = event.kind === 'governor_decision';
    const details = decision
      ? { ...(event.effect === undefined ? {} : { effect: event.effect }), resource: 'calendar:scadenze' }
      : event.status === undefined
        ? {}
        : { status: event.status, code: event.status === 'PRECONDITION_FAILED' ? 'RECIPIENT_NOT_ALLOWED' : null, reason: 'motivo' };
    await tx.execute(sql`
      insert into audit_events (organization_id, kind, actor_kind, agent_key, operation_type, risk_level, outcome, rule_code,
        policy_version, logical_action_id, reason, details, created_at)
      values (${organizationId}, ${event.kind}, 'system', ${event.agentKey ?? (decision ? 'cfo' : null)}, ${event.operationType},
        ${event.riskLevel ?? null}, ${decision ? (event.outcome ?? 'ALLOW') : null}, ${decision ? 'ALLOWED' : null},
        ${decision ? 3 : null}, ${spec.id}, 'prova', ${JSON.stringify(details)}::jsonb, ${event.at}::timestamptz)`);
  }
}

/** Tutte le combinazioni di fatti che `actionStateOf` distingue (e altre ai margini). */
function buildCases(): CaseSpec[] {
  const cases: CaseSpec[] = [];
  let n = 0;
  // Basi spaziate di 37 minuti dalle 22:30 UTC: i giorni di Roma cambiano a metà dei casi (mezzanotte = 23:00 UTC).
  const base = () => Date.parse('2026-11-01T22:30:00.000Z') + (n += 1) * 37 * 60_000;

  // 1. Riga del registro in ogni stato (chiusa a mano o no), con o senza consenso e decisione.
  const ledgerVariants: Array<{ status: LedgerStatus; manual?: boolean }> = [
    { status: 'PENDING' },
    { status: 'EXECUTING' },
    { status: 'COMPLETED' },
    { status: 'COMPLETED', manual: true },
    { status: 'FAILED' },
    { status: 'FAILED', manual: true },
    { status: 'UNKNOWN' },
    { status: 'RECONCILING' },
    { status: 'CANCELLED' },
  ];
  for (const variant of ledgerVariants) {
    for (const withApproval of [false, true]) {
      for (const withDecision of [false, true]) {
        for (const operationType of [OP_EFFECT, OP_GONE]) {
          const t = base();
          cases.push({
            id: `ledger:${variant.status}:${variant.manual ? 'm' : 'a'}:${Number(withApproval)}${Number(withDecision)}:${operationType === OP_GONE ? 'gone' : 'op'}`,
            ledger: { ...variant, operationType, createdAt: stamp(t + 10_000, 250) },
            ...(withApproval ? { approval: { status: 'CONSUMED' as const, requestedAt: stamp(t) } } : {}),
            ...(withDecision ? { events: [{ kind: 'governor_decision' as const, at: stamp(t + 5_000), outcome: 'ALLOW' as const, operationType, effect: 'effect' }] } : {}),
          });
        }
      }
    }
  }

  // 2. Consenso senza riga del registro, in ogni stato; scadenza del consenso dato ai margini del millesimo.
  const nowMs = now.getTime();
  const approvalVariants: Array<{ label: string; status: ApprovalStatus; requestedAt?: string; expiresAt?: string }> = [
    { label: 'pending', status: 'PENDING' },
    { label: 'approved-later', status: 'APPROVED', requestedAt: stamp(nowMs - 47 * 3_600_000), expiresAt: stamp(nowMs + 3_600_000) },
    { label: 'approved-now', status: 'APPROVED', requestedAt: stamp(nowMs - 47 * 3_600_000), expiresAt: stamp(nowMs) },
    { label: 'approved-now-500us', status: 'APPROVED', requestedAt: stamp(nowMs - 47 * 3_600_000), expiresAt: stamp(nowMs, 500) },
    { label: 'approved-now-999us', status: 'APPROVED', requestedAt: stamp(nowMs - 47 * 3_600_000), expiresAt: stamp(nowMs, 999) },
    { label: 'approved-now-1ms', status: 'APPROVED', requestedAt: stamp(nowMs - 47 * 3_600_000), expiresAt: stamp(nowMs + 1) },
    { label: 'approved-before', status: 'APPROVED', requestedAt: stamp(nowMs - 47 * 3_600_000), expiresAt: stamp(nowMs - 3_600_000) },
    { label: 'rejected', status: 'REJECTED' },
    { label: 'expired', status: 'EXPIRED' },
    { label: 'revoked', status: 'REVOKED' },
    { label: 'consumed', status: 'CONSUMED' },
  ];
  for (const variant of approvalVariants) {
    for (const decision of [undefined, 'REQUIRE_APPROVAL', 'DENY'] as const) {
      const t = base();
      const requestedAt = variant.requestedAt ?? stamp(t);
      const requestedMs = Date.parse(requestedAt.replace(' ', 'T').replace('+00', 'Z'));
      cases.push({
        id: `approval:${variant.label}:${decision ?? 'none'}`,
        approval: { status: variant.status, requestedAt, ...(variant.expiresAt ? { expiresAt: variant.expiresAt } : {}) },
        ...(decision
          ? { events: [{ kind: 'governor_decision' as const, at: stamp(requestedMs - 100, 700), outcome: decision, operationType: 'mail.message.send', effect: 'effect', agentKey: 'cmo', riskLevel: 'L2' }] }
          : {}),
      });
    }
  }

  // 3. Solo audit: decisione × risultato × ordine dei due × operazione (lettura, effetto, tolta con effetti diversi).
  const decisions = [undefined, 'ALLOW', 'DENY', 'REQUIRE_APPROVAL'] as const;
  const results = [undefined, 'READ_COMPLETED', 'READ_FAILED', 'PRECONDITION_FAILED', 'PROVIDER_NOT_REGISTERED', 'COMPLETED', null] as const;
  // millesimi e microsecondi del risultato rispetto alla decisione
  const timings: Array<{ label: string; ms: number; micros: number }> = [
    { label: 'dopo', ms: 1_000, micros: 0 },
    { label: 'prima-1ms', ms: -1, micros: 0 },
    { label: 'stesso-ms-prima', ms: 0, micros: 100 },
    { label: 'stesso-istante', ms: 0, micros: 400 },
    { label: 'stesso-ms-dopo', ms: 0, micros: 900 },
  ];
  const operations: Array<{ label: string; operationType: string; effect?: string }> = [
    { label: 'read', operationType: OP_READ, effect: 'read' },
    { label: 'effect', operationType: OP_EFFECT, effect: 'effect' },
    { label: 'gone-read', operationType: OP_GONE, effect: 'read' },
    { label: 'gone-effect', operationType: OP_GONE, effect: 'effect' },
    { label: 'gone-none', operationType: OP_GONE },
    { label: 'gone-boh', operationType: OP_GONE, effect: 'boh' },
  ];
  for (const decision of decisions) {
    for (const result of results) {
      if (decision === undefined && result === undefined) continue;
      const timingSet = decision !== undefined && result !== undefined ? timings : [timings[0]!];
      for (const timing of timingSet) {
        for (const operation of operations) {
          const t = base();
          const events: EventSpec[] = [];
          if (decision !== undefined) {
            events.push({
              kind: 'governor_decision',
              at: stamp(t, 400),
              outcome: decision,
              operationType: operation.operationType,
              ...(operation.effect === undefined ? {} : { effect: operation.effect }),
              riskLevel: operation.label === 'read' ? 'L0' : 'L1',
            });
          }
          if (result !== undefined) {
            events.push({
              kind: 'action_result',
              at: stamp(t + timing.ms, timing.micros),
              ...(result === null ? {} : { status: result }),
              operationType: operation.operationType,
              agentKey: 'cfo',
              riskLevel: 'L1',
            });
          }
          cases.push({ id: `audit:${decision ?? 'none'}:${result === null ? 'nostatus' : (result ?? 'none')}:${timing.label}:${operation.label}`, events });
        }
      }
    }
  }

  // 4. Più decisioni e più risultati: vale l'ultimo di ciascun tipo.
  const t = base();
  cases.push({
    id: 'multi:deny-then-allow',
    events: [
      { kind: 'governor_decision', at: stamp(t), outcome: 'DENY', operationType: OP_READ, effect: 'read' },
      { kind: 'governor_decision', at: stamp(t + 1_000), outcome: 'ALLOW', operationType: OP_READ, effect: 'read' },
    ],
  });
  cases.push({
    id: 'multi:allow-then-deny',
    events: [
      { kind: 'governor_decision', at: stamp(t + 2_000), outcome: 'ALLOW', operationType: OP_READ, effect: 'read' },
      { kind: 'governor_decision', at: stamp(t + 3_000), outcome: 'DENY', operationType: OP_READ, effect: 'read' },
    ],
  });
  cases.push({
    id: 'multi:results',
    events: [
      { kind: 'governor_decision', at: stamp(t + 4_000), outcome: 'ALLOW', operationType: OP_READ, effect: 'read' },
      { kind: 'action_result', at: stamp(t + 5_000), status: 'READ_COMPLETED', operationType: OP_READ },
      { kind: 'action_result', at: stamp(t + 6_000), status: 'READ_FAILED', operationType: OP_READ },
    ],
  });

  // 5. Ordine: stesso inizio al millesimo (microsecondi diversi), identificativi che differiscono per maiuscole e segni
  //    (ordine byte per byte, come il confronto tra stringhe di JavaScript); incerte con lo stesso inizio.
  const tie = base();
  for (const [index, id] of ['ord:b', 'ord:B', 'ord:_', 'ord:-', 'ord:.', 'ord:9', 'ord:a.b', 'ord:A:b'].entries()) {
    cases.push({ id, ledger: { status: 'COMPLETED', createdAt: stamp(tie, index * 111) } });
  }
  for (const [index, id] of ['ord:u:z', 'ord:u:Z'].entries()) {
    cases.push({ id, ledger: { status: index === 0 ? 'UNKNOWN' : 'RECONCILING', createdAt: stamp(tie, index * 500) } });
  }
  // 6. Identificativo della lunghezza massima ammessa (solo audit).
  cases.push({ id: `lungo:${'x'.repeat(194)}`, events: [{ kind: 'governor_decision', at: stamp(base()), outcome: 'DENY', operationType: OP_EFFECT }] });
  return cases;
}

const cases = buildCases();
/** Casi di un'altra azienda e un identificativo fuori forma (solo nell'audit, che non ha il CHECK). */
const foreign: CaseSpec[] = [
  { id: 'altra:incerta', organization: 'B', ledger: { status: 'UNKNOWN', createdAt: stamp(Date.parse('2026-11-12T10:00:00Z')) } },
  {
    id: 'altra:negata',
    organization: 'B',
    events: [{ kind: 'governor_decision', at: stamp(Date.parse('2026-11-12T10:00:00Z')), outcome: 'DENY', operationType: OP_EFFECT }],
  },
];
const badId = 'fuori forma';
/** Fuori forma anche loro (solo nell'audit): troppo lungo, a capo, lettera accentata, vuoto. */
const badIds = [badId, `lungo:${'x'.repeat(195)}`, 'a\nb', 'città:1', 'fine\n'];

beforeAll(async () => {
  h = await startHarness();
  const agents = await h.db.execute<{ organization_id: string; key: string; id: string }>(sql`
    select organization_id, key, id from agents where key in ('cfo', 'cmo')`);
  const find = (organizationId: string, key: string) => agents.find((row) => row.organization_id === organizationId && row.key === key)?.id ?? '';
  agentCfo = find(h.organizationA, 'cfo');
  agentCmo = find(h.organizationA, 'cmo');
  agentCfoB = find(h.organizationB, 'cfo');
  await h.db.transaction(async (tx) => {
    // solo per il carico dei fatti: trigger (guardiani, eventi di dominio) e chiavi esterne spenti in questa transazione
    await tx.execute(sql`set local session_replication_role = replica`);
    for (const spec of [...cases, ...foreign]) await insertCase(tx, spec);
    for (const id of badIds) {
      await insertCase(tx, {
        id,
        events: [{ kind: 'governor_decision', at: stamp(Date.parse('2026-11-12T11:00:00Z')), outcome: 'DENY', operationType: OP_EFFECT }],
      });
    }
  });
});

afterAll(async () => {
  await h?.close();
});

/** Il vecchio percorso: tutte le azioni lette e composte in TypeScript, poi filtri, ordine e taglio. */
async function legacy(organizationId: string, query: Omit<ActionListQuery, 'limit' | 'offset'>, at: Date = now) {
  const records = await readLogicalActionRecords(h.db, organizationId);
  return records
    .map((record) => ({ ...composeAction(actionFactsOf(record, at)), startedOn: record.startedOn }))
    .filter((action) => actionMatches(action, query))
    .sort(compareActions)
    .map(({ startedOn: _day, ...action }): ActionSummary => action);
}

const page = (filters: LogicalActionFilters, limit = 1000, offset = 0, at: Date = now) =>
  readLogicalActionPage(h.db, { organizationId: h.organizationA, filters, limit, offset, now: at, registry: ACTION_OPERATION_REGISTRY });

describe('stato calcolato dal database', () => {
  it('per ogni combinazione di fatti è quello di composeAction (stato, effetto, giorno)', async () => {
    const found = await page({});
    expect(found.total).toBe(cases.length);
    expect(found.records).toHaveLength(cases.length);
    const mismatches: string[] = [];
    found.records.forEach((record, index) => {
      const composed = composeAction(actionFactsOf(record, now));
      const key = found.keys[index];
      expect(key?.logicalActionId).toBe(record.logicalActionId);
      if (key?.state !== composed.state || key.effect !== composed.effect || key.startedOn !== record.startedOn) {
        mismatches.push(`${record.logicalActionId}: db ${key?.state}/${key?.effect}/${key?.startedOn}, codice ${composed.state}/${composed.effect}/${record.startedOn}`);
      }
    });
    expect(mismatches).toEqual([]);
    // la prova copre ogni stato dell'insieme chiuso
    const states = new Set(found.keys.map((key) => key.state));
    expect([...ACTION_STATES].filter((state) => !states.has(state))).toEqual([]);
  });

  it('anche con l\'orologio spostato (consensi dati che scadono)', async () => {
    for (const at of [new Date(now.getTime() - 1), new Date(now.getTime() + 1), new Date(now.getTime() + 2 * 3_600_000)]) {
      const found = await page({ state: 'approval_expired' }, 1000, 0, at);
      expect(found.keys.map((key) => key.logicalActionId)).toEqual(
        (await legacy(h.organizationA, { state: 'approval_expired' }, at)).map((action) => action.logicalActionId),
      );
      for (const [index, record] of found.records.entries()) {
        expect(found.keys[index]?.state).toBe(composeAction(actionFactsOf(record, at)).state);
      }
    }
  });

  it('i casi ai margini danno gli stati attesi', async () => {
    const found = await page({});
    const stateOf = (id: string) => found.keys.find((key) => key.logicalActionId === id)?.state;
    const expected: Record<string, ActionState> = {
      'ledger:COMPLETED:m:00:op': 'manually_reconciled',
      'ledger:FAILED:a:11:gone': 'failed',
      'ledger:UNKNOWN:a:10:op': 'uncertain',
      'approval:approved-now:none': 'approval_expired',
      'approval:approved-now-999us:none': 'approval_expired',
      'approval:approved-now-1ms:none': 'approved_not_executed',
      'approval:consumed:DENY': 'no_outcome',
      'audit:ALLOW:READ_COMPLETED:stesso-ms-prima:read': 'completed',
      'audit:ALLOW:READ_COMPLETED:prima-1ms:read': 'executing',
      'audit:ALLOW:PRECONDITION_FAILED:dopo:effect': 'blocked',
      'audit:ALLOW:none:dopo:gone-read': 'executing',
      'audit:ALLOW:none:dopo:gone-boh': 'no_outcome',
      'audit:DENY:READ_COMPLETED:dopo:read': 'denied',
      'audit:none:READ_FAILED:dopo:gone-none': 'failed',
      'multi:deny-then-allow': 'executing',
      'multi:allow-then-deny': 'denied',
      'multi:results': 'failed',
    };
    for (const [id, state] of Object.entries(expected)) expect(stateOf(id), id).toBe(state);
    // la forma del database (lunghezza e classe) è quella di LOGICAL_ACTION_ID_PATTERN
    for (const id of badIds) {
      expect(LOGICAL_ACTION_ID_PATTERN.test(id), JSON.stringify(id)).toBe(false);
      expect(stateOf(id), JSON.stringify(id)).toBeUndefined();
    }
    for (const key of found.keys) expect(LOGICAL_ACTION_ID_PATTERN.test(key.logicalActionId)).toBe(true);
    expect(stateOf(`lungo:${'x'.repeat(194)}`)).toBe('denied');
  });
});

describe('filtri, ordine, totale e pagine', () => {
  it('ordine identico a compareActions e record identici al vecchio percorso', async () => {
    const found = await page({});
    const old = await legacy(h.organizationA, {});
    expect(found.records.map((record) => composeAction(actionFactsOf(record, now)))).toEqual(old);
    const ids = found.keys.map((key) => key.logicalActionId);
    // incerte in cima; a parità di millesimo l'identificativo byte per byte
    const firstSettled = found.keys.findIndex((key) => key.state !== 'uncertain' && key.state !== 'reconciling');
    expect(firstSettled).toBeGreaterThan(0);
    expect(found.keys.slice(firstSettled).some((key) => key.state === 'uncertain' || key.state === 'reconciling')).toBe(false);
    expect(ids.indexOf('ord:u:Z')).toBeLessThan(ids.indexOf('ord:u:z'));
    const ties = ids.filter((id) => id.startsWith('ord:') && !id.startsWith('ord:u:'));
    expect(ties).toEqual(['ord:-', 'ord:.', 'ord:9', 'ord:A:b', 'ord:B', 'ord:_', 'ord:a.b', 'ord:b']);
  });

  it('ogni filtro e le loro combinazioni: stessi elementi, stesso ordine, stesso totale', async () => {
    const queries: Array<Omit<ActionListQuery, 'limit' | 'offset'>> = [
      {},
      ...ACTION_STATES.map((state) => ({ state })),
      { effect: 'read' },
      { effect: 'effect' },
      { level: 'L0' },
      { level: 'L1' },
      { level: 'L2' },
      { level: 'L3' },
      { agentKey: 'cfo' },
      { agentKey: 'cmo' },
      { agentKey: 'ceo' },
      { operationType: OP_READ },
      { operationType: OP_EFFECT },
      { operationType: OP_GONE },
      { operationType: 'mail.message.send' },
      { from: '2026-11-05' },
      { to: '2026-11-05' },
      { from: '2026-11-03', to: '2026-11-03' },
      { from: '2030-01-01' },
      { state: 'completed', effect: 'read', level: 'L0' },
      { agentKey: 'cfo', operationType: OP_GONE, effect: 'effect', from: '2026-11-02', to: '2026-11-20' },
    ];
    for (const query of queries) {
      const found = await page(query);
      const old = await legacy(h.organizationA, query);
      expect(found.keys.map((key) => key.logicalActionId), JSON.stringify(query)).toEqual(old.map((action) => action.logicalActionId));
      expect(found.total, JSON.stringify(query)).toBe(old.length);
    }
  });

  it('pagine: limit e offset tagliano lo stesso elenco; oltre la fine pagina vuota con il totale', async () => {
    const old = await legacy(h.organizationA, { effect: 'effect' });
    const collected: string[] = [];
    for (let offset = 0; offset < old.length; offset += 37) {
      const found = await page({ effect: 'effect' }, 37, offset);
      expect(found.total).toBe(old.length);
      collected.push(...found.keys.map((key) => key.logicalActionId));
    }
    expect(collected).toEqual(old.map((action) => action.logicalActionId));
    const beyond = await page({ effect: 'effect' }, 25, old.length + 10);
    expect(beyond).toMatchObject({ total: old.length, records: [], keys: [] });
    const none = await page({ from: '2030-01-01' }, 25, 0);
    expect(none).toMatchObject({ total: 0, records: [], keys: [] });
  });

  it('un\'altra azienda non è mai visibile', async () => {
    const all = await page({});
    expect(all.keys.map((key) => key.logicalActionId)).not.toEqual(expect.arrayContaining(['altra:incerta']));
    expect(all.keys.some((key) => key.logicalActionId.startsWith('altra:'))).toBe(false);
    const other = await readLogicalActionPage(h.db, {
      organizationId: h.organizationB,
      filters: {},
      limit: 1000,
      offset: 0,
      now,
      registry: ACTION_OPERATION_REGISTRY,
    });
    expect(other.keys.map((key) => [key.logicalActionId, key.state])).toEqual([
      ['altra:incerta', 'uncertain'],
      ['altra:negata', 'denied'],
    ]);
    expect(other.total).toBe(2);
  });
});

describe('GET /actions: risposte identiche al vecchio percorso', () => {
  it('campo per campo, con la riconciliazione solo sulle righe del registro', async () => {
    const queries: Array<[string, Omit<ActionListQuery, 'limit' | 'offset'>, number, number]> = [
      ['limit=50', {}, 50, 0],
      ['limit=50&offset=50', {}, 50, 50],
      ['limit=25&offset=100', {}, 25, 100],
      ['limit=1000', {}, 1000, 0],
      ['state=uncertain&limit=100', { state: 'uncertain' }, 100, 0],
      ['state=approval_expired', { state: 'approval_expired' }, 50, 0],
      ['effect=read&level=L0', { effect: 'read', level: 'L0' }, 50, 0],
      ['agentKey=cmo&operationType=mail.message.send', { agentKey: 'cmo', operationType: 'mail.message.send' }, 50, 0],
      ['from=2026-11-04&to=2026-11-06&limit=100', { from: '2026-11-04', to: '2026-11-06' }, 100, 0],
      ['state=denied&offset=5000', { state: 'denied' }, 50, 5000],
    ];
    for (const [q, query, limit, offset] of queries) {
      const reply = await h.api<ListResponse<ActionResponse>>(`/actions?${q}`);
      expect(reply.status, q).toBe(200);
      const old = await legacy(h.organizationA, query);
      expect(reply.body.total, q).toBe(old.length);
      expect(reply.body.limit, q).toBe(limit);
      expect(reply.body.offset, q).toBe(offset);
      expect(reply.body.items.map(({ reconciliation: _r, ...item }) => item), q).toEqual(old.slice(offset, offset + limit));
      for (const item of reply.body.items) {
        expect(item.reconciliation === null, `${q} ${item.logicalActionId}`).toBe(item.ledgerId === null);
      }
    }
  });

  it('l\'azienda B vede solo le sue', async () => {
    const reply = await h.api<ListResponse<ActionResponse>>('/actions?limit=1000', { session: h.sessionB });
    expect(reply.body.items.map((item) => item.logicalActionId)).toEqual(['altra:incerta', 'altra:negata']);
    expect(reply.body.total).toBe(2);
  });
});
