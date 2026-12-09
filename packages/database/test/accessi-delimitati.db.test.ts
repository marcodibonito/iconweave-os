import { createHash, randomBytes } from 'node:crypto';
import { evaluateGateEvidence, gateEvidenceSnapshot, gateSnapshotHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database, readAccessBoundaryIn, readGateFacts } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Accessi delimitati (puntata 78) su PostgreSQL reale: i fatti dei gate leggono la policy in vigore (ultima versione)
// nella loro transazione e contano i permessi attivi senza confini; «non usato» viene dalle decisioni del Governor che li
// ammettono negli ultimi 30 giorni. Solo conteggi; un'altra azienda non compare mai.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
}
const A = {} as Org;
const B = {} as Org;

const NOW = new Date('2026-12-09T10:00:00Z');
const DAY = 86_400_000;

const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');

async function seed(target: Org, name: string) {
  const seeded = await seedOwner(db, { organizationName: `Accessi ${name}`, email: `accessi-${name}@example.test`, fullName: name });
  target.org = seeded.organizationId;
  target.user = seeded.userId;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  await seed(A, 'A');
  await seed(B, 'B');
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const capability = (fields: Record<string, unknown>) => ({
  agentKey: 'cmo',
  operationType: 'mail.messages.list',
  maxLevel: 'L0',
  allowedResources: ['mail:casella-configurata'],
  allowedRecipients: null,
  maxCostCentsPerAction: 0,
  expiresAt: '2027-06-01T00:00:00.000Z',
  suspension: null,
  ...fields,
});

async function savePolicy(t: Org, capabilities: unknown[]) {
  const [last] = await sql`select coalesce(max(version), 0)::int as v from policy_versions where organization_id = ${t.org}`;
  await sql`insert into policy_versions ${sql({
    organization_id: t.org,
    version: (last?.v as number) + 1,
    document: sql.json({ capabilities } as never),
    change_kind: 'loosening',
    actor_kind: 'owner',
    actor_user_id: t.user,
    reason: 'Prova dei confini',
    evidence: 'Prova',
  } as never)}`;
}

async function decision(t: Org, agentKey: string, operationType: string, outcome: 'ALLOW' | 'REQUIRE_APPROVAL' | 'DENY', createdAt: Date) {
  await sql`insert into audit_events ${sql({
    organization_id: t.org,
    kind: 'governor_decision',
    actor_kind: 'agent',
    agent_key: agentKey,
    operation_type: operationType,
    risk_level: 'L0',
    outcome,
    rule_code: outcome === 'DENY' ? 'RESOURCE_NOT_ALLOWED' : 'ALLOWED',
    payload_hash: hex(),
    policy_version: 1,
    reason: 'Prova',
    created_at: createdAt,
  } as never)}`;
}

const facts = (t: Org) => readGateFacts(db, { organizationId: t.org, now: NOW });
const accessBounded = async (t: Org) => {
  const found = evaluateGateEvidence('G4', await facts(t)).find((item) => item.code === 'ACCESS_BOUNDED');
  if (!found) throw new Error('evidenza ACCESS_BOUNDED assente');
  return found;
};

describe('G4: accessi delimitati', () => {
  it('nessuna policy ⇒ nessun permesso attivo ⇒ non valutabile', async () => {
    expect(await facts(A)).toMatchObject({ accessActiveCapabilities: 0, accessUnboundedCapabilities: 0 });
    expect(await accessBounded(A)).toMatchObject({ outcome: 'not_assessable', reason: 'NO_DATA' });
  });

  it('solo i permessi attivi della versione in vigore; delimitati ⇒ soddisfatta, con gli informativi', async () => {
    // prima versione senza confini, superata dalla seconda: conta solo l'ultima
    await savePolicy(A, [capability({ allowedResources: null })]);
    await savePolicy(A, [
      capability({}),
      capability({ agentKey: 'cmo', operationType: 'mail.message.send', maxLevel: 'L2', allowedRecipients: [] }),
      capability({ agentKey: 'cfo', operationType: 'fic.issued_invoices.list', allowedResources: ['fic:azienda-configurata'], expiresAt: null }),
      // non attivi: sospeso, scaduto adesso, operazione tolta dal registro (tutti senza confini)
      capability({ agentKey: 'cfo', operationType: 'fic.received_invoices.list', allowedResources: null, suspension: { reason: 'Verifica', at: '2026-12-01T00:00:00.000Z' } }),
      capability({ agentKey: 'cfo', operationType: 'fic.document.get', allowedResources: null, expiresAt: NOW.toISOString() }),
      capability({ agentKey: 'cfo', operationType: 'fic.payments.list', allowedResources: null }),
    ]);
    // usato di recente: ammesso dal Governor 10 giorni fa; negato (non conta) e troppo vecchio (non conta)
    await decision(A, 'cmo', 'mail.messages.list', 'ALLOW', new Date(NOW.getTime() - 10 * DAY));
    await decision(A, 'cmo', 'mail.message.send', 'REQUIRE_APPROVAL', new Date(NOW.getTime() - 29 * DAY));
    await decision(A, 'cfo', 'fic.issued_invoices.list', 'DENY', new Date(NOW.getTime() - 1 * DAY));
    await decision(A, 'cfo', 'fic.issued_invoices.list', 'ALLOW', new Date(NOW.getTime() - 31 * DAY));
    // un'altra azienda: nessun effetto su A
    await savePolicy(B, [capability({ allowedResources: null, allowedRecipients: null })]);
    await decision(B, 'cfo', 'fic.issued_invoices.list', 'ALLOW', new Date(NOW.getTime() - DAY));

    expect(await facts(A)).toMatchObject({
      accessActiveCapabilities: 3,
      accessUnboundedResource: 0,
      accessUnboundedRecipients: 0,
      accessUnboundedCapabilities: 0,
      accessNoExpiry: 1,
      accessUnusedRecently: 1,
    });
    expect(await accessBounded(A)).toMatchObject({
      outcome: 'met',
      reason: null,
      counts: { activeCapabilities: 3, unboundedResource: 0, unboundedRecipients: 0, unboundedCapabilities: 0, noExpiry: 1, unusedDays: 30, unusedRecently: 1 },
    });
    // la stessa lettura della pagina dei permessi: i casi informativi per agente e operazione
    const report = await db.transaction((tx) => readAccessBoundaryIn(tx, { organizationId: A.org, now: NOW }));
    expect(report.informative).toEqual([
      { agentKey: 'cfo', operationType: 'fic.issued_invoices.list', maxLevel: 'L0', reason: 'NO_EXPIRY' },
      { agentKey: 'cfo', operationType: 'fic.issued_invoices.list', maxLevel: 'L0', reason: 'UNUSED_RECENTLY' },
    ]);
  });

  it('destinatari senza confini ⇒ UNBOUNDED_RECIPIENTS; anche la risorsa ⇒ UNBOUNDED_RESOURCE, con i due conteggi', async () => {
    await savePolicy(A, [capability({}), capability({ operationType: 'mail.message.send', maxLevel: 'L2', allowedRecipients: null })]);
    expect(await accessBounded(A)).toMatchObject({
      outcome: 'not_met',
      reason: 'UNBOUNDED_RECIPIENTS',
      counts: { activeCapabilities: 2, unboundedResource: 0, unboundedRecipients: 1, unboundedCapabilities: 1 },
    });
    await savePolicy(A, [
      capability({ allowedResources: null }),
      capability({ operationType: 'calendar.event.create', maxLevel: 'L1', allowedResources: null, allowedRecipients: null }),
    ]);
    expect(await accessBounded(A)).toMatchObject({
      outcome: 'not_met',
      reason: 'UNBOUNDED_RESOURCE',
      counts: { activeCapabilities: 2, unboundedResource: 2, unboundedRecipients: 1, unboundedCapabilities: 2 },
    });
    // l'azienda B ha i suoi numeri
    expect(await accessBounded(B)).toMatchObject({ outcome: 'not_met', reason: 'UNBOUNDED_RESOURCE', counts: { activeCapabilities: 1, unboundedCapabilities: 1 } });
  });

  it('fotografia di un verbale nuovo: fatti ed evidenza nuovi, impronta coerente', async () => {
    const snapshot = gateEvidenceSnapshot('G4', await facts(A), NOW);
    expect(snapshot.facts).toMatchObject({ accessActiveCapabilities: 2, accessUnboundedResource: 2 });
    expect(snapshot.evidence.map((item) => item.code)).toContain('ACCESS_BOUNDED');
    expect(gateSnapshotHash(JSON.parse(JSON.stringify(snapshot)))).toBe(gateSnapshotHash(snapshot));
  });
});
