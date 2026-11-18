import { MODEL_AGENT_KEYS, MODEL_ROUTES, OVERRIDE_TTL_MS } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  declareModelProviderStatus,
  finishModelCall,
  insertModelBudgetVersion,
  loadModelCallFacts,
  loadModelProviderStatus,
  recordDeniedModelCall,
  recordStartedModelCall,
} from '../src/index.js';
import { SYSTEM_AGENTS, seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Un modello per agente (migrazione 0020), su PostgreSQL reale: catalogo con identità immutabile e versioni in fila,
// assegnazioni in sola aggiunta solo per gli agenti con compiti, forzature della classe dei dati che scadono dopo 720
// ore e si revocano una volta, registro delle chiamate che si chiude una volta sola, dichiarazione delle strade del
// worker, nuovi tipi d'audit del proprietario. Nessuna cancellazione.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const rows = await sql`select key, id from agents where organization_id = ${target.org}`;
    for (const row of rows) target.agents[row.key as string] = row.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

/** Messaggio dell'errore del database, anche quando Drizzle lo avvolge (`cause`), con il nome del vincolo. */
async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const inner = (error as { cause?: unknown }).cause ?? error;
    const { message, constraint_name: constraint } = inner as { message?: string; constraint_name?: string };
    return `${message ?? ''} ${constraint ?? ''}`;
  }
  throw new Error('Nessun errore: era atteso un rifiuto');
}

let sequence = 0;
const nextKey = (prefix = 'voce') => `${prefix}-${++sequence}`;

interface EntryFields {
  key?: string;
  route?: string;
  model_id?: string;
  route_config?: string;
  capabilities?: string;
  input_price_per_mtok?: string;
  output_price_per_mtok?: string;
  price_currency?: string;
  retention?: string;
  active?: boolean;
  version?: number;
  created_by?: string;
}

async function entry(owner: { org: string; user: string }, fields: EntryFields = {}): Promise<string> {
  const [row] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
    values (${owner.org}, ${fields.key ?? nextKey()}, 'Modello di prova', ${fields.route ?? 'anthropic_api'},
      ${fields.model_id ?? 'claude-opus-5-5'}, ${fields.route_config ?? '{}'}::text::jsonb, ${fields.retention ?? 'standard'}, true,
      ${fields.input_price_per_mtok ?? '5'}, ${fields.output_price_per_mtok ?? '25'}, ${fields.price_currency ?? 'USD'},
      '2026-11-17', ${fields.capabilities ?? '{"structured_output": true, "max_context_tokens": 1000000}'}::text::jsonb,
      ${fields.active ?? true}, ${fields.version ?? 1}, ${fields.created_by ?? owner.user})
    returning id`;
  return row?.id as string;
}

const bedrockConfig = (awsRegion = 'eu-central-1') => JSON.stringify({ awsRegion });

async function assign(
  owner: { org: string; user: string; agents: Record<string, string> },
  agentKey: string,
  primary: string,
  fields: { fallback?: string | null; version?: number; effort?: string } = {},
): Promise<string> {
  const agentId = owner.agents[agentKey] as string;
  let version = fields.version;
  if (version === undefined) {
    const [row] = await sql`select coalesce(max(version), 0)::int as v from model_assignments
      where organization_id = ${owner.org} and agent_id = ${agentId}`;
    version = (row?.v as number) + 1;
  }
  const [row] = await sql`
    insert into model_assignments (organization_id, agent_id, version, primary_entry_id, fallback_entry_id, effort, created_by)
    values (${owner.org}, ${agentId}, ${version}, ${primary}, ${fields.fallback ?? null}, ${fields.effort ?? 'medium'}, ${owner.user})
    returning id`;
  return row?.id as string;
}

async function override(
  owner: { org: string; user: string; agents: Record<string, string> },
  fields: { agentKey: string; taskKey: string; entryId: string; assignmentId: string; createdAt?: Date; expiresAt?: Date; reason?: string },
): Promise<string> {
  const createdAt = fields.createdAt ?? new Date('2026-11-17T10:00:00.000Z');
  const expiresAt = fields.expiresAt ?? new Date(createdAt.getTime() + OVERRIDE_TTL_MS);
  const [row] = await sql`
    insert into model_data_class_overrides (organization_id, agent_id, task_key, entry_id, assignment_id, reason, created_by,
      created_at, expires_at)
    values (${owner.org}, ${owner.agents[fields.agentKey] as string}, ${fields.taskKey}, ${fields.entryId}, ${fields.assignmentId},
      ${fields.reason ?? 'Serve per non bloccare il lavoro'}, ${owner.user}, ${createdAt}, ${expiresAt})
    returning id`;
  return row?.id as string;
}

describe('schema e agenti', () => {
  it('cinque tabelle nuove', async () => {
    const rows = await sql`select table_name from information_schema.tables where table_schema = 'public'
      and table_name like 'model\\_%' order by 1`;
    // più `model_budget_versions` della migrazione 0024 (tetto di spesa) e le quattro del confronto (0026)
    expect(rows.map((r) => r.table_name)).toEqual([
      'model_assignments',
      'model_budget_versions',
      'model_calls',
      'model_catalog_entries',
      'model_comparison_entries',
      'model_comparison_items',
      'model_comparison_votes',
      'model_comparisons',
      'model_data_class_overrides',
      'model_provider_status',
    ]);
  });

  it('il seed crea anche ceo, cto e rnd, attivi', async () => {
    const rows = await sql`select key, active from agents where organization_id = ${A.org} order by key`;
    expect(rows.map((r) => [r.key, r.active])).toEqual([
      ['ceo', true],
      ['cfo', true],
      ['cmo', true],
      ['cto', true],
      ['notifier', true],
      ['rnd', true],
    ]);
    expect(SYSTEM_AGENTS.map((a) => a.key).sort()).toEqual(['ceo', 'cfo', 'cmo', 'cto', 'notifier', 'rnd']);
  });

  it('le strade dei CHECK sono quelle del codice (catalogo, registro, stato delle strade)', async () => {
    for (const name of ['model_catalog_entries_route_ck', 'model_calls_route_ck', 'model_provider_status_route_ck']) {
      const [row] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = ${name}`;
      for (const route of MODEL_ROUTES) expect(row?.def).toContain(`'${route}'`);
    }
  });
});

describe('catalogo', () => {
  it('voce valida dell’API diretta e di Bedrock', async () => {
    await entry(A);
    await entry(A, { route: 'anthropic_bedrock', model_id: 'anthropic.claude-opus-5-5', route_config: bedrockConfig() });
  });

  it('chiave, strada, identificativo e testi nella forma ammessa', async () => {
    await expect(entry(A, { key: 'Chiave!' })).rejects.toThrow(/model_catalog_entries_key_ck/);
    await expect(entry(A, { route: 'azure_openai' })).rejects.toThrow(/model_catalog_entries_route_ck/);
    await expect(entry(A, { model_id: '' })).rejects.toThrow(/model_catalog_entries_model_id_ck/);
    await expect(entry(A, { model_id: 'modello con spazi' })).rejects.toThrow(/model_catalog_entries_model_id_ck/);
    await expect(entry(A, { retention: 'forever' })).rejects.toThrow(/model_catalog_entries_retention_ck/);
    await expect(entry(A, { price_currency: 'GBP' })).rejects.toThrow(/model_catalog_entries_currency_ck/);
    await expect(entry(A, { input_price_per_mtok: '-1' })).rejects.toThrow(/model_catalog_entries_prices_ck/);
    await expect(entry(A, { output_price_per_mtok: '-0.01' })).rejects.toThrow(/model_catalog_entries_prices_ck/);
  });

  it('chiave unica per azienda (non tra aziende)', async () => {
    await entry(A, { key: 'opus-unica' });
    await expect(entry(A, { key: 'opus-unica' })).rejects.toThrow(/model_catalog_entries_organization_id_key_uq/);
    await entry(B, { key: 'opus-unica' });
  });

  it('configurazione della strada: niente per l’API diretta, solo la regione AWS per Bedrock', async () => {
    const config = /model_catalog_entries_route_config_ck/;
    await expect(entry(A, { route_config: bedrockConfig() })).rejects.toThrow(config);
    await expect(entry(A, { route_config: '[]' })).rejects.toThrow(config);
    await expect(entry(A, { route: 'anthropic_bedrock', model_id: 'anthropic.x', route_config: '{}' })).rejects.toThrow(config);
    await expect(entry(A, { route: 'anthropic_bedrock', model_id: 'anthropic.x', route_config: bedrockConfig('europa') })).rejects.toThrow(config);
    await expect(
      entry(A, { route: 'anthropic_bedrock', model_id: 'anthropic.x', route_config: '{"awsRegion": "eu-west-1", "secret": "x"}' }),
    ).rejects.toThrow(config);
    await expect(entry(A, { route: 'anthropic_bedrock', model_id: 'anthropic.x', route_config: '{"awsRegion": 1}' })).rejects.toThrow(config);
  });

  it('capacità: esattamente risposte strutturate (booleano) e contesto (intero positivo)', async () => {
    const capabilities = /model_catalog_entries_capabilities_ck/;
    await expect(entry(A, { capabilities: '{}' })).rejects.toThrow(capabilities);
    await expect(entry(A, { capabilities: '{"structured_output": "sì", "max_context_tokens": 1}' })).rejects.toThrow(capabilities);
    await expect(entry(A, { capabilities: '{"structured_output": true, "max_context_tokens": 0}' })).rejects.toThrow(capabilities);
    await expect(entry(A, { capabilities: '{"structured_output": true, "max_context_tokens": 1.5}' })).rejects.toThrow(capabilities);
    await expect(entry(A, { capabilities: '{"structured_output": true, "max_context_tokens": 1, "tools": true}' })).rejects.toThrow(
      capabilities,
    );
    await expect(entry(A, { capabilities: '[]' })).rejects.toThrow(capabilities);
  });

  it('prima versione 1, poi in fila; identità immutabile; nessuna cancellazione', async () => {
    await expect(entry(A, { version: 2 })).rejects.toThrow(/la prima versione è 1/);
    const id = await entry(A);
    await expect(sql`update model_catalog_entries set active = false where id = ${id}`).rejects.toThrow(/versione nuova/);
    await sql`update model_catalog_entries set active = false, label = 'Spento', version = 2 where id = ${id}`;
    await sql`update model_catalog_entries set input_price_per_mtok = 6, version = 3 where id = ${id}`;
    for (const change of [
      sql`update model_catalog_entries set model_id = 'claude-fable-5-2', version = 4 where id = ${id}`,
      sql`update model_catalog_entries set route = 'anthropic_bedrock', version = 4 where id = ${id}`,
      sql`update model_catalog_entries set key = 'altra', version = 4 where id = ${id}`,
      sql`update model_catalog_entries set organization_id = ${B.org}, version = 4 where id = ${id}`,
    ]) {
      await expect(change).rejects.toThrow(/non cambiano|model_catalog_entries/);
    }
    await expect(sql`delete from model_catalog_entries where id = ${id}`).rejects.toThrow(/non si cancella/);
  });

  it('autore della stessa azienda', async () => {
    await expect(entry(A, { created_by: B.user })).rejects.toThrow(/model_catalog_entries_created_by_fkey/);
  });
});

describe('assegnazioni', () => {
  it('versioni in fila per azienda e agente, a partire da 1', async () => {
    const primary = await entry(A);
    const fallback = await entry(A);
    await expect(assign(A, 'rnd', primary, { version: 2 })).rejects.toThrow(/versione nuova deve essere 1/);
    await assign(A, 'rnd', primary, { version: 1 });
    await assign(A, 'rnd', primary, { fallback, version: 2 });
    await expect(assign(A, 'rnd', primary, { version: 2 })).rejects.toThrow(/versione nuova deve essere 3|model_assignments_agent_version_uq/);
    // ogni agente ha la sua serie
    await assign(A, 'cto', primary, { version: 1 });
    await assign(B, 'rnd', await entry(B), { version: 1 });
  });

  it('solo gli agenti con compiti: lo stesso elenco del codice', async () => {
    const primary = await entry(A);
    for (const agent of SYSTEM_AGENTS) {
      const attempt = assign(A, agent.key, primary);
      if (MODEL_AGENT_KEYS.includes(agent.key)) await attempt;
      else await expect(attempt).rejects.toThrow(/non ha compiti che usano un modello/);
    }
  });

  it('voci attive, diverse tra loro, della stessa azienda; livello ammesso', async () => {
    const active = await entry(A);
    const inactive = await entry(A, { active: false });
    await expect(assign(A, 'cfo', inactive)).rejects.toThrow(/principale non è attiva/);
    await expect(assign(A, 'cfo', active, { fallback: inactive })).rejects.toThrow(/riserva non è attiva/);
    await expect(assign(A, 'cfo', active, { fallback: active })).rejects.toThrow(/model_assignments_fallback_ck/);
    await expect(assign(A, 'cfo', active, { effort: 'enorme' })).rejects.toThrow(/model_assignments_effort_ck/);
    await expect(assign(A, 'cfo', await entry(B))).rejects.toThrow(/model_assignments_primary_entry_id_fkey|principale non è attiva/);
  });

  it('sola aggiunta: niente modifiche né cancellazioni', async () => {
    const id = await assign(A, 'ceo', await entry(A));
    await expect(sql`update model_assignments set effort = 'max' where id = ${id}`).rejects.toThrow(/sola aggiunta/);
    await expect(sql`delete from model_assignments where id = ${id}`).rejects.toThrow(/sola aggiunta/);
  });
});

describe('forzature della classe dei dati', () => {
  let usEntry = '';
  let euEntry = '';
  let assignment = '';
  beforeAll(async () => {
    usEntry = await entry(A);
    euEntry = await entry(A, { route: 'anthropic_bedrock', model_id: 'anthropic.claude-opus-5-5', route_config: bedrockConfig() });
    assignment = await assign(A, 'cmo', usEntry, { fallback: euEntry });
  });

  it('scadenza dopo 720 ore esatte, imposta dal database', async () => {
    await override(A, { agentKey: 'cmo', taskKey: 'cmo.drafting', entryId: usEntry, assignmentId: assignment });
    const createdAt = new Date('2026-10-20T10:00:00.000Z');
    await expect(
      override(A, {
        agentKey: 'cmo',
        taskKey: 'cmo.drafting',
        entryId: usEntry,
        assignmentId: assignment,
        createdAt,
        expiresAt: new Date(createdAt.getTime() + 31 * 24 * 3600_000),
      }),
    ).rejects.toThrow(/model_data_class_overrides_expires_ck/);
  });

  it('compito dell’agente, voce dell’assegnazione, motivo non vuoto e non troppo lungo', async () => {
    const base = { agentKey: 'cmo', entryId: usEntry, assignmentId: assignment };
    await expect(override(A, { ...base, taskKey: 'cfo.commentary' })).rejects.toThrow(/non è dell'agente/);
    await expect(override(A, { ...base, taskKey: 'cmo.Drafting' })).rejects.toThrow(/model_data_class_overrides_task_key_ck/);
    await expect(override(A, { ...base, taskKey: 'cmo.drafting', entryId: await entry(A) })).rejects.toThrow(
      /non è nell'assegnazione/,
    );
    await expect(override(A, { ...base, taskKey: 'cmo.drafting', reason: '  ' })).rejects.toThrow(/model_data_class_overrides_reason_ck/);
    await expect(override(A, { ...base, taskKey: 'cmo.drafting', reason: 'x'.repeat(2001) })).rejects.toThrow(
      /model_data_class_overrides_reason_ck/,
    );
    const otherAssignment = await assign(A, 'cfo', usEntry);
    await expect(override(A, { ...base, taskKey: 'cmo.drafting', assignmentId: otherAssignment })).rejects.toThrow(
      /non è nell'assegnazione/,
    );
    // anche la riserva può essere forzata
    await override(A, { ...base, taskKey: 'cmo.mail_triage', entryId: euEntry });
  });

  it('nasce non revocata; si revoca una volta, con chi e (facoltativa) una nota; nient’altro cambia', async () => {
    const id = await override(A, { agentKey: 'cmo', taskKey: 'cmo.drafting', entryId: usEntry, assignmentId: assignment });
    await expect(sql`update model_data_class_overrides set reason = 'altro' where id = ${id}`).rejects.toThrow(/si revoca soltanto/);
    await expect(sql`update model_data_class_overrides set expires_at = expires_at + interval '1 day' where id = ${id}`).rejects.toThrow(
      /si revoca soltanto/,
    );
    await expect(sql`update model_data_class_overrides set revoke_note = 'nota' where id = ${id}`).rejects.toThrow(
      /model_data_class_overrides_note_ck|unica modifica/,
    );
    await expect(sql`update model_data_class_overrides set revoked_at = now() where id = ${id}`).rejects.toThrow(
      /model_data_class_overrides_revoked_ck/,
    );
    await expect(
      sql`update model_data_class_overrides set revoked_at = now(), revoked_by = ${B.user} where id = ${id}`,
    ).rejects.toThrow(/model_data_class_overrides_revoked_by_fkey/);
    await sql`update model_data_class_overrides set revoked_at = now(), revoked_by = ${A.user}, revoke_note = 'Modello cambiato' where id = ${id}`;
    await expect(
      sql`update model_data_class_overrides set revoked_at = now(), revoked_by = ${A.user} where id = ${id}`,
    ).rejects.toThrow(/già revocata/);
    await expect(sql`delete from model_data_class_overrides where id = ${id}`).rejects.toThrow(/non si cancella/);
  });

  it('una forzatura scaduta si può ancora revocare (una volta)', async () => {
    const createdAt = new Date('2026-09-01T10:00:00.000Z');
    const id = await override(A, { agentKey: 'cmo', taskKey: 'cmo.drafting', entryId: usEntry, assignmentId: assignment, createdAt });
    await sql`update model_data_class_overrides set revoked_at = now(), revoked_by = ${A.user} where id = ${id}`;
  });

  it('la lettura per la decisione tiene solo le forzature non revocate e non scadute', async () => {
    const fresh = await assign(A, 'cmo', usEntry, { fallback: euEntry });
    const now = new Date('2026-11-17T12:00:00.000Z');
    const valid = await override(A, { agentKey: 'cmo', taskKey: 'cmo.drafting', entryId: usEntry, assignmentId: fresh });
    await override(A, {
      agentKey: 'cmo',
      taskKey: 'cmo.drafting',
      entryId: usEntry,
      assignmentId: fresh,
      createdAt: new Date(now.getTime() - OVERRIDE_TTL_MS),
    });
    const facts = await loadModelCallFacts(db, { organizationId: A.org, agentKey: 'cmo', now });
    expect(facts.assignment?.id).toBe(fresh);
    expect(facts.entries.map((e) => e.id).sort()).toEqual([usEntry, euEntry].sort());
    expect(facts.overrides.map((o) => o.id)).toContain(valid);
    for (const o of facts.overrides) expect(o.expiresAt.getTime()).toBeGreaterThan(now.getTime());
    expect(facts.overrides.every((o) => o.revokedAt === null)).toBe(true);
  });
});

describe('registro delle chiamate', () => {
  let target: Parameters<typeof recordStartedModelCall>[1]['target'];
  // Dalla migrazione 0024 ogni chiamata parte con la prenotazione su una versione del tetto (qui zero: non consuma).
  let reservation: { budgetVersionId: string; reservedEur: string };
  beforeAll(async () => {
    const version = await insertModelBudgetVersion(db, {
      organizationId: A.org,
      userId: A.user,
      version: 1,
      monthlyLimitEur: '120.00',
      dailyLimitEur: '8.00',
      perCallLimitEur: '2.00',
      usdEurRate: '0.92',
      alertThresholds: [50, 80],
      reason: 'Tetto di prova',
      now: new Date('2026-11-17T09:00:00Z'),
    });
    reservation = { budgetVersionId: version.id, reservedEur: '0' };
    const id = await entry(A);
    const assignment = await assign(A, 'rnd', id);
    target = {
      agentId: A.agents.rnd as string,
      dataClass: 'public',
      assignmentId: assignment,
      entryId: id,
      route: 'anthropic_api',
      modelId: 'claude-opus-5-5',
      region: 'us',
      overrideId: null,
      attempt: 1,
    };
  });

  const started = () =>
    recordStartedModelCall(db, {
      organizationId: A.org,
      agentKey: 'rnd',
      taskKey: 'rnd.research',
      target,
      now: new Date('2026-11-17T10:00:00Z'),
      reservation,
    });
  const usage = { inputTokens: 10, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0005', currency: 'USD' as const };

  it('nasce started e si chiude una volta sola; poi non cambia più', async () => {
    const id = await started();
    await finishModelCall(db, {
      organizationId: A.org,
      callId: id,
      startedAt: new Date('2026-11-17T10:00:00Z'),
      finishedAt: new Date('2026-11-17T10:00:01.250Z'),
      outcome: { status: 'completed', usage },
      costEur: '0.0005',
    });
    const [row] = await sql`select status, duration_ms, estimated_cost, currency, input_tokens from model_calls where id = ${id}`;
    expect(row).toEqual({ status: 'completed', duration_ms: 1250, estimated_cost: '0.0005', currency: 'USD', input_tokens: 10 });
    await expect(sql`update model_calls set status = 'failed', error_code = 'TIMEOUT' where id = ${id}`).rejects.toThrow(/già chiusa/);
    await expect(sql`delete from model_calls where id = ${id}`).rejects.toThrow(/non si cancella/);
    await expect(
      finishModelCall(db, {
        organizationId: A.org,
        callId: id,
        startedAt: new Date('2026-11-17T10:00:00Z'),
        finishedAt: new Date('2026-11-17T10:00:02Z'),
        outcome: { status: 'failed', errorCode: 'TIMEOUT', usage: null },
        costEur: '0',
      }),
    ).rejects.toThrow(/non chiusa/);
  });

  it('chiusura: stato finale, identità ferma, campi coerenti', async () => {
    const id = await started();
    await expect(sql`update model_calls set status = 'denied', deny_code = 'X', finished_at = now(), duration_ms = 0 where id = ${id}`).rejects.toThrow(
      /chiusura denied non ammessa/,
    );
    await expect(
      sql`update model_calls set status = 'failed', error_code = 'TIMEOUT', finished_at = started_at, duration_ms = 0, model_id = 'altro' where id = ${id}`,
    ).rejects.toThrow(/identità della chiamata/);
    await expect(
      sql`update model_calls set status = 'failed', finished_at = started_at, duration_ms = 0, cost_eur = 0 where id = ${id}`,
    ).rejects.toThrow(/model_calls_error_code_ck/);
    await expect(
      sql`update model_calls set status = 'completed', finished_at = started_at, duration_ms = 0, cost_eur = 0 where id = ${id}`,
    ).rejects.toThrow(/model_calls_completed_ck/);
    await expect(
      sql`update model_calls set status = 'refused', refusal_category = 'cyber', finished_at = started_at, cost_eur = 0 where id = ${id}`,
    ).rejects.toThrow(/model_calls_finished_ck/);
    await expect(
      sql`update model_calls set status = 'refused', refusal_category = 'cyber', finished_at = started_at, duration_ms = 0 where id = ${id}`,
    ).rejects.toThrow(/model_calls_cost_eur_ck/);
    await sql`update model_calls set status = 'refused', refusal_category = 'cyber', finished_at = started_at, duration_ms = 0, cost_eur = 0 where id = ${id}`;
  });

  it('nasce solo started o denied; started con voce, strada, modello, regione e tentativo; mai già con token', async () => {
    const row = {
      organization_id: A.org,
      agent_key: 'rnd',
      agent_id: A.agents.rnd,
      task_key: 'rnd.research',
      status: 'completed',
      started_at: new Date(),
      finished_at: new Date(),
      duration_ms: 0,
      input_tokens: 1,
      output_tokens: 1,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      estimated_cost: '0',
      currency: 'USD',
    };
    await expect(sql`insert into model_calls ${sql(row)}`).rejects.toThrow(/nasce started o denied/);
    await expect(
      sql`insert into model_calls ${sql({ organization_id: A.org, agent_key: 'rnd', task_key: 'rnd.research', status: 'started', started_at: new Date() })}`,
    ).rejects.toThrow(/parte solo con la prenotazione/);
    await expect(
      sql`insert into model_calls ${sql({
        organization_id: A.org,
        agent_key: 'rnd',
        task_key: 'rnd.research',
        status: 'started',
        started_at: new Date(),
        budget_version_id: reservation.budgetVersionId,
        reserved_eur: '0',
      })}`,
    ).rejects.toThrow(/model_calls_target_ck/);
    await expect(
      sql`insert into model_calls ${sql({ organization_id: A.org, agent_key: 'rnd', task_key: 'x', status: 'denied', started_at: new Date() })}`,
    ).rejects.toThrow(/model_calls_deny_code_ck|model_calls_finished_ck/);
  });

  it('negata dai controlli: riga chiusa anche senza agente, compito o voce', async () => {
    const id = await recordDeniedModelCall(db, {
      organizationId: A.org,
      agentKey: 'sconosciuto',
      taskKey: 'qualcosa.che.non.esiste',
      denyCode: 'AGENT_INACTIVE',
      now: new Date('2026-11-17T10:00:00Z'),
    });
    const [row] = await sql`select status, deny_code, agent_id, entry_id, duration_ms from model_calls where id = ${id}`;
    expect(row).toEqual({ status: 'denied', deny_code: 'AGENT_INACTIVE', agent_id: null, entry_id: null, duration_ms: 0 });
    await expect(sql`update model_calls set deny_code = 'ALTRO' where id = ${id}`).rejects.toThrow(/già chiusa/);
    expect(
      await rejection(
        recordDeniedModelCall(db, { organizationId: A.org, agentKey: 'rnd', taskKey: 'rnd.research', denyCode: 'minuscolo', now: new Date() }),
      ),
    ).toMatch(/model_calls_deny_code_ck/);
  });

  it('una forzatura indicata deve essere della stessa terna', async () => {
    const us = await entry(A);
    const assignment = await assign(A, 'cmo', us);
    const forced = await override(A, { agentKey: 'cmo', taskKey: 'cmo.drafting', entryId: us, assignmentId: assignment });
    const cmoTarget = { ...target, agentId: A.agents.cmo as string, dataClass: 'personal' as const, assignmentId: assignment, entryId: us };
    await recordStartedModelCall(db, {
      organizationId: A.org,
      agentKey: 'cmo',
      taskKey: 'cmo.drafting',
      target: { ...cmoTarget, overrideId: forced },
      now: new Date(),
      reservation,
    });
    expect(
      await rejection(
        recordStartedModelCall(db, {
          organizationId: A.org,
          agentKey: 'cmo',
          taskKey: 'cmo.mail_triage',
          target: { ...cmoTarget, overrideId: forced },
          now: new Date(),
          reservation,
        }),
      ),
    ).toMatch(/non è di questa terna/);
  });

  it('riferimenti della stessa azienda', async () => {
    expect(
      await rejection(
        recordStartedModelCall(db, { organizationId: B.org, agentKey: 'rnd', taskKey: 'rnd.research', target, now: new Date(), reservation }),
      ),
    ).toMatch(/model_calls_(agent|assignment|entry)_id_fkey/);
  });
});

describe('strade dichiarate dal worker', () => {
  it('scrive solo se cambia; nessuna cancellazione', async () => {
    const first = new Date('2026-11-17T08:00:00.000Z');
    await declareModelProviderStatus(db, { organizationId: A.org, route: 'anthropic_api', configured: true, now: first });
    await declareModelProviderStatus(db, { organizationId: A.org, route: 'anthropic_api', configured: true, now: new Date('2026-11-17T09:00:00Z') });
    await declareModelProviderStatus(db, { organizationId: A.org, route: 'anthropic_bedrock', configured: false, now: first });
    let rows = await loadModelProviderStatus(db, A.org);
    expect(rows.map((r) => [r.route, r.configured, new Date(r.declaredAt).toISOString()])).toEqual([
      ['anthropic_api', true, first.toISOString()],
      ['anthropic_bedrock', false, first.toISOString()],
    ]);
    const later = new Date('2026-11-17T10:00:00.000Z');
    await declareModelProviderStatus(db, { organizationId: A.org, route: 'anthropic_api', configured: false, now: later });
    rows = await loadModelProviderStatus(db, A.org);
    expect(rows[0]).toMatchObject({ route: 'anthropic_api', configured: false });
    expect(new Date(rows[0]?.declaredAt ?? '').toISOString()).toBe(later.toISOString());
    await expect(sql`delete from model_provider_status where organization_id = ${A.org}`).rejects.toThrow(/non si cancella/);
    await expect(sql`update model_provider_status set route = 'anthropic_bedrock' where organization_id = ${A.org} and route = 'anthropic_api'`).rejects.toThrow(
      /non cambiano|model_provider_status_pkey/,
    );
    await expect(
      sql`insert into model_provider_status (organization_id, route, configured, declared_at) values (${A.org}, 'azure_openai', true, now())`,
    ).rejects.toThrow(/model_provider_status_route_ck/);
  });
});

describe('strade compatibili OpenAI (migrazione 0021)', () => {
  it('voci valide: openai e openrouter con l’endpoint, lmstudio senza configurazione', async () => {
    await entry(A, { route: 'openai', model_id: 'gpt-5.1', route_config: '{"endpoint": "global"}' });
    await entry(A, { route: 'openai', model_id: 'gpt-5.1', route_config: '{"endpoint": "eu"}' });
    await entry(A, { route: 'openrouter', model_id: 'meta-llama/llama-4-maverick:free', route_config: '{"endpoint": "global"}' });
    await entry(A, { route: 'openrouter', model_id: 'anthropic/claude-opus-5-5', route_config: '{"endpoint": "eu"}' });
    await entry(A, { route: 'lmstudio', model_id: 'qwen3-32b@q4_k_m', route_config: '{}', input_price_per_mtok: '0', output_price_per_mtok: '0' });
  });

  it('configurazione: solo l’endpoint global o eu, mai un indirizzo; lmstudio vuota', async () => {
    const config = /model_catalog_entries_route_config_ck/;
    for (const route of ['openai', 'openrouter']) {
      for (const bad of [
        '{}',
        '{"endpoint": "us"}',
        '{"endpoint": "EU"}',
        '{"endpoint": 1}',
        '{"endpoint": "https://attaccante.example/v1"}',
        '{"endpoint": "eu", "baseURL": "http://169.254.169.254/"}',
        '{"endpoint": "global", "apiKey": "x"}',
        '{"awsRegion": "eu-central-1"}',
        '[]',
      ]) {
        await expect(entry(A, { route, model_id: 'gpt-5.1', route_config: bad })).rejects.toThrow(config);
      }
    }
    await expect(entry(A, { route: 'lmstudio', model_id: 'qwen3-32b', route_config: '{"baseURL": "http://127.0.0.1:1234/v1"}' })).rejects.toThrow(
      config,
    );
    await expect(entry(A, { route: 'lmstudio', model_id: 'qwen3-32b', route_config: '{"endpoint": "eu"}' })).rejects.toThrow(config);
    // le strade di prima non cambiano
    await expect(entry(A, { route: 'anthropic_api', route_config: '{"endpoint": "eu"}' })).rejects.toThrow(config);
  });

  it('registro delle chiamate con una strada nuova', async () => {
    const rows = await sql`insert into model_calls (organization_id, agent_key, task_key, route, status, deny_code, started_at,
      finished_at, duration_ms)
      values (${A.org}, 'rnd', 'rnd.research', 'lmstudio', 'denied', 'PROVIDER_NOT_CONFIGURED', now(), now(), 0) returning id`;
    expect(rows).toHaveLength(1);
    await expect(
      sql`insert into model_calls (organization_id, agent_key, task_key, route, status, deny_code, started_at, finished_at, duration_ms)
        values (${A.org}, 'rnd', 'rnd.research', 'azure_openai', 'denied', 'PROVIDER_NOT_CONFIGURED', now(), now(), 0)`,
    ).rejects.toThrow(/model_calls_route_ck/);
  });

  it('stato delle strade: endpoint dichiarati, ordinati, solo per openai e openrouter; scrive solo se cambiano', async () => {
    const first = new Date('2026-11-17T08:00:00.000Z');
    await declareModelProviderStatus(db, { organizationId: B.org, route: 'openai', configured: true, endpoints: ['global'], now: first });
    await declareModelProviderStatus(db, { organizationId: B.org, route: 'openai', configured: true, endpoints: ['global'], now: new Date('2026-11-17T09:00:00Z') });
    await declareModelProviderStatus(db, { organizationId: B.org, route: 'openrouter', configured: true, endpoints: ['global', 'eu'], now: first });
    await declareModelProviderStatus(db, { organizationId: B.org, route: 'lmstudio', configured: true, now: first });
    let rows = await loadModelProviderStatus(db, B.org);
    expect(rows.map((r) => [r.route, r.configured, r.endpoints, new Date(r.declaredAt).toISOString()])).toEqual([
      ['lmstudio', true, [], first.toISOString()],
      ['openai', true, ['global'], first.toISOString()],
      ['openrouter', true, ['eu', 'global'], first.toISOString()],
    ]);
    // arriva la chiave europea: cambia solo l'elenco degli endpoint, e la riga si riscrive
    const later = new Date('2026-11-17T10:00:00.000Z');
    await declareModelProviderStatus(db, { organizationId: B.org, route: 'openai', configured: true, endpoints: ['eu', 'global'], now: later });
    rows = await loadModelProviderStatus(db, B.org);
    expect(rows.find((r) => r.route === 'openai')).toMatchObject({ endpoints: ['eu', 'global'] });
    expect(new Date(rows.find((r) => r.route === 'openai')?.declaredAt ?? '').toISOString()).toBe(later.toISOString());
  });

  it('CHECK degli endpoint: coerenti con la strada e con «configurata»', async () => {
    const insert = (route: string, configured: boolean, endpoints: string) =>
      sql`insert into model_provider_status (organization_id, route, configured, endpoints, declared_at)
        values (${A.org}, ${route}, ${configured}, ${endpoints}::text[], now())`;
    const check = /model_provider_status_endpoints_ck/;
    await expect(insert('openai', true, '{}')).rejects.toThrow(check);
    await expect(insert('openai', false, '{global}')).rejects.toThrow(check);
    await expect(insert('openai', true, '{us}')).rejects.toThrow(check);
    await expect(insert('openai', true, '{global,eu}')).rejects.toThrow(check);
    await expect(insert('openai', true, '{eu,eu}')).rejects.toThrow(check);
    await expect(insert('openai', true, '{https://attaccante.example}')).rejects.toThrow(check);
    await expect(insert('lmstudio', true, '{global}')).rejects.toThrow(check);
    await expect(insert('anthropic_bedrock', true, '{eu}')).rejects.toThrow(check);
    await expect(
      sql`insert into model_provider_status (organization_id, route, configured, endpoints, declared_at)
        values (${A.org}, 'openrouter', true, null, now())`,
    ).rejects.toThrow(/null value|not-null|endpoints/);
    await insert('openrouter', false, '{}');
    await insert('openai', true, '{eu}');
  });
});

describe('ChatGPT con l’abbonamento (migrazione 0022)', () => {
  it('voce valida senza configurazione e con prezzi 0', async () => {
    await entry(A, { route: 'openai_chatgpt', model_id: 'gpt-6.1-sol', route_config: '{}', input_price_per_mtok: '0', output_price_per_mtok: '0' });
  });

  it('configurazione: solo vuota, mai endpoint, indirizzi o credenziali', async () => {
    const config = /model_catalog_entries_route_config_ck/;
    for (const bad of [
      '{"endpoint": "global"}',
      '{"endpoint": "eu"}',
      '{"baseURL": "https://chatgpt.com/backend-api"}',
      '{"accessToken": "x"}',
      '{"clientId": "oaiapp_finto"}',
      '[]',
    ]) {
      await expect(entry(A, { route: 'openai_chatgpt', model_id: 'gpt-6.1-sol', route_config: bad })).rejects.toThrow(config);
    }
  });

  it('registro delle chiamate con la strada nuova', async () => {
    const rows = await sql`insert into model_calls (organization_id, agent_key, task_key, route, status, deny_code, started_at,
      finished_at, duration_ms)
      values (${A.org}, 'rnd', 'rnd.research', 'openai_chatgpt', 'denied', 'PROVIDER_NOT_CONFIGURED', now(), now(), 0) returning id`;
    expect(rows).toHaveLength(1);
  });

  it('stato «da riautorizzare»: dichiarato, letto, riscritto solo se cambia', async () => {
    const first = new Date('2026-11-17T08:00:00.000Z');
    await declareModelProviderStatus(db, { organizationId: B.org, route: 'openai_chatgpt', configured: true, now: first });
    let row = (await loadModelProviderStatus(db, B.org)).find((r) => r.route === 'openai_chatgpt');
    expect(row).toMatchObject({ configured: true, reauthorizationRequired: false, endpoints: [] });
    const later = new Date('2026-11-17T09:00:00.000Z');
    await declareModelProviderStatus(db, { organizationId: B.org, route: 'openai_chatgpt', configured: true, reauthorizationRequired: true, now: later });
    row = (await loadModelProviderStatus(db, B.org)).find((r) => r.route === 'openai_chatgpt');
    expect(row).toMatchObject({ configured: true, reauthorizationRequired: true });
    expect(new Date(row?.declaredAt ?? '').toISOString()).toBe(later.toISOString());
    // stessa dichiarazione: nessuna riscrittura
    await declareModelProviderStatus(db, {
      organizationId: B.org,
      route: 'openai_chatgpt',
      configured: true,
      reauthorizationRequired: true,
      now: new Date('2026-11-17T10:00:00Z'),
    });
    row = (await loadModelProviderStatus(db, B.org)).find((r) => r.route === 'openai_chatgpt');
    expect(new Date(row?.declaredAt ?? '').toISOString()).toBe(later.toISOString());
    // le altre strade restano senza lo stato
    expect((await loadModelProviderStatus(db, B.org)).filter((r) => r.route !== 'openai_chatgpt').every((r) => !r.reauthorizationRequired)).toBe(true);
  });

  it('CHECK: «da riautorizzare» solo per openai_chatgpt e solo su una strada configurata', async () => {
    const insert = (org: string, route: string, configured: boolean, reauthorization: boolean) =>
      sql`insert into model_provider_status (organization_id, route, configured, reauthorization_required, declared_at)
        values (${org}, ${route}, ${configured}, ${reauthorization}, now())`;
    const check = /model_provider_status_reauthorization_ck/;
    await expect(insert(A.org, 'openai_chatgpt', false, true)).rejects.toThrow(check);
    await expect(insert(A.org, 'anthropic_api', true, true)).rejects.toThrow(check);
    await expect(insert(A.org, 'lmstudio', true, true)).rejects.toThrow(check);
    await expect(
      sql`insert into model_provider_status (organization_id, route, configured, reauthorization_required, declared_at)
        values (${A.org}, 'openai_chatgpt', true, null, now())`,
    ).rejects.toThrow(/null value|not-null|reauthorization_required/);
    // un endpoint su questa strada non è ammesso
    await expect(
      sql`insert into model_provider_status (organization_id, route, configured, endpoints, declared_at)
        values (${A.org}, 'openai_chatgpt', true, '{global}'::text[], now())`,
    ).rejects.toThrow(/model_provider_status_endpoints_ck/);
    await insert(A.org, 'openai_chatgpt', true, true);
    // da riautorizzare a non configurata senza togliere lo stato: rifiutato
    await expect(
      sql`update model_provider_status set configured = false where organization_id = ${A.org} and route = 'openai_chatgpt'`,
    ).rejects.toThrow(check);
  });
});

describe('audit', () => {
  const audit = (kind: string, actor: 'owner' | 'system', reason: string | null) =>
    sql`insert into audit_events (organization_id, kind, actor_kind, actor_user_id, reason)
      values (${A.org}, ${kind}, ${actor}, ${actor === 'owner' ? A.user : null}, ${reason})`;

  it('quattro tipi nuovi, solo del proprietario; la forzatura vuole il motivo', async () => {
    for (const kind of ['model_catalog_changed', 'model_assignment_changed', 'model_override_created', 'model_override_revoked']) {
      await audit(kind, 'owner', 'Motivo');
      await expect(audit(kind, 'system', 'Motivo')).rejects.toThrow(/audit_events_model_owner_ck/);
    }
    await expect(audit('model_override_created', 'owner', ' ')).rejects.toThrow(/audit_events_model_override_reason_ck/);
    await audit('model_override_revoked', 'owner', null);
    await expect(audit('model_inventato', 'owner', null)).rejects.toThrow(/audit_events_kind_ck/);
  });
});
