import { DOMAIN_EVENT_TOPICS, DOMAIN_EVENTS_CHANNEL } from '@iconweave/contracts';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  listenDomainEvents,
  readDomainEventById,
  readDomainEventsAfter,
  readLastDomainEventId,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Eventi di dominio (migrazione 0061) su PostgreSQL reale: l'evento nasce nella stessa transazione del cambiamento,
// un rollback non lascia né l'evento né la notifica, la notifica arriva solo al commit, una modifica che lascia la riga
// identica non produce eventi, il registro è in sola aggiunta e gli argomenti sono un insieme chiuso.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '' };
const B = { org: '', user: '' };

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 4, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  const a = await seedOwner(db, { organizationName: 'Azienda A', email: 'a@example.test', fullName: 'A' });
  const b = await seedOwner(db, { organizationName: 'Azienda B', email: 'b@example.test', fullName: 'B' });
  A.org = a.organizationId;
  A.user = a.userId;
  B.org = b.organizationId;
  B.user = b.userId;
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

async function setStop(tx: postgres.Sql | postgres.TransactionSql, org: { org: string; user: string }, active: boolean) {
  await tx`
    insert into organization_controls (organization_id, emergency_stop_active, last_change_reason, changed_by)
    values (${org.org}, ${active}, 'prova', ${org.user})
    on conflict (organization_id) do update
      set emergency_stop_active = excluded.emergency_stop_active, changed_at = now()`;
}

const lastId = async () => readLastDomainEventId(db);

const waitFor = async (check: () => boolean, ms = 3000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('attesa scaduta');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe('schema', () => {
  it('tabella, indice e argomenti del CHECK', async () => {
    const [table] = await sql`select count(*)::int as n from information_schema.tables
      where table_schema = 'public' and table_name = 'domain_events'`;
    expect(table?.n).toBe(1);
    const [index] = await sql`select indexdef from pg_indexes where indexname = 'domain_events_organization_idx'`;
    expect(index?.indexdef).toContain('(organization_id, id)');
    for (const topic of DOMAIN_EVENT_TOPICS) {
      await expect(sql`insert into domain_events (organization_id, topic, entity_type) values (${A.org}, ${topic}, 'prova')`)
        .resolves.toBeDefined();
    }
  });

  it('argomento fuori dall\'insieme o tipo dell\'entità malformato ⇒ rifiutato', async () => {
    await expect(sql`insert into domain_events (organization_id, topic, entity_type) values (${A.org}, 'invoices', 'x')`)
      .rejects.toThrow(/domain_events_topic_ck/);
    await expect(sql`insert into domain_events (organization_id, topic, entity_type) values (${A.org}, 'approvals', 'Approval')`)
      .rejects.toThrow(/domain_events_entity_type_ck/);
    await expect(sql`insert into domain_events (organization_id, topic, entity_type) values (${A.org}, 'approvals', '')`)
      .rejects.toThrow(/domain_events_entity_type_ck/);
  });

  it('sola aggiunta: modifica, cancellazione e svuotamento rifiutati', async () => {
    const [row] = await sql`insert into domain_events (organization_id, topic, entity_type) values (${A.org}, 'company', 'prova')
      returning id`;
    await expect(sql`update domain_events set topic = 'tasks' where id = ${row?.id}`).rejects.toThrow(/sola aggiunta/);
    await expect(sql`delete from domain_events where id = ${row?.id}`).rejects.toThrow(/sola aggiunta/);
    await expect(sql`truncate domain_events`).rejects.toThrow(/sola aggiunta/);
  });

  it('l\'identificativo non si sceglie (generated always)', async () => {
    await expect(sql`insert into domain_events (id, organization_id, topic, entity_type) values (999999, ${A.org}, 'company', 'x')`)
      .rejects.toThrow(/generated always|cannot insert/i);
  });
});

describe('trigger', () => {
  it('l\'evento nasce nella stessa transazione del cambiamento', async () => {
    const before = await lastId();
    await sql.begin(async (tx) => {
      await setStop(tx, A, true);
      const inside = await tx`select topic, entity_type, entity_id, organization_id from domain_events where id > ${before}`;
      expect(inside.map((r) => [r.topic, r.entity_type, r.entity_id, r.organization_id])).toEqual([
        ['company', 'emergency_stop', null, A.org],
      ]);
    });
    const events = await readDomainEventsAfter(db, { afterId: before, limit: 10 });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ topic: 'company', entityType: 'emergency_stop', entityId: null, organizationId: A.org });
  });

  it('dopo un rollback nessun evento', async () => {
    const before = await lastId();
    await expect(
      sql.begin(async (tx) => {
        await setStop(tx, A, false);
        throw new Error('annullo');
      }),
    ).rejects.toThrow('annullo');
    expect(await readDomainEventsAfter(db, { afterId: before, limit: 10 })).toEqual([]);
  });

  it('una modifica che lascia la riga identica non produce eventi', async () => {
    await setStop(sql, A, false);
    const before = await lastId();
    await sql`update organization_controls set emergency_stop_active = emergency_stop_active where organization_id = ${A.org}`;
    expect(await readDomainEventsAfter(db, { afterId: before, limit: 10 })).toEqual([]);
    await sql`update organization_controls set emergency_stop_active = true where organization_id = ${A.org}`;
    expect(await readDomainEventsAfter(db, { afterId: before, limit: 10 })).toHaveLength(1);
  });

  it('una riga con identificativo porta l\'entità', async () => {
    const before = await lastId();
    const [run] = await sql`insert into import_runs (organization_id, source, trigger, requested_by)
      values (${A.org}, 'fatture_in_cloud', 'manual', ${A.user}) returning id`;
    await sql`update import_runs set status = 'running', started_at = now(), heartbeat_at = now(), window_from = '2026-01-01' where id = ${run?.id}`;
    const events = await readDomainEventsAfter(db, { afterId: before, limit: 10, organizationId: A.org });
    expect(events.map((e) => [e.topic, e.entityType, e.entityId])).toEqual([
      ['imports', 'import_run', run?.id],
      ['imports', 'import_run', run?.id],
    ]);
  });

  it('i trigger stanno sulle tabelle previste, non su quelle a volume alto', async () => {
    const rows = await sql`select c.relname as tbl from pg_trigger t join pg_class c on c.oid = t.tgrelid
      join pg_proc p on p.oid = t.tgfoid where p.proname = 'domain_event_emit' and not t.tgisinternal order by c.relname`;
    const tables = rows.map((r) => r.tbl as string);
    expect(tables).toEqual([
      'agent_reports',
      'agent_task_action_proposals',
      'agent_task_note_answers',
      'agent_task_notes',
      'agent_task_proposals',
      'agent_task_takeovers',
      'agent_tasks',
      'approvals',
      'backup_runs',
      'backup_settings_versions',
      'backup_status',
      'calendar_sync_runs',
      'commercial_chain_events',
      'commercial_chains',
      'delegation_uses',
      'external_action_ledger',
      'gate_decisions',
      'import_runs',
      'initiative_journal_entries',
      'initiatives',
      'invoice_payment_updates',
      'mail_lead_candidates',
      'mail_runs',
      'model_comparison_items',
      'model_comparisons',
      'notifications',
      'organization_controls',
      'outbound_emails',
      'policy_versions',
      'retention_runs',
      'retention_settings_versions',
    ]);
    for (const heavy of ['bank_transactions', 'invoices', 'invoice_payments', 'deadlines', 'commissions', 'domain_events', 'worker_instances']) {
      expect(tables).not.toContain(heavy);
    }
  });
});

describe('letture', () => {
  it('per azienda, per identificativo e ultimo identificativo', async () => {
    const before = await lastId();
    await setStop(sql, B, true);
    await setStop(sql, A, false);
    const onlyB = await readDomainEventsAfter(db, { afterId: before, limit: 10, organizationId: B.org });
    expect(onlyB.map((e) => e.organizationId)).toEqual([B.org]);
    const all = await readDomainEventsAfter(db, { afterId: before, limit: 10 });
    expect(all.map((e) => e.organizationId)).toEqual([B.org, A.org]);
    expect(all[0]!.id).toBeLessThan(all[1]!.id);
    expect(await readLastDomainEventId(db, B.org)).toBe(onlyB[0]!.id);
    expect(await readLastDomainEventId(db)).toBe(all[1]!.id);
    const one = await readDomainEventById(db, all[0]!.id);
    expect(one).toEqual(all[0]);
    expect(await readDomainEventById(db, 99_999_999)).toBeNull();
    expect(Number.isNaN(Date.parse(one!.occurredAt))).toBe(false);
  });

  it('limite rispettato', async () => {
    const before = await lastId();
    for (let i = 0; i < 3; i++) await setStop(sql, A, i % 2 === 0);
    expect(await readDomainEventsAfter(db, { afterId: before, limit: 2 })).toHaveLength(2);
  });
});

describe('notifica', () => {
  it('arriva solo dopo il commit, col solo identificativo; nulla dopo un rollback', async () => {
    const received: number[] = [];
    let listening = 0;
    const listener = await listenDomainEvents(testDb.url, {
      onEventId: (id) => received.push(id),
      onListen: () => {
        listening++;
      },
    });
    try {
      expect(listening).toBe(1);
      // rollback: nessuna notifica
      await expect(
        sql.begin(async (tx) => {
          await setStop(tx, A, true);
          throw new Error('annullo');
        }),
      ).rejects.toThrow('annullo');

      let insideId = 0;
      await sql.begin(async (tx) => {
        await setStop(tx, A, true);
        const [row] = await tx`select max(id)::int as id from domain_events`;
        insideId = row?.id as number;
        // dentro la transazione non è ancora arrivato nulla
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(received).toEqual([]);
      });
      await waitFor(() => received.length === 1);
      expect(received).toEqual([insideId]);
    } finally {
      await listener.close();
    }
  });

  it('canale e messaggio: il solo identificativo come testo', async () => {
    const payloads: string[] = [];
    const listen = postgres(testDb.url, { max: 1, onnotice: () => undefined });
    try {
      await listen.listen(DOMAIN_EVENTS_CHANNEL, (payload) => payloads.push(payload));
      await setStop(sql, B, false);
      await waitFor(() => payloads.length === 1);
      expect(payloads[0]).toMatch(/^\d+$/);
    } finally {
      await listen.end({ timeout: 0 });
    }
  });

  it('ascolto non raggiungibile ⇒ la promessa rifiuta', async () => {
    await expect(
      listenDomainEvents('postgres://iconweave:iconweave@127.0.0.1:1/nessuno', {
        onEventId: () => undefined,
        onListen: () => undefined,
        connectTimeoutSeconds: 1,
      }),
    ).rejects.toBeDefined();
  });
});
