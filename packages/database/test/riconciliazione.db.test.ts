import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Vincoli della riconciliazione del proprietario (migrazione 0014), su PostgreSQL reale: la chiusura a mano passa
// dalle transizioni della 0005 (UNKNOWN → RECONCILING → COMPLETED | FAILED), solo dopo una verifica non conclusa o
// non possibile, con la prova completa per l'esito dichiarato e un utente dell'azienda; l'audit distingue il
// proprietario (richiesta di verifica, chiusura a mano) dal sistema (verifica).

let testDb: TestDatabase;
let sql: postgres.Sql;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agent: '' };
const B = { org: '', user: '', agent: '' };

const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 1 });
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(connection.db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const [agent] = await sql`select id from agents where organization_id = ${target.org} and key = 'cfo'`;
    target.agent = agent?.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const executing = { status: 'EXECUTING', lease_owner: 'w1', lease_expires_at: new Date(), attempt_count: 1 };

const setRow = (id: string, fields: Record<string, unknown>) => sql`update external_action_ledger set ${sql(fields)} where id = ${id}`;

/** Riga UNKNOWN; con `verification` anche una verifica già registrata (UNKNOWN → RECONCILING → UNKNOWN). */
async function uncertain(verification: 'inconclusive' | 'unsupported' | null = 'inconclusive', owner = A): Promise<string> {
  const [row] = await sql`insert into external_action_ledger ${sql({
    organization_id: owner.org,
    logical_action_id: `azione-${randomBytes(4).toString('hex')}`,
    idempotency_key: hex(),
    operation_type: 'calendar.event.create',
    provider: 'google-calendar',
    agent_id: owner.agent,
    payload: sql.json({ calendarId: 'c' }),
    payload_hash: hex(),
    risk_level: 'L1',
    policy_version: 1,
  })} returning id`;
  const id = row?.id as string;
  await setRow(id, executing);
  await setRow(id, { status: 'UNKNOWN', last_error: 'timeout' });
  if (verification) {
    await setRow(id, { status: 'RECONCILING' });
    await setRow(id, { status: 'UNKNOWN', reconciliation_evidence: sql.json({ verification, manual: false }) });
  }
  return id;
}

const manualEvidence = (owner: { user: string }, fields: Record<string, unknown> = {}) => ({
  manual: true,
  outcome: 'occurred',
  checked: 'Calendario dedicato, evento cercato per identificativo',
  remoteReference: 'evento-123',
  duplicatePrevention: null,
  decidedBy: owner.user,
  decidedAt: new Date().toISOString(),
  ...fields,
});

/** Chiusura a mano come la fa il Gateway: entra in RECONCILING ed esce con la prova del proprietario. */
async function closeAs(id: string, status: 'COMPLETED' | 'FAILED', evidence: Record<string, unknown>, fields: Record<string, unknown> = {}) {
  await setRow(id, { status: 'RECONCILING' });
  await setRow(id, {
    status,
    reconciliation_evidence: sql.json(evidence as postgres.JSONValue),
    reconciled_by: evidence.decidedBy as string,
    ...(status === 'COMPLETED' ? { remote_operation_id: evidence.remoteReference as string } : { last_error: 'MANUAL_RECONCILIATION: non avvenuto' }),
    ...fields,
  });
}

describe('chiusura a mano nel ledger', () => {
  it('«avvenuto»: COMPLETED senza risultato del fornitore, con riferimento remoto e prova del proprietario', async () => {
    const id = await uncertain('inconclusive');
    await closeAs(id, 'COMPLETED', manualEvidence(A));
    const [row] = await sql`select status, result, remote_operation_id, reconciled_by from external_action_ledger where id = ${id}`;
    expect(row).toMatchObject({ status: 'COMPLETED', result: null, remote_operation_id: 'evento-123', reconciled_by: A.user });
  });

  it('«non avvenuto»: FAILED con la prevenzione del secondo effetto; anche dopo una verifica «non verificabile»', async () => {
    const id = await uncertain('unsupported');
    await closeAs(id, 'FAILED', manualEvidence(A, { outcome: 'not_occurred', remoteReference: null, duplicatePrevention: 'Identificativo deterministico' }));
    const [row] = await sql`select status, reconciled_by from external_action_ledger where id = ${id}`;
    expect(row).toMatchObject({ status: 'FAILED', reconciled_by: A.user });
  });

  it('senza una verifica non conclusa o non possibile la chiusura a mano è rifiutata', async () => {
    const never = await uncertain(null);
    await expect(closeAs(never, 'COMPLETED', manualEvidence(A))).rejects.toThrow(/verifica non conclusa o non possibile/);
  });

  it('solo uscendo da RECONCILING: non da EXECUTING, non da UNKNOWN, non alla prenotazione', async () => {
    const id = await uncertain('inconclusive');
    // UNKNOWN → COMPLETED non è ammesso dalla 0005, con o senza chiusura a mano
    await expect(
      setRow(id, { status: 'COMPLETED', reconciled_by: A.user, remote_operation_id: 'x', reconciliation_evidence: sql.json(manualEvidence(A)) }),
    ).rejects.toThrow(/non ammessa|manual_guard/);
    await setRow(id, { status: 'RECONCILING' });
    // la chiusura sulla riga in RECONCILING (senza cambiare stato) non si registra
    await expect(setRow(id, { reconciled_by: A.user, reconciliation_evidence: sql.json(manualEvidence(A)) })).rejects.toThrow(
      /manual_guard|manual_evidence_ck/,
    );
    await expect(
      sql`insert into external_action_ledger ${sql({
        organization_id: A.org,
        logical_action_id: `azione-${randomBytes(4).toString('hex')}`,
        idempotency_key: hex(),
        operation_type: 'calendar.event.create',
        provider: 'google-calendar',
        agent_id: A.agent,
        payload: sql.json({}),
        payload_hash: hex(),
        risk_level: 'L1',
        policy_version: 1,
        reconciled_by: A.user,
      })}`,
    ).rejects.toThrow(/manual_guard|manual_ck/);
  });

  it('la prova è completa per l\'esito dichiarato', async () => {
    const cases: Array<[string, 'COMPLETED' | 'FAILED', Record<string, unknown>, Record<string, unknown>]> = [
      ['senza descrizione', 'COMPLETED', { checked: '  ' }, {}],
      ['«avvenuto» senza riferimento', 'COMPLETED', { remoteReference: '' }, {}],
      ['«avvenuto» senza riferimento remoto nella riga', 'COMPLETED', {}, { remote_operation_id: null }],
      ['«non avvenuto» senza prevenzione del doppio effetto', 'FAILED', { outcome: 'not_occurred', duplicatePrevention: ' ' }, {}],
      ['esito incoerente con lo stato', 'FAILED', { outcome: 'occurred' }, {}],
      ['autore diverso da chi chiude', 'COMPLETED', { decidedBy: crypto.randomUUID() }, { reconciled_by: A.user }],
      ['senza data', 'COMPLETED', { decidedAt: null }, {}],
    ];
    for (const [label, status, evidence, fields] of cases) {
      const id = await uncertain('inconclusive');
      await expect(closeAs(id, status, manualEvidence(A, evidence), fields), label).rejects.toThrow(/manual_evidence_ck/);
    }
  });

  it('prova manuale ⇔ chiusura del proprietario: una verifica automatica non può fingersi manuale e viceversa', async () => {
    const id = await uncertain('inconclusive');
    await setRow(id, { status: 'RECONCILING' });
    await expect(
      setRow(id, { status: 'COMPLETED', result: sql.json({}), reconciliation_evidence: sql.json(manualEvidence(A)) }),
    ).rejects.toThrow(/manual_ck/);
    await expect(
      setRow(id, { status: 'COMPLETED', remote_operation_id: 'x', reconciled_by: A.user, reconciliation_evidence: sql.json({ verification: 'found' }) }),
    ).rejects.toThrow(/manual_ck/);
    // una riga COMPLETED senza risultato resta rifiutata se non è una chiusura a mano
    await expect(setRow(id, { status: 'COMPLETED', reconciliation_evidence: sql.json({ verification: 'found' }) })).rejects.toThrow(
      /completed_ck/,
    );
  });

  it("chiude solo un utente dell'azienda; dopo la chiusura nulla cambia", async () => {
    const id = await uncertain('inconclusive');
    await expect(closeAs(id, 'COMPLETED', manualEvidence(B))).rejects.toMatchObject({
      code: '23503',
      constraint_name: 'external_action_ledger_reconciled_by_fkey',
    });
    const done = await uncertain('inconclusive');
    await closeAs(done, 'COMPLETED', manualEvidence(A));
    await expect(setRow(done, { status: 'FAILED', last_error: 'x' })).rejects.toThrow(/non ammessa/);
    await expect(setRow(done, { reconciled_by: null })).rejects.toThrow(/manual_guard|manual_ck/);
  });
});

describe('audit della riconciliazione', () => {
  const event = (fields: Record<string, unknown>) => ({ organization_id: A.org, actor_kind: 'owner', actor_user_id: A.user, reason: 'Prova', ...fields });

  it('richiesta di verifica e chiusura a mano: del proprietario, su una riga, la chiusura con motivo', async () => {
    const id = await uncertain('inconclusive');
    await sql`insert into audit_events ${sql(event({ kind: 'reconciliation_requested', ledger_id: id }))}`;
    await sql`insert into audit_events ${sql(event({ kind: 'reconciliation_manual', ledger_id: id }))}`;
    for (const kind of ['reconciliation_requested', 'reconciliation_manual']) {
      await expect(sql`insert into audit_events ${sql(event({ kind }))}`, kind).rejects.toThrow(/audit_events_reconciliation_ledger_ck/);
      await expect(
        sql`insert into audit_events ${sql(event({ kind, ledger_id: id, actor_kind: 'system', actor_user_id: null }))}`,
      ).rejects.toThrow(/audit_events_reconciliation_owner_ck/);
    }
    await expect(sql`insert into audit_events ${sql(event({ kind: 'reconciliation_manual', ledger_id: id, reason: ' ' }))}`).rejects.toThrow(
      /audit_events_reconciliation_manual_ck/,
    );
  });

  it('la verifica è del sistema, su una riga', async () => {
    const id = await uncertain('inconclusive');
    await sql`insert into audit_events ${sql(event({ kind: 'reconciliation', ledger_id: id, actor_kind: 'system', actor_user_id: null }))}`;
    await expect(sql`insert into audit_events ${sql(event({ kind: 'reconciliation', ledger_id: id }))}`).rejects.toThrow(
      /audit_events_reconciliation_system_ck/,
    );
    await expect(
      sql`insert into audit_events ${sql(event({ kind: 'reconciliation', actor_kind: 'system', actor_user_id: null }))}`,
    ).rejects.toThrow(/audit_events_reconciliation_ledger_ck/);
  });

  it('tipi di evento sconosciuti restano rifiutati', async () => {
    await expect(sql`insert into audit_events ${sql(event({ kind: 'reconciliation_forced' }))}`).rejects.toThrow(/audit_events_kind_ck/);
  });
});
