import { COMMERCIAL_CHAIN_STOP_CODES, commercialChainStopForReport } from '@iconweave/contracts';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMMERCIAL_CHAIN_CAP_SQLSTATE, isChainCapViolation } from '../src/commercial-chains.js';
import { databaseUnavailableCode } from '../src/database-failure.js';
import { createDatabase, type Database } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Catena commerciale (migrazione 0069) su PostgreSQL reale, scritture dirette: una sola catena in corso per trattativa,
// trattativa aperta all'avvio, passi in ordine e solo dopo quello prima fatto, righe finite immutabili, nessuna
// cancellazione, esiti in sola aggiunta, tetto all'accodamento, collegamento del rapporto fisso e solo al passo in corso,
// arresto della catena quando un passo è negato, non riuscito o interrotto (stessa regola dei contratti).

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };
type Owner = typeof A;
const NOW = '2026-12-10T09:00:00.000Z';
const STEPS = ['cmo.offer_draft', 'proposal_version', 'cto.offer_estimate', 'cfo.offer_review', 'ceo.offer_assessment'];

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

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return String((error as { message?: unknown }).message);
  }
  throw new Error('Scrittura accettata');
}

async function opportunity(owner: Owner, stage = 'open'): Promise<string> {
  const [client] = await sql`insert into clients (organization_id, kind, name) values (${owner.org}, 'company', 'Cliente') returning id`;
  const [row] = await sql`insert into opportunities (organization_id, client_id, title, stage, lost_reason)
    values (${owner.org}, ${client?.id}, 'Trattativa', ${stage}, ${stage === 'lost' ? 'Persa' : null}) returning id`;
  return row?.id as string;
}

async function chain(owner: Owner, opportunityId: string, cap = '1.0000'): Promise<string> {
  const [row] = await sql`insert into commercial_chains (organization_id, opportunity_id, started_by, started_at, cap_eur, max_cost_eur,
      planned_steps, current_step, updated_at)
    values (${owner.org}, ${opportunityId}, ${owner.user}, ${NOW}, ${cap}, '0.5000', ${STEPS}, 'cmo.offer_draft', ${NOW}) returning id`;
  return row?.id as string;
}

async function report(owner: Owner, chainId: string, opportunityId: string, taskKey = 'cmo.offer_draft', agent = 'cmo'): Promise<string> {
  const [row] = await sql`insert into agent_reports (organization_id, agent_id, task_key, requested_by, requested_at, origin,
      opportunity_id, commercial_chain_id)
    values (${owner.org}, ${owner.agents[agent] as string}, ${taskKey}, ${owner.user}, ${NOW}, 'manual', ${opportunityId}, ${chainId}) returning id`;
  return row?.id as string;
}

describe('catena commerciale nel database', () => {
  it('nasce solo su una trattativa aperta, al primo passo, una in corso per trattativa', async () => {
    const closed = await opportunity(A, 'won');
    expect(await rejection(chain(A, closed))).toMatch(/trattativa non è aperta/);
    const open = await opportunity(A);
    const first = await chain(A, open);
    expect(await rejection(chain(A, open))).toMatch(/commercial_chains_running_uq|duplicate/);
    expect(await rejection(chain(A, await opportunity(A), '0'))).toMatch(/commercial_chains_cap_ck/);
    expect(
      await rejection(sql`insert into commercial_chains (organization_id, opportunity_id, started_by, started_at, cap_eur, max_cost_eur,
        planned_steps, current_step, updated_at)
      values (${A.org}, ${await opportunity(A)}, ${A.user}, ${NOW}, '1', '0', ${['cto.offer_estimate']}, 'cto.offer_estimate', ${NOW})`),
    ).toMatch(/commercial_chains_steps_ck/);
    // Un'altra azienda non usa la trattativa (chiave composta).
    expect(await rejection(chain(B, open))).toMatch(/non è aperta|foreign key/);
    await sql`update commercial_chains set status = 'cancelled', cancel_reason = 'Prova', cancelled_by = ${A.user}, finished_at = ${NOW}
      where id = ${first}`;
    await chain(A, open);
  });

  it('i passi vanno in ordine e solo dopo quello prima fatto', async () => {
    const opp = await opportunity(A);
    const id = await chain(A, opp);
    expect(await rejection(sql`update commercial_chains set current_step = 'cto.offer_estimate' where id = ${id}`)).toMatch(/in ordine/);
    expect(await rejection(sql`update commercial_chains set current_step = 'proposal_version' where id = ${id}`)).toMatch(/non è fatto/);
    const draft = await report(A, id, opp);
    // Un rapporto per passo: lo stesso passo non si accoda una seconda volta (mai un nuovo tentativo).
    expect(await rejection(report(A, id, opp))).toMatch(/agent_reports_commercial_chain_step_uq|duplicate/);
    // Il rapporto è del passo in corso.
    expect(await rejection(report(A, id, opp, 'cto.offer_estimate', 'cto'))).toMatch(/non è in corso a questo passo/);
    // Il rapporto del passo è in coda, non completato: il passo non è fatto.
    expect(await rejection(sql`update commercial_chains set current_step = 'proposal_version' where id = ${id}`)).toMatch(/non è fatto/);
    expect(await rejection(sql`update agent_reports set commercial_chain_id = null where id = ${draft}`)).toMatch(/non cambia/);
  });

  it('righe finite immutabili, nessuna cancellazione, esiti in sola aggiunta', async () => {
    const opp = await opportunity(A);
    const id = await chain(A, opp);
    await sql`insert into commercial_chain_events (organization_id, chain_id, kind, actor_user_id) values (${A.org}, ${id}, 'started', ${A.user})`;
    expect(await rejection(sql`update commercial_chain_events set code = 'X' where chain_id = ${id}`)).toMatch(/sola aggiunta/);
    expect(await rejection(sql`delete from commercial_chain_events where chain_id = ${id}`)).toMatch(/sola aggiunta/);
    expect(await rejection(sql`delete from commercial_chains where id = ${id}`)).toMatch(/non si cancella/);
    expect(await rejection(sql`truncate commercial_chains cascade`)).toMatch(/nessuno svuotamento/);
    // Ferma senza motivo ⇒ rifiutata; con un codice fuori elenco ⇒ rifiutata.
    expect(await rejection(sql`update commercial_chains set status = 'stopped', finished_at = ${NOW} where id = ${id}`)).toMatch(/stop_code/);
    expect(await rejection(sql`update commercial_chains set status = 'stopped', stop_code = 'BOH', finished_at = ${NOW} where id = ${id}`)).toMatch(
      /stop_code/,
    );
    expect(await rejection(sql`update commercial_chains set status = 'ready_for_consent', finished_at = ${NOW} where id = ${id}`)).toMatch(
      /ready_ck|pronta/,
    );
    await sql`update commercial_chains set status = 'stopped', stop_code = 'STEP_FAILED', finished_at = ${NOW} where id = ${id}`;
    expect(await rejection(sql`update commercial_chains set stop_detail = 'X' where id = ${id}`)).toMatch(/già finita/);
  });

  it('l’accodamento di un passo vuole il costo massimo nel residuo del tetto', async () => {
    const opp = await opportunity(A);
    const id = await chain(A, opp, '0.0500');
    const draft = await report(A, id, opp);
    expect(
      await rejection(sql`insert into commercial_chain_events (organization_id, chain_id, kind, step, report_id, max_cost_eur, committed_eur)
        values (${A.org}, ${id}, 'step_queued', 'cmo.offer_draft', ${draft}, '0.0600', '0')`),
    ).toMatch(/residuo del tetto/);
    const [row] = await sql`insert into commercial_chain_events (organization_id, chain_id, kind, step, report_id, max_cost_eur, committed_eur)
        values (${A.org}, ${id}, 'step_queued', 'cmo.offer_draft', ${draft}, '0.0500', '9') returning committed_eur`;
    // L'impegnato salvato è quello letto dal database, non quello dichiarato.
    expect(row?.committed_eur).toBe('0.0000');
  });

  it('il rifiuto del tetto ha un SQLSTATE proprio (IWC01), lo stesso nei due trigger, riconosciuto dal solo codice', async () => {
    expect(COMMERCIAL_CHAIN_CAP_SQLSTATE).toBe('IWC01');
    const migration = readFileSync(new URL('../drizzle/0069_catena_commerciale.sql', import.meta.url), 'utf8');
    expect(migration.match(/errcode = 'IWC01'/g)?.length).toBe(2);
    const opp = await opportunity(A);
    const id = await chain(A, opp, '0.0500');
    const draft = await report(A, id, opp);
    let caught: unknown = null;
    try {
      await sql`insert into commercial_chain_events (organization_id, chain_id, kind, step, report_id, max_cost_eur, committed_eur)
        values (${A.org}, ${id}, 'step_queued', 'cmo.offer_draft', ${draft}, '0.0600', '0')`;
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'IWC01' });
    expect(isChainCapViolation(caught)).toBe(true);
    expect(isChainCapViolation({ cause: caught })).toBe(true);
    // Non è un'indisponibilità del database (né per l'API né per il worker).
    expect(databaseUnavailableCode(caught)).toBeNull();
    // Riconosciuto dal codice, mai dal testo: lo stesso messaggio con un altro codice non conta.
    expect(isChainCapViolation({ code: '23514', message: 'commercial_chain_events_guard: residuo del tetto' })).toBe(false);
    // Il trigger delle chiamate (`model_calls_chain_cap_guard`) usa lo stesso codice: lo prova la catena nel worker.
  });

  it('un passo negato, non riuscito o interrotto ferma la catena con la regola dei contratti', async () => {
    const cases: Array<[status: 'failed' | 'denied', outcome: string]> = [
      ['failed', 'LEASE_EXPIRED'],
      ['failed', 'WORKER_STOPPED'],
      ['denied', 'QUEUE_EXPIRED'],
      ['denied', 'EMERGENCY_STOP'],
      ['denied', 'CHAIN_BUDGET_REACHED'],
      ['denied', 'SUBJECT_CLOSED'],
      ['denied', 'MODEL_NOT_ASSIGNED'],
      ['failed', 'OUTPUT_INVALID'],
    ];
    for (const [status, outcome] of cases) {
      const opp = await opportunity(A);
      const id = await chain(A, opp);
      const draft = await report(A, id, opp);
      await sql`update agent_reports set status = ${status}, outcome_code = ${outcome}, finished_at = ${NOW} where id = ${draft}`;
      const [row] = await sql`select status, stop_code, stop_detail from commercial_chains where id = ${id}`;
      const expected = commercialChainStopForReport(status, outcome);
      expect(COMMERCIAL_CHAIN_STOP_CODES).toContain(expected);
      expect(row).toEqual({ status: 'stopped', stop_code: expected, stop_detail: outcome });
      const [event] = await sql`select kind, code, report_id from commercial_chain_events where chain_id = ${id}`;
      expect(event).toEqual({ kind: 'stopped', code: expected, report_id: draft });
    }
    // L'annullamento chiude il passo in coda senza un secondo arresto.
    const opp = await opportunity(A);
    const id = await chain(A, opp);
    const draft = await report(A, id, opp);
    await sql`update commercial_chains set status = 'cancelled', cancel_reason = 'Prova', cancelled_by = ${A.user}, finished_at = ${NOW} where id = ${id}`;
    await sql`update agent_reports set status = 'denied', outcome_code = 'CHAIN_CANCELLED', finished_at = ${NOW} where id = ${draft}`;
    const [row] = await sql`select status, stop_code from commercial_chains where id = ${id}`;
    expect(row).toEqual({ status: 'cancelled', stop_code: null });
  });

  it('avvio e annullamento sono atti del proprietario nell’audit', async () => {
    expect(
      await rejection(sql`insert into audit_events (organization_id, kind, actor_kind) values (${A.org}, 'commercial_chain_started', 'system')`),
    ).toMatch(/audit_events_commercial_chain_ck/);
    await sql`insert into audit_events (organization_id, kind, actor_kind, actor_user_id) values (${A.org}, 'commercial_chain_started', 'owner', ${A.user})`;
  });
});
