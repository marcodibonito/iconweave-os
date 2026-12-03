import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Migrazione 0065 (puntata 70) su PostgreSQL reale: l'ora della presa in carico del registro delle azioni
// (`external_action_ledger.claimed_at`) si scrive solo nell'istruzione del reclamo (ingresso in EXECUTING), mai di nuovo
// nulla, mai all'indietro, mai nel futuro, mai prima della prenotazione; e i tre indici per i volumi alti esistono e le
// letture chiave li usano (piano con le statistiche aggiornate). Le transizioni del registro non cambiano.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
let org: string;
let other: string;
let agent: string;
let otherAgent: string;

const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const lid = (prefix: string) => `${prefix}:${randomBytes(6).toString('hex')}`;
const PAST = new Date('2026-11-20T08:00:00.000Z');
const later = (minutes: number) => new Date(PAST.getTime() + minutes * 60_000);

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  const a = await seedOwner(db, { organizationName: 'Presa A', email: 'presa-a@example.test', fullName: 'A' });
  const b = await seedOwner(db, { organizationName: 'Presa B', email: 'presa-b@example.test', fullName: 'B' });
  org = a.organizationId;
  other = b.organizationId;
  const [cfo] = await sql`select id from agents where organization_id = ${org} and key = 'cfo'`;
  const [cfoB] = await sql`select id from agents where organization_id = ${other} and key = 'cfo'`;
  agent = cfo?.id as string;
  otherAgent = cfoB?.id as string;
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const row = (organizationId: string, agentId: string, createdAt: Date = PAST, logicalActionId = lid('calendar:create')) => ({
  organization_id: organizationId,
  logical_action_id: logicalActionId,
  idempotency_key: hex(),
  operation_type: 'calendar.event.create',
  provider: 'google-calendar',
  agent_id: agentId,
  payload: sql.json({ calendarId: 'calendar:scadenze' }),
  payload_hash: hex(),
  risk_level: 'L1',
  policy_version: 1,
  created_at: createdAt,
});

async function reserve(fields: Record<string, unknown> = {}): Promise<string> {
  const [created] = await sql`insert into external_action_ledger ${sql({ ...row(org, agent), ...fields } as never)} returning id`;
  return created?.id as string;
}

const update = (id: string, fields: Record<string, unknown>) =>
  sql`update external_action_ledger set ${sql(fields as never)} where id = ${id}`;
const claimFields = { status: 'EXECUTING', lease_owner: 'w1', lease_expires_at: later(60), attempt_count: 1 };
const claimedAt = async (id: string) => {
  const [found] = await sql`select claimed_at from external_action_ledger where id = ${id}`;
  return (found?.claimed_at as Date | null) ?? null;
};

describe('ora della presa in carico (claimed_at)', () => {
  it('una prenotazione nasce senza; il reclamo la scrive nella stessa istruzione, con l’orologio del database', async () => {
    await expect(reserve({ claimed_at: later(1) })).rejects.toThrow(/nasce senza ora di presa in carico/);
    const id = await reserve();
    expect(await claimedAt(id)).toBeNull();
    // come il reclamo del Tool Gateway: `clock_timestamp()` nella stessa istruzione che porta la riga in EXECUTING
    const [before] = await sql`select clock_timestamp() as at`;
    await sql`update external_action_ledger
      set status = 'EXECUTING', lease_owner = 'w1', lease_expires_at = now() + interval '1 minute',
          attempt_count = attempt_count + 1, claimed_at = clock_timestamp()
      where id = ${id}`;
    const [after] = await sql`select clock_timestamp() as at`;
    const at = await claimedAt(id);
    expect(at).not.toBeNull();
    expect((at as Date).getTime()).toBeGreaterThanOrEqual((before?.at as Date).getTime());
    expect((at as Date).getTime()).toBeLessThanOrEqual((after?.at as Date).getTime());
    // l'esito non la tocca: resta quella del reclamo
    await update(id, { status: 'COMPLETED', result: sql.json({ ok: true }) });
    expect((await claimedAt(id))?.getTime()).toBe((at as Date).getTime());
  });

  it('nessun’altra strada la cambia: né senza reclamo, né all’uscita da EXECUTING, né di nuovo nulla', async () => {
    const id = await reserve();
    await update(id, { ...claimFields, claimed_at: later(5) });
    // ritocco senza cambio di stato (la riga resta EXECUTING)
    await expect(update(id, { claimed_at: later(10) })).rejects.toThrow(/si scrive solo al reclamo/);
    await expect(update(id, { lease_expires_at: later(90), claimed_at: later(6) })).rejects.toThrow(/si scrive solo al reclamo/);
    // all'uscita da EXECUTING, insieme all'esito
    await expect(update(id, { status: 'UNKNOWN', last_error: 'timeout', claimed_at: later(7) })).rejects.toThrow(/si scrive solo al reclamo/);
    await expect(update(id, { status: 'UNKNOWN', last_error: 'timeout', claimed_at: null })).rejects.toThrow(/si scrive solo al reclamo/);
    await update(id, { status: 'UNKNOWN', last_error: 'timeout' });
    // in riconciliazione e alla chiusura con la prova
    await expect(update(id, { status: 'RECONCILING', claimed_at: later(8) })).rejects.toThrow(/si scrive solo al reclamo/);
    await update(id, { status: 'RECONCILING' });
    await expect(
      update(id, { status: 'FAILED', last_error: 'verificata', reconciliation_evidence: sql.json({ verification: 'absent' }), claimed_at: later(9) }),
    ).rejects.toThrow(/si scrive solo al reclamo/);
    expect((await claimedAt(id))?.toISOString()).toBe(later(5).toISOString());
    // una prenotazione annullata non è mai presa in carico
    const cancelled = await reserve();
    await expect(update(cancelled, { status: 'CANCELLED', last_error: 'annullata', claimed_at: later(1) })).rejects.toThrow(/si scrive solo al reclamo/);
    await update(cancelled, { status: 'CANCELLED', last_error: 'annullata' });
    expect(await claimedAt(cancelled)).toBeNull();
  });

  it('al reclamo: mai nel futuro, mai prima della prenotazione, e un tentativo contato', async () => {
    const future = await reserve();
    await expect(update(future, { ...claimFields, claimed_at: new Date(Date.now() + 3_600_000) })).rejects.toThrow(/non è nel futuro/);
    const early = await reserve();
    await expect(update(early, { ...claimFields, claimed_at: later(-1) })).rejects.toThrow(/external_action_ledger_claimed_at_ck/);
    // la colonna nulla al reclamo resta ammessa (come le righe prese in carico prima della 0065): niente ora inventata
    const legacy = await reserve();
    await update(legacy, claimFields);
    expect(await claimedAt(legacy)).toBeNull();
    await expect(update(legacy, { claimed_at: later(3) })).rejects.toThrow(/si scrive solo al reclamo/);
  });

  it('mai all’indietro: la regola vale anche per una seconda presa in carico (oggi le transizioni non la ammettono)', async () => {
    // Le transizioni del registro (0005) non riportano mai una riga in EXECUTING: dal lease scaduto si va in UNKNOWN.
    // Per provare la regola del trigger da sola, in una transazione annullata si spegne il controllo delle transizioni.
    const id = await reserve();
    await update(id, { ...claimFields, claimed_at: later(30) });
    await expect(update(id, { status: 'UNKNOWN', last_error: 'lease scaduto' })).resolves.toBeDefined();
    await expect(update(id, { ...claimFields, attempt_count: 2, claimed_at: later(40) })).rejects.toThrow(/transizione UNKNOWN → EXECUTING non ammessa/);
    const rollback = new Error('annulla');
    const attempts: string[] = [];
    await expect(
      sql.begin(async (tx) => {
        await tx`alter table external_action_ledger disable trigger external_action_ledger_transition`;
        for (const [label, value] of [
          ['indietro', later(20)],
          ['nulla', null],
        ] as const) {
          await tx`savepoint prova`;
          try {
            await tx`update external_action_ledger set status = 'EXECUTING', claimed_at = ${value} where id = ${id}`;
            attempts.push(`${label}: ammessa`);
          } catch (error) {
            attempts.push(`${label}: ${(error as Error).message}`);
          }
          await tx`rollback to savepoint prova`;
        }
        await tx`update external_action_ledger set status = 'EXECUTING', claimed_at = ${later(45)} where id = ${id}`;
        const [moved] = await tx`select claimed_at from external_action_ledger where id = ${id}`;
        attempts.push(`avanti: ${(moved?.claimed_at as Date).toISOString()}`);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(attempts).toEqual([
      expect.stringMatching(/non va all'indietro/),
      expect.stringMatching(/non torna nulla/),
      `avanti: ${later(45).toISOString()}`,
    ]);
    expect((await claimedAt(id))?.toISOString()).toBe(later(30).toISOString());
  });
});

// ——— Indici ———

async function planOf(query: string, params: unknown[]): Promise<string> {
  // Volumi piccoli: con poche pagine il pianificatore può preferire la lettura sequenziale anche quando l'indice serve.
  // `enable_seqscan = off` la rende solo costosissima (resta possibile), così il piano dice se l'indice è USABILE dalla
  // lettura; che lo sia anche a volumi alti lo misura il resoconto della puntata 70, senza questa impostazione.
  return sql.begin(async (tx) => {
    await tx`set local enable_seqscan = off`;
    const rows = await tx.unsafe(`explain (format json) ${query}`, params as never[]);
    return JSON.stringify(rows);
  });
}

describe('indici della 0065', () => {
  it('esistono con le colonne attese', async () => {
    const rows = await sql`
      select indexname, indexdef from pg_indexes
      where indexname in ('audit_events_logical_action_idx', 'external_action_ledger_created_idx', 'agent_report_verdicts_version_uq')
      order by indexname`;
    const defs = Object.fromEntries(rows.map((item) => [item.indexname as string, item.indexdef as string]));
    expect(defs.audit_events_logical_action_idx).toMatch(/\(organization_id, logical_action_id, created_at\) WHERE \(logical_action_id IS NOT NULL\)/);
    expect(defs.external_action_ledger_created_idx).toMatch(/\(organization_id, created_at DESC, id\)/);
    // l'ultimo giudizio usa l'unicità della 0041: nessun indice nuovo
    expect(defs.agent_report_verdicts_version_uq).toMatch(/UNIQUE INDEX .*\(organization_id, report_id, version\)/);
  });

  it('con le statistiche aggiornate le letture chiave li usano', async () => {
    // volume piccolo su due aziende: 600 righe del registro e 1800 eventi d'audit con l'azione logica
    const ids: string[] = [];
    for (const [organizationId, agentId] of [
      [org, agent],
      [other, otherAgent],
    ] as const) {
      const rows = Array.from({ length: 300 }, (_, i) => row(organizationId, agentId, later(i)));
      const created = await sql`insert into external_action_ledger ${sql(rows as never)} returning logical_action_id`;
      ids.push(...created.map((item) => item.logical_action_id as string));
      const events = created.flatMap((item, i) =>
        [0, 1, 2].map((k) => ({
          organization_id: organizationId,
          kind: 'action_result',
          actor_kind: 'system',
          operation_type: 'calendar.event.create',
          risk_level: 'L1',
          logical_action_id: item.logical_action_id as string,
          reason: 'prova',
          details: sql.json({ status: 'COMPLETED' }),
          created_at: later(i + k),
        })),
      );
      await sql`insert into audit_events ${sql(events as never)}`;
    }
    await sql`analyze external_action_ledger`;
    await sql`analyze audit_events`;
    await sql`analyze agent_report_verdicts`;

    // storia di un'azione logica (scheda di Impostazioni · Azioni)
    const history = await planOf(
      'select * from audit_events where organization_id = $1 and logical_action_id = $2 order by created_at, id',
      [org, ids[10]],
    );
    expect(history).toContain('audit_events_logical_action_idx');
    // elenco del registro (GET /ledger): ordine per data, prima pagina
    const ledgerPage = await planOf(
      'select * from external_action_ledger where organization_id = $1 order by created_at desc, id limit 50',
      [org],
    );
    expect(ledgerPage).toContain('external_action_ledger_created_idx');
    // ultimo giudizio di ogni rapporto (costo degli agenti, gate G4) e di un rapporto (scheda)
    const latest = await planOf(
      'select distinct on (report_id) report_id, verdict from agent_report_verdicts where organization_id = $1 order by report_id, version desc',
      [org],
    );
    expect(latest).toContain('agent_report_verdicts_version_uq');
    const one = await planOf(
      'select * from agent_report_verdicts where organization_id = $1 and report_id = $2 order by version desc limit 1',
      [org, '00000000-0000-4000-8000-000000000000'],
    );
    expect(one).toContain('agent_report_verdicts_version_uq');
  });
});
