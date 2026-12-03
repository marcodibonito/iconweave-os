import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Migrazione 0066 (puntata 72) su PostgreSQL reale: l'indice `audit_events_kind_idx` su
// `audit_events (organization_id, kind, created_at)` esiste e, con le statistiche aggiornate, le letture per tipo di
// evento lo usano: le attivazioni dell'arresto di emergenza dei fatti dei gate (G1, G5) e i conteggi di attivazioni e
// rilasci.

let testDb: TestDatabase;
let sql: postgres.Sql;
let org: string;
let other: string;
let user: string;
let otherUser: string;

const PAST = new Date('2026-11-20T08:00:00.000Z');
const later = (minutes: number) => new Date(PAST.getTime() + minutes * 60_000);

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const { db, close } = createDatabase(testDb.url, { max: 1 });
  const a = await seedOwner(db, { organizationName: 'Tipo A', email: 'tipo-a@example.test', fullName: 'A' });
  const b = await seedOwner(db, { organizationName: 'Tipo B', email: 'tipo-b@example.test', fullName: 'B' });
  await close();
  org = a.organizationId;
  other = b.organizationId;
  user = a.userId;
  otherUser = b.userId;
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

async function planOf(query: string, params: unknown[]): Promise<string> {
  // Volume piccolo: con poche pagine il pianificatore può preferire la lettura sequenziale anche quando l'indice serve.
  // `enable_seqscan = off` la rende solo costosissima (resta possibile), così il piano dice se l'indice è USABILE dalla
  // lettura; a volumi alti lo misura il resoconto della puntata 72, senza questa impostazione.
  return sql.begin(async (tx) => {
    await tx`set local enable_seqscan = off`;
    const rows = await tx.unsafe(`explain (format json) ${query}`, params as never[]);
    return JSON.stringify(rows);
  });
}

describe('indice della 0066', () => {
  it('esiste con le colonne attese', async () => {
    const [found] = await sql`select indexdef from pg_indexes where indexname = 'audit_events_kind_idx'`;
    expect(found?.indexdef).toMatch(/ON public\.audit_events USING btree \(organization_id, kind, created_at\)$/);
  });

  it('con le statistiche aggiornate le letture dell\'arresto di emergenza lo usano', async () => {
    // volume piccolo su due aziende: 1500 eventi d'audit di tipi diversi e poche attivazioni e rilasci
    for (const [organizationId, userId] of [
      [org, user],
      [other, otherUser],
    ] as const) {
      const events = Array.from({ length: 750 }, (_, i) => ({
        organization_id: organizationId,
        kind: i % 2 === 0 ? 'action_result' : 'governor_decision',
        actor_kind: 'system',
        outcome: i % 2 === 0 ? null : 'ALLOW',
        rule_code: i % 2 === 0 ? null : 'ALLOWED',
        policy_version: i % 2 === 0 ? null : 1,
        agent_key: 'cfo',
        operation_type: 'calendar.event.create',
        risk_level: 'L1',
        logical_action_id: `calendar:create:${organizationId.slice(0, 8)}:${i}`,
        reason: 'prova',
        details: sql.json({ status: 'COMPLETED' }),
        created_at: later(i),
      }));
      await sql`insert into audit_events ${sql(events as never)}`;
      const stops = [100, 300, 500].flatMap((minute) => [
        { organization_id: organizationId, kind: 'emergency_stop_activated', actor_kind: 'owner', actor_user_id: userId, reason: 'prova', created_at: later(minute) },
        { organization_id: organizationId, kind: 'emergency_stop_released', actor_kind: 'owner', actor_user_id: userId, reason: 'fine', created_at: later(minute + 5) },
      ]);
      await sql`insert into audit_events ${sql(stops as never)}`;
    }
    await sql`analyze audit_events`;

    // attivazioni dell'arresto (evidenza G5 delle azioni in volo, gate-facts.ts)
    const activations = await planOf(
      "select created_at as at from audit_events where organization_id = $1 and kind = 'emergency_stop_activated'",
      [org],
    );
    expect(activations).toContain('audit_events_kind_idx');
    // conteggi di attivazioni e rilasci (evidenza G5 dell'arresto attivato e rilasciato)
    const counts = await planOf(
      `select count(*) filter (where kind = 'emergency_stop_activated')::int as activations,
              count(*) filter (where kind = 'emergency_stop_released')::int as releases
         from audit_events where organization_id = $1 and kind in ('emergency_stop_activated', 'emergency_stop_released')`,
      [org],
    );
    expect(counts).toContain('audit_events_kind_idx');
    // e i risultati sono quelli dell'azienda indicata
    const [row] = await sql`
      select count(*)::int as n from audit_events where organization_id = ${org} and kind = 'emergency_stop_activated'`;
    expect(row?.n).toBe(3);
  });
});
