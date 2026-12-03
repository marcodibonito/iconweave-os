import { createHash, randomBytes } from 'node:crypto';
import {
  briefingFactsSchema,
  eveningReportFactsSchema,
  systemReportFactsSchema,
  taskPlanningFactsSchema,
  taskPlanningFactsV1Schema,
  taskPlanningStoredFactsSchema,
} from '@iconweave/contracts';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  readApprovalQueueFacts,
  readBriefingFacts,
  readEveningReportFacts,
  readSystemReportFacts,
  readTaskPlanningFacts,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Consensi in coda nei dati dei rapporti (puntata 68), su PostgreSQL reale. Da dimostrare:
// 1. briefing, rapporto della sera e rapporto tecnico contano tra le «in attesa» solo le richieste presentate, e la più
//    vecchia solo tra loro; quelle in coda per il tetto giornaliero stanno a parte, con le ore della più vecchia e il
//    giorno previsto per l'ultima, calcolato con la regola di `/approvazioni`;
// 2. le richieste decise non contano né tra le presentate né tra quelle in coda;
// 3. il tetto cambiato nella policy cambia il giorno previsto;
// 4. i dati restano dell'azienda: un'altra azienda non li sposta;
// 5. i dati sono alla versione 2 e passano gli schemi chiusi;
// 6. dalla puntata 73 anche la pianificazione dei compiti del CEO riceve il blocco dei consensi del briefing v2, con gli
//    stessi numeri del briefing della stessa azienda e dello stesso istante; i suoi dati v1 si rileggono.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

type Org = { org: string; user: string; agent: string };
const A: Org = { org: '', user: '', agent: '' };
const B: Org = { org: '', user: '', agent: '' };
const EMPTY: Org = { org: '', user: '', agent: '' };

// 2/12/2026 alle 10:00 a Roma (09:00 UTC).
const NOW = new Date('2026-12-02T09:00:00.000Z');
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);
const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 2, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B'], [EMPTY, 'Vuota']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name.toLowerCase()}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const [agent] = await sql`select id from agents where organization_id = ${target.org} and key = 'cmo'`;
    target.agent = agent?.id as string;
  }

  // Azienda A: due presentate oggi entro il tetto, una presentata ieri fuori dal tetto e ancora da decidere (la più
  // vecchia tra le presentate, 50 ore), una presentata e approvata, quattro in coda (la più vecchia di 30 ore).
  await insert(A, { requested_at: at(-5), presented_at: at(-2), presentation: 'cap' });
  await insert(A, { requested_at: at(-3), presented_at: at(-2), presentation: 'cap' });
  await insert(A, { requested_at: at(-50), presented_at: at(-49), presentation: 'urgent' });
  const decided = await insert(A, { requested_at: at(-60), presented_at: at(-59), presentation: 'urgent' });
  await sql`update approvals set ${sql({
    status: 'APPROVED',
    version: (decided.version as number) + 1,
    decided_by: A.user,
    decided_at: at(-58),
    expires_at: at(-10),
  })} where id = ${decided.id}`;
  for (const hours of [-30, -20, -10, -1]) await insert(A, { requested_at: at(hours) });

  // Azienda B: una sola in coda, molto più vecchia; non deve spostare nulla di A.
  await insert(B, { requested_at: at(-200) });
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

async function insert(org: Org, fields: Record<string, unknown>) {
  const [created] = await sql`insert into approvals ${sql({
    organization_id: org.org,
    logical_action_id: `mail:send:${randomBytes(6).toString('hex')}`,
    idempotency_key: hex(),
    operation_type: 'mail.message.send',
    provider: 'gmail',
    agent_id: org.agent,
    payload: sql.json({ mailbox: 'mail:casella-configurata', to: ['cliente@example.test'], subject: 'Offerta', body: 'Testo' }),
    payload_hash: hex(),
    risk_level: 'L2',
    policy_version: 1,
    max_cost_cents: 0,
    ...fields,
  })} returning id, version`;
  return created as postgres.Row & { id: string; version: number };
}

async function setCap(org: Org, cap: number) {
  const [last] = await sql`select coalesce(max(version), 0)::int as v from policy_versions where organization_id = ${org.org}`;
  await sql`insert into policy_versions ${sql({
    organization_id: org.org,
    version: (last?.v as number) + 1,
    document: sql.json({ capabilities: [], limits: { dailyDecisionCap: cap } } as never),
    change_kind: 'restriction',
    actor_kind: 'owner',
    actor_user_id: org.user,
    reason: 'Prova del tetto per la coda',
  })}`;
}

const read = async (org: Org) => ({
  briefing: await readBriefingFacts(db, { organizationId: org.org, now: NOW }),
  evening: await readEveningReportFacts(db, { organizationId: org.org, now: NOW }),
  system: await readSystemReportFacts(db, { organizationId: org.org, now: NOW }),
  planning: await readTaskPlanningFacts(db, { organizationId: org.org, now: NOW }),
});

describe('consensi in coda nei dati dei rapporti', () => {
  it('con il tetto proposto (5): da decidere solo le presentate, in coda a parte con il giorno previsto', async () => {
    // Due presentate oggi entro il tetto ⇒ tre posti liberi; l'ultima delle quattro in coda va a domani.
    expect(await readApprovalQueueFacts(db, A.org, NOW)).toEqual({
      pending: 3,
      oldestPendingRequestedAt: at(-50).toISOString(),
      oldestPendingHours: 50,
      queued: 4,
      oldestQueuedRequestedAt: at(-30).toISOString(),
      oldestQueuedHours: 30,
      lastQueuedExpectedDay: '2026-12-03',
    });

    const { briefing, evening, system, planning } = await read(A);
    expect(briefing.schemaVersion).toBe(2);
    expect(planning.schemaVersion).toBe(2);
    expect(taskPlanningFactsSchema.safeParse(planning).success).toBe(true);
    // Pianificazione dei compiti: lo stesso blocco del briefing, campo per campo (una regola, un numero).
    expect(planning.company.approvals).toEqual(briefing.approvals);
    expect(planning.company.approvals).toEqual({
      pending: 3,
      oldestPendingHours: 50,
      queued: 4,
      oldestQueuedHours: 30,
      lastQueuedExpectedDay: '2026-12-03',
      approvedExpiringWithin24h: 0,
    });
    expect(evening.schemaVersion).toBe(2);
    expect(system.schemaVersion).toBe(2);
    expect(briefingFactsSchema.safeParse(briefing).success).toBe(true);
    expect(eveningReportFactsSchema.safeParse(evening).success).toBe(true);
    expect(systemReportFactsSchema.safeParse(system).success).toBe(true);

    expect(briefing.approvals).toMatchObject({ pending: 3, oldestPendingHours: 50, queued: 4, oldestQueuedHours: 30, lastQueuedExpectedDay: '2026-12-03' });
    expect(evening.approvals).toMatchObject({ pending: 3, queued: 4, oldestQueuedHours: 30, lastQueuedExpectedDay: '2026-12-03' });
    expect(system.approvals).toMatchObject({
      pending: 3,
      oldestPendingSince: at(-50).toISOString(),
      queued: 4,
      oldestQueuedHours: 30,
      lastQueuedExpectedDay: '2026-12-03',
    });
  });

  it('i conteggi «di oggi» del rapporto della sera non cambiano: le richieste in coda nate oggi restano chieste oggi', async () => {
    const { evening } = await read(A);
    // Chieste oggi (giorno di Roma del 2/12, dalle 23:00 UTC del 1/12, compresa): le due presentate entro il tetto e le
    // due in coda chieste 10 ore e 1 ora prima, presentate o no.
    expect(evening.approvals.requestedToday).toBe(4);
  });

  it('il tetto cambiato nella policy cambia il giorno previsto', async () => {
    await setCap(A, 2);
    // Tetto 2 già pieno oggi ⇒ due al giorno da domani: l'ultima delle quattro va al 4/12.
    const { briefing, evening, system, planning } = await read(A);
    for (const approvals of [briefing.approvals, evening.approvals, system.approvals, planning.company.approvals]) {
      expect(approvals).toMatchObject({ queued: 4, lastQueuedExpectedDay: '2026-12-04' });
    }
    await setCap(A, 10);
    // Tetto 10 con due presentate ⇒ otto posti liberi oggi: anche l'ultima è prevista per oggi.
    const after = await read(A);
    expect(after.system.approvals.lastQueuedExpectedDay).toBe('2026-12-02');
    expect(after.planning.company.approvals.lastQueuedExpectedDay).toBe('2026-12-02');
    expect(after.planning.company.approvals).toEqual(after.briefing.approvals);
  });

  it('un’altra azienda non sposta i numeri; senza richieste i campi della coda sono vuoti', async () => {
    const b = await readApprovalQueueFacts(db, B.org, NOW);
    expect(b).toMatchObject({ pending: 0, oldestPendingHours: null, queued: 1, oldestQueuedHours: 200, lastQueuedExpectedDay: '2026-12-02' });

    const { briefing, evening, system, planning } = await read(EMPTY);
    expect(planning.company.approvals).toEqual({
      pending: 0,
      oldestPendingHours: null,
      queued: 0,
      oldestQueuedHours: null,
      lastQueuedExpectedDay: null,
      approvedExpiringWithin24h: 0,
    });
    // B ha la sua sola richiesta in coda: la pianificazione di B conta quella, mai quelle di A.
    const planningB = await readTaskPlanningFacts(db, { organizationId: B.org, now: NOW });
    expect(planningB.company.approvals).toMatchObject({ pending: 0, queued: 1, oldestQueuedHours: 200, lastQueuedExpectedDay: '2026-12-02' });
    expect(briefing.approvals).toMatchObject({ pending: 0, oldestPendingHours: null, queued: 0, oldestQueuedHours: null, lastQueuedExpectedDay: null });
    expect(evening.approvals).toMatchObject({ pending: 0, queued: 0, oldestQueuedHours: null, lastQueuedExpectedDay: null });
    expect(system.approvals).toMatchObject({ pending: 0, oldestPendingSince: null, queued: 0, oldestQueuedHours: null, lastQueuedExpectedDay: null });
  });

  it('la pianificazione dei compiti del CEO: dati alla versione 2 nella stessa lettura del briefing; la versione 1 si rilegge', async () => {
    const facts = await readTaskPlanningFacts(db, { organizationId: A.org, now: NOW });
    expect(taskPlanningFactsSchema.safeParse(facts).success).toBe(true);
    expect(facts.company.approvals).toMatchObject({ pending: 3, oldestPendingHours: 50, queued: 4, oldestQueuedHours: 30 });
    // Un rapporto salvato prima della puntata 73 (tre campi) si rilegge solo con lo schema salvato.
    const v1 = {
      ...facts,
      schemaVersion: 1,
      company: { ...facts.company, approvals: { pending: 3, oldestPendingHours: 50, approvedExpiringWithin24h: 0 } },
    };
    expect(taskPlanningFactsSchema.safeParse(v1).success).toBe(false);
    expect(taskPlanningFactsV1Schema.safeParse(v1).success).toBe(true);
    expect(taskPlanningStoredFactsSchema.parse(v1)).toEqual(v1);
    expect(taskPlanningStoredFactsSchema.parse(facts)).toEqual(facts);
  });
});
