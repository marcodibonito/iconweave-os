import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Vincoli del motore delle approvazioni (migrazione 0012), su PostgreSQL reale: contenuto immutabile, transizioni
// ammesse, nessuna cancellazione, solo L2, campi coerenti con lo stato, un consenso ⇒ al più una riga di ledger,
// coerenza tra ledger e consenso, eventi d'audit del consenso, isolamento tra aziende.

let testDb: TestDatabase;
let sql: postgres.Sql;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agent: '', cmo: '' };
const B = { org: '', user: '', agent: '', cmo: '' };

const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const T0 = new Date('2026-11-13T08:00:00.000Z');
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 1 });
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(connection.db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const rows = await sql`select id, key from agents where organization_id = ${target.org}`;
    target.agent = rows.find((r) => r.key === 'cfo')?.id as string;
    target.cmo = rows.find((r) => r.key === 'cmo')?.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const request = (fields: Record<string, unknown> = {}) => ({
  organization_id: A.org,
  logical_action_id: `email-${randomBytes(4).toString('hex')}`,
  idempotency_key: hex(),
  operation_type: 'mail.message.send',
  provider: 'gmail',
  agent_id: A.agent,
  payload: sql.json({ mailbox: 'info@example.test', to: ['cliente@example.test'], subject: 'Offerta', body: 'Testo' }),
  payload_hash: hex(),
  risk_level: 'L2',
  policy_version: 1,
  max_cost_cents: 0,
  requested_at: T0,
  // presentata alla nascita, fuori dal tetto: il tetto del giorno ha le sue prove (tetto-decisioni.db.test.ts)
  presented_at: T0,
  presentation: 'urgent',
  ...fields,
});

async function requestApproval(fields: Record<string, unknown> = {}) {
  const row = request(fields);
  const [created] = await sql`insert into approvals ${sql(row)} returning *`;
  return created as postgres.Row & { id: string; version: number; logical_action_id: string };
}

const approveFields = (version: number, user = A.user) => ({
  status: 'APPROVED',
  version: version + 1,
  decided_by: user,
  decided_at: at(1),
  expires_at: at(49),
});

const update = (id: string, fields: Record<string, unknown>) => sql`update approvals set ${sql(fields)} where id = ${id}`;

async function approved(fields: Record<string, unknown> = {}) {
  const row = await requestApproval(fields);
  await update(row.id, approveFields(1, fields.organization_id === B.org ? B.user : A.user));
  return row;
}

/**
 * Esegue `fn` con il controllo di corrispondenza tra ledger e consenso spento, per provare i vincoli che reggono anche
 * da soli. La connessione è una sola: il trigger si riaccende subito dopo, qualunque sia l'esito.
 */
async function withoutGuard<T>(fn: () => Promise<T>): Promise<T> {
  await sql`alter table external_action_ledger disable trigger external_action_ledger_approval_guard`;
  try {
    return await fn();
  } finally {
    await sql`alter table external_action_ledger enable trigger external_action_ledger_approval_guard`;
  }
}

/** Riga di ledger corrispondente al consenso (stessi campi della richiesta). */
async function reserveFor(approvalId: string, overrides: Record<string, unknown> = {}) {
  const [a] = await sql`select * from approvals where id = ${approvalId}`;
  if (!a) throw new Error('consenso non trovato');
  const row = {
    organization_id: a.organization_id,
    logical_action_id: a.logical_action_id,
    idempotency_key: a.idempotency_key,
    operation_type: a.operation_type,
    provider: a.provider,
    agent_id: a.agent_id,
    task_id: a.task_id,
    payload: sql.json(a.payload),
    payload_hash: a.payload_hash,
    risk_level: a.risk_level,
    policy_version: a.policy_version,
    approval_id: approvalId,
    ...overrides,
  };
  const [created] = await sql`insert into external_action_ledger ${sql(row)} returning id`;
  return created?.id as string;
}

describe('richiesta di consenso', () => {
  it('nasce PENDING alla versione 1, solo L2', async () => {
    const row = await requestApproval();
    expect(row).toMatchObject({ status: 'PENDING', version: 1 });
    await expect(requestApproval({ status: 'APPROVED' })).rejects.toThrow(/approvals_insert_guard/);
    await expect(requestApproval({ version: 2 })).rejects.toThrow(/approvals_insert_guard/);
    for (const level of ['L0', 'L1', 'L3']) {
      await expect(requestApproval({ risk_level: level })).rejects.toThrow(/approvals_level_ck/);
    }
  });

  it('formati: azione logica, chiave, hash, payload oggetto, costo, versione della policy', async () => {
    await expect(requestApproval({ logical_action_id: 'con|barra' })).rejects.toThrow(/approvals_logical_action_id_ck/);
    await expect(requestApproval({ idempotency_key: 'x' })).rejects.toThrow(/approvals_idempotency_key_ck/);
    await expect(requestApproval({ payload_hash: 'x' })).rejects.toThrow(/approvals_payload_hash_ck/);
    await expect(requestApproval({ payload: sql.json([1]) })).rejects.toThrow(/approvals_payload_ck/);
    await expect(requestApproval({ max_cost_cents: -1 })).rejects.toThrow(/approvals_cost_ck/);
    await expect(requestApproval({ policy_version: 0 })).rejects.toThrow(/approvals_policy_version_ck/);
    await expect(requestApproval({ recipients: sql.json({}) })).rejects.toThrow(/approvals_recipients_ck/);
  });

  it('T07: una sola richiesta per azione logica e per chiave di idempotenza', async () => {
    const row = await requestApproval();
    await expect(requestApproval({ logical_action_id: row.logical_action_id })).rejects.toThrow(/approvals_logical_action_uq/);
    const [full] = await sql`select idempotency_key from approvals where id = ${row.id}`;
    await expect(requestApproval({ idempotency_key: full?.idempotency_key })).rejects.toThrow(/approvals_idempotency_key_uq/);
    // la stessa azione logica in un'altra azienda è un'altra azione
    await requestApproval({ organization_id: B.org, agent_id: B.agent, logical_action_id: row.logical_action_id });
  });

  it('il contenuto non cambia mai, in nessuno stato', async () => {
    const row = await requestApproval();
    for (const fields of [
      { payload_hash: hex() },
      { payload: sql.json({ body: 'altro' }) },
      { operation_type: 'calendar.event.create' },
      { agent_id: A.cmo },
      { max_cost_cents: 5 },
      { policy_version: 2 },
      { recipients: sql.json(['altro@example.test']) },
      { logical_action_id: 'altra' },
    ]) {
      await expect(update(row.id, { ...approveFields(1), ...fields })).rejects.toThrow(/contenuto della richiesta/);
    }
    // nemmeno senza cambiare stato
    await expect(update(row.id, { payload_hash: hex(), version: 2 })).rejects.toThrow(/contenuto della richiesta/);
  });

  it('nessuna cancellazione', async () => {
    const row = await requestApproval();
    await expect(sql`delete from approvals where id = ${row.id}`).rejects.toThrow(/approvals_no_delete/);
  });

  it("agente e autore della decisione appartengono all'azienda", async () => {
    await expect(requestApproval({ agent_id: B.agent })).rejects.toMatchObject({
      code: '23503',
      constraint_name: 'approvals_agent_id_fkey',
    });
    const row = await requestApproval();
    await expect(update(row.id, approveFields(1, B.user))).rejects.toMatchObject({
      code: '23503',
      constraint_name: 'approvals_decided_by_fkey',
    });
  });
});

describe('transizioni del consenso', () => {
  it('PENDING → APPROVED → REVOKED (con motivo); poi finale', async () => {
    const row = await approved();
    await expect(update(row.id, { status: 'REVOKED', version: 3, revoked_by: A.user, revoked_at: at(2) })).rejects.toThrow(
      /approvals_revoked_ck/,
    );
    await update(row.id, { status: 'REVOKED', version: 3, revoked_by: A.user, revoked_at: at(2), revocation_reason: 'Cambiato idea' });
    for (const status of ['APPROVED', 'CONSUMED', 'EXPIRED', 'PENDING']) {
      await expect(update(row.id, { status, version: 4 })).rejects.toThrow(/non ammessa/);
    }
  });

  it('PENDING → REJECTED solo con motivo; poi finale', async () => {
    const row = await requestApproval();
    await expect(update(row.id, { status: 'REJECTED', version: 2, decided_by: A.user, decided_at: at(1) })).rejects.toThrow(
      /approvals_rejected_ck/,
    );
    await update(row.id, { status: 'REJECTED', version: 2, decided_by: A.user, decided_at: at(1), decision_reason: 'No' });
    await expect(update(row.id, approveFields(2))).rejects.toThrow(/REJECTED → APPROVED non ammessa/);
  });

  it('PENDING non scade, non si consuma e non si revoca', async () => {
    const row = await requestApproval();
    await expect(update(row.id, { status: 'EXPIRED', version: 2, expired_at: at(100) })).rejects.toThrow(/PENDING → EXPIRED/);
    await expect(update(row.id, { status: 'CONSUMED', version: 2, consumed_at: at(1) })).rejects.toThrow(/PENDING → CONSUMED/);
    await expect(update(row.id, { status: 'REVOKED', version: 2 })).rejects.toThrow(/PENDING → REVOKED/);
  });

  it('ogni modifica è una transizione e alza la versione di uno (compare-and-set)', async () => {
    const row = await requestApproval();
    await expect(update(row.id, { ...approveFields(1), version: 1 })).rejects.toThrow(/versione di uno/);
    await expect(update(row.id, { ...approveFields(1), version: 3 })).rejects.toThrow(/versione di uno/);
    await expect(update(row.id, { version: 2 })).rejects.toThrow(/PENDING → PENDING non ammessa/);
  });

  it('il consenso dato scade al più 48 ore dopo la decisione; la decisione non cambia', async () => {
    const row = await requestApproval();
    await expect(update(row.id, { ...approveFields(1), expires_at: at(49.01) })).rejects.toThrow(/approvals_approved_ck/);
    await expect(update(row.id, { ...approveFields(1), expires_at: at(1) })).rejects.toThrow(/approvals_approved_ck/);
    await expect(update(row.id, { ...approveFields(1), expires_at: null })).rejects.toThrow(/approvals_approved_ck/);
    await expect(update(row.id, { ...approveFields(1), decided_at: at(-1), expires_at: at(40) })).rejects.toThrow(
      /approvals_decided_after_request_ck/,
    );
    await update(row.id, approveFields(1));
    await expect(
      update(row.id, { status: 'EXPIRED', version: 3, expired_at: at(49), expires_at: at(40) }),
    ).rejects.toThrow(/la decisione del proprietario non cambia/);
  });

  it('APPROVED → EXPIRED solo dopo la scadenza', async () => {
    const row = await approved();
    await expect(update(row.id, { status: 'EXPIRED', version: 3, expired_at: at(48) })).rejects.toThrow(/approvals_expired_after_ck/);
    await update(row.id, { status: 'EXPIRED', version: 3, expired_at: at(49) });
  });

  it('una revoca dopo la scadenza non entra', async () => {
    const row = await approved();
    await expect(
      update(row.id, { status: 'REVOKED', version: 3, revoked_by: A.user, revoked_at: at(49), revocation_reason: 'Tardi' }),
    ).rejects.toThrow(/approvals_revoked_in_time_ck/);
  });
});

describe('consumo e ledger', () => {
  it('APPROVED → CONSUMED solo con la prenotazione nel ledger che porta il consenso', async () => {
    const row = await approved();
    await expect(update(row.id, { status: 'CONSUMED', version: 3, consumed_at: at(2) })).rejects.toThrow(
      /richiede la prenotazione nel ledger/,
    );
    await sql.begin(async (tx) => {
      const [a] = await tx`select * from approvals where id = ${row.id} for update`;
      await tx`insert into external_action_ledger ${tx({
        organization_id: a?.organization_id,
        logical_action_id: a?.logical_action_id,
        idempotency_key: a?.idempotency_key,
        operation_type: a?.operation_type,
        provider: a?.provider,
        agent_id: a?.agent_id,
        payload: tx.json(a?.payload),
        payload_hash: a?.payload_hash,
        risk_level: 'L2',
        policy_version: 1,
        approval_id: row.id,
      })}`;
      await tx`update approvals set status = 'CONSUMED', version = 3, consumed_at = ${at(2)} where id = ${row.id}`;
    });
    const [after] = await sql`select status from approvals where id = ${row.id}`;
    expect(after?.status).toBe('CONSUMED');
    await expect(update(row.id, { status: 'REVOKED', version: 4 })).rejects.toThrow(/CONSUMED → REVOKED/);
  });

  it('il consumo non avviene oltre la scadenza', async () => {
    const row = await approved();
    await reserveFor(row.id);
    await expect(update(row.id, { status: 'CONSUMED', version: 3, consumed_at: at(49) })).rejects.toThrow(
      /approvals_consumed_in_time_ck/,
    );
  });

  it('T04: un consenso ⇒ al più una riga di ledger', async () => {
    const row = await approved();
    await reserveFor(row.id);
    await expect(reserveFor(row.id)).rejects.toThrow(/external_action_ledger_logical_action_uq|external_action_ledger_idempotency_key_uq|external_action_ledger_approval_id_uq/);
    // anche senza il controllo di corrispondenza, l'unicità del collegamento regge da sola
    await expect(
      withoutGuard(() => reserveFor(row.id, { logical_action_id: 'altra-azione', idempotency_key: hex() })),
    ).rejects.toThrow(/external_action_ledger_approval_id_uq/);
    const [{ n } = { n: 0 }] = await sql`select count(*)::int as n from external_action_ledger where approval_id = ${row.id}`;
    expect(n).toBe(1);
  });

  it('la prenotazione con consenso richiede un consenso APPROVED', async () => {
    const pending = await requestApproval();
    await expect(reserveFor(pending.id)).rejects.toThrow(/il consenso è PENDING, non APPROVED/);
    const rejected = await requestApproval();
    await update(rejected.id, { status: 'REJECTED', version: 2, decided_by: A.user, decided_at: at(1), decision_reason: 'No' });
    await expect(reserveFor(rejected.id)).rejects.toThrow(/REJECTED, non APPROVED/);
    const revoked = await approved();
    await update(revoked.id, { status: 'REVOKED', version: 3, revoked_by: A.user, revoked_at: at(2), revocation_reason: 'No' });
    await expect(reserveFor(revoked.id)).rejects.toThrow(/REVOKED, non APPROVED/);
  });

  it('T02/T07: la prenotazione deve corrispondere al consenso (hash, payload, chiave, azione logica, agente)', async () => {
    const row = await approved();
    for (const overrides of [
      { payload_hash: hex() },
      { payload: sql.json({ body: 'cambiato' }) },
      { idempotency_key: hex() },
      { logical_action_id: 'diversa' },
      { agent_id: A.cmo },
      { operation_type: 'calendar.event.create', provider: 'google-calendar' },
      { task_id: 'altro-task' },
    ]) {
      await expect(reserveFor(row.id, overrides)).rejects.toThrow(/non corrisponde al consenso/);
    }
    await reserveFor(row.id);
  });

  it('un consenso solo su una riga L2; una riga L2 solo con un consenso', async () => {
    const row = await approved();
    await expect(reserveFor(row.id, { risk_level: 'L1' })).rejects.toThrow(/non corrisponde al consenso/);
    await expect(withoutGuard(() => reserveFor(row.id, { risk_level: 'L1' }))).rejects.toThrow(
      /external_action_ledger_approval_level_ck/,
    );
    await expect(reserveFor(row.id, { approval_id: null })).rejects.toThrow(/external_action_ledger_l2_approval_ck/);
  });

  it('isolamento: il consenso di un\'altra azienda non si collega', async () => {
    const foreign = await approved({ organization_id: B.org, agent_id: B.agent });
    await expect(
      reserveFor(foreign.id, { organization_id: A.org, agent_id: A.agent }),
    ).rejects.toThrow(/consenso inesistente in questa azienda/);
  });

  it('le righe del ledger senza consenso restano ammesse (L0 e L1)', async () => {
    await sql`insert into external_action_ledger ${sql({
      organization_id: A.org,
      logical_action_id: `evento-${randomBytes(4).toString('hex')}`,
      idempotency_key: hex(),
      operation_type: 'calendar.event.create',
      provider: 'google-calendar',
      agent_id: A.agent,
      payload: sql.json({ calendarId: 'c' }),
      payload_hash: hex(),
      risk_level: 'L1',
      policy_version: 1,
    })}`;
  });
});

describe('audit del consenso', () => {
  const event = (fields: Record<string, unknown>) => ({ organization_id: A.org, actor_kind: 'system', ...fields });

  it('i nuovi tipi richiedono il consenso collegato', async () => {
    for (const kind of [
      'approval_requested',
      'approval_approved',
      'approval_rejected',
      'approval_revoked',
      'approval_consumed',
      'approval_expired',
      'approval_requeued',
    ]) {
      await expect(sql`insert into audit_events ${sql(event({ kind, reason: 'x' }))}`).rejects.toThrow(/audit_events_approval/);
    }
  });

  it('decisione e revoca del proprietario; rifiuto e revoca con motivo; consumo e scadenza del sistema', async () => {
    const row = await requestApproval();
    const owner = { actor_kind: 'owner', actor_user_id: A.user, approval_id: row.id };
    await expect(sql`insert into audit_events ${sql(event({ kind: 'approval_approved', approval_id: row.id }))}`).rejects.toThrow(
      /audit_events_approval_owner_ck/,
    );
    await sql`insert into audit_events ${sql(event({ kind: 'approval_approved', ...owner }))}`;
    await expect(sql`insert into audit_events ${sql(event({ kind: 'approval_rejected', ...owner }))}`).rejects.toThrow(
      /audit_events_approval_reason_ck/,
    );
    await sql`insert into audit_events ${sql(event({ kind: 'approval_revoked', ...owner, reason: 'Motivo' }))}`;
    await expect(sql`insert into audit_events ${sql(event({ kind: 'approval_consumed', ...owner }))}`).rejects.toThrow(
      /audit_events_approval_system_ck/,
    );
    await sql`insert into audit_events ${sql(event({ kind: 'approval_expired', approval_id: row.id }))}`;
    await expect(sql`insert into audit_events ${sql(event({ kind: 'approval_requested', approval_id: row.id }))}`).rejects.toThrow(
      /audit_events_approval_requested_ck/,
    );
    await sql`insert into audit_events ${sql(event({ kind: 'approval_requested', actor_kind: 'agent', agent_key: 'cfo', approval_id: row.id }))}`;
  });

  it("il rilancio dell'esecuzione (0013) è del proprietario, con il consenso collegato", async () => {
    const row = await requestApproval();
    for (const actor of [{ actor_kind: 'system' }, { actor_kind: 'agent', agent_key: 'cfo' }]) {
      await expect(sql`insert into audit_events ${sql(event({ kind: 'approval_requeued', ...actor, approval_id: row.id }))}`).rejects.toThrow(
        /audit_events_approval_owner_ck/,
      );
    }
    await expect(sql`insert into audit_events ${sql(event({ kind: 'approval_requeued', actor_kind: 'owner', actor_user_id: A.user }))}`).rejects.toThrow(
      /audit_events_approval_ck/,
    );
    await sql`insert into audit_events ${sql(event({ kind: 'approval_requeued', actor_kind: 'owner', actor_user_id: A.user, approval_id: row.id }))}`;
    // un tipo sconosciuto resta respinto
    await expect(sql`insert into audit_events ${sql(event({ kind: 'approval_retried', approval_id: row.id }))}`).rejects.toThrow(/audit_events_kind_ck/);
  });

  it("il consenso collegato all'audit appartiene all'azienda", async () => {
    const foreign = await requestApproval({ organization_id: B.org, agent_id: B.agent });
    await expect(
      sql`insert into audit_events ${sql(event({ kind: 'approval_expired', approval_id: foreign.id }))}`,
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'audit_events_approval_id_fkey' });
  });
});
