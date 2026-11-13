import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Posta in sola lettura nel database (migrazione 0010), su PostgreSQL reale: registro delle letture della casella,
// candidati lead dalla posta, bozze di F24 senza importo o scadenza.

let testDb: TestDatabase;
let sql: postgres.Sql;
let org: string;
let otherOrg: string;
let user: string;
let otherUser: string;
let lead: string;
let otherLead: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  [{ id: org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
  [{ id: otherOrg }] = await sql`insert into organizations (name) values ('Altra') returning id`;
  [{ id: user }] = await sql`
    insert into users (organization_id, email, full_name) values (${org}, 'p@example.test', 'P') returning id`;
  [{ id: otherUser }] = await sql`
    insert into users (organization_id, email, full_name) values (${otherOrg}, 'q@example.test', 'Q') returning id`;
  [{ id: lead }] = await sql`
    insert into leads (organization_id, source, received_at, legal_basis) values (${org}, 'manual', now(), 'prova') returning id`;
  [{ id: otherLead }] = await sql`
    insert into leads (organization_id, source, received_at, legal_basis) values (${otherOrg}, 'manual', now(), 'prova')
    returning id`;
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

const run = (fields: Record<string, unknown> = {}) => sql`
  insert into mail_runs ${sql({ organization_id: org, purpose: 'leads', trigger: 'manual', requested_by: user, ...fields })}
  returning *`;

const start = (id: string) => sql`
  update mail_runs set status = 'running', started_at = now(), heartbeat_at = now(),
    window_from = '2026-11-01T00:00:00Z', window_to = '2026-11-13T08:00:00Z', scan_before = '2026-11-13T08:00:00Z',
    executor = 'worker-1'
  where id = ${id} returning *`;

const finish = (id: string) => sql`update mail_runs set status = 'completed', finished_at = now() where id = ${id}`;

let counter = 0;
const candidate = async (fields: Record<string, unknown> = {}) => {
  const [r] = await run();
  counter++;
  return sql`
    insert into mail_lead_candidates ${sql({
      organization_id: org,
      run_id: r?.id,
      message_id: `18c${counter}abc`,
      thread_id: `18c${counter}abc`,
      sender_name: 'Mario Rossi',
      sender_address: 'mario@cliente.example',
      subject: 'Richiesta di preventivo',
      received_at: '2026-11-12T10:00:00Z',
      excerpt: 'Buongiorno, vorrei un preventivo',
      ...fields,
    })} returning *`;
};

describe('registro delle letture della posta', () => {
  it('nasce in coda, con contatori a zero; scopo e origine della richiesta controllati', async () => {
    const [row] = await run();
    expect(row).toMatchObject({ status: 'queued', messages_read: 0, candidates_created: 0, warnings: [] });
    await expect(run({ status: 'running' })).rejects.toThrow(/mail_runs_insert_guard/);
    await expect(run({ purpose: 'tutto' })).rejects.toMatchObject({ constraint_name: 'mail_runs_purpose_ck' });
    await expect(run({ requested_by: null })).rejects.toMatchObject({ constraint_name: 'mail_runs_requested_by_ck' });
    await expect(run({ trigger: 'schedule', requested_by: null })).resolves.toHaveLength(1);
    await expect(run({ requested_by: otherUser })).rejects.toMatchObject({ constraint_name: 'mail_runs_requested_by_fkey' });
  });

  it('una sola lettura in corso per azienda e scopo; scopi diversi in parallelo', async () => {
    const [first] = await run();
    const [second] = await run();
    const [f24] = await run({ purpose: 'f24' });
    await start(first.id);
    await expect(start(second.id)).rejects.toMatchObject({ code: '23505', constraint_name: 'mail_runs_one_running_uq' });
    await expect(start(f24.id)).resolves.toHaveLength(1);
    await finish(first.id);
    await finish(f24.id);
    await expect(start(second.id)).resolves.toHaveLength(1);
    await finish(second.id);
  });

  it('transizioni ammesse; una riga conclusa non cambia, nessuna si cancella, l\'identità resta', async () => {
    const [row] = await run();
    await expect(finish(row.id)).rejects.toThrow(/mail_runs_transition/);
    await expect(sql`update mail_runs set purpose = 'f24' where id = ${row.id}`).rejects.toThrow(/mail_runs_transition/);
    await start(row.id);
    await sql`update mail_runs set messages_read = 3, heartbeat_at = now() where id = ${row.id}`;
    await finish(row.id);
    await expect(sql`update mail_runs set messages_read = 4 where id = ${row.id}`).rejects.toThrow(/mail_runs_transition/);
    await expect(sql`delete from mail_runs where id = ${row.id}`).rejects.toThrow(/mail_runs_append_only/);
  });

  it('in corso o completata ha inizio e finestra; non completata ha esito e messaggio', async () => {
    const [row] = await run();
    await expect(
      sql`update mail_runs set status = 'running', started_at = now(), window_from = now() where id = ${row.id}`,
    ).rejects.toMatchObject({ constraint_name: 'mail_runs_started_ck' });
    await expect(sql`update mail_runs set status = 'failed', finished_at = now() where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'mail_runs_outcome_ck',
    });
    await expect(
      sql`update mail_runs set status = 'failed', finished_at = now(), outcome_code = 'INVENTATO', message = 'x' where id = ${row.id}`,
    ).rejects.toMatchObject({ constraint_name: 'mail_runs_outcome_code_ck' });
    await sql`update mail_runs set status = 'failed', finished_at = now(), outcome_code = 'MAILBOX_MISMATCH',
      message = 'Casella diversa' where id = ${row.id}`;
  });

  it('finestra coerente: limite e cursore dentro la finestra; contatori non negativi; avvisi come lista', async () => {
    const [row] = await run();
    await start(row.id);
    await expect(sql`update mail_runs set scan_before = '2026-12-01T00:00:00Z' where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'mail_runs_window_ck',
    });
    await expect(sql`update mail_runs set cursor_before = '2026-10-01T00:00:00Z' where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'mail_runs_window_ck',
    });
    await sql`update mail_runs set cursor_before = '2026-11-05T00:00:00Z' where id = ${row.id}`;
    await expect(sql`update mail_runs set drafts_created = -1 where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'mail_runs_counts_ck',
    });
    await expect(sql`update mail_runs set warnings = '{}'::jsonb where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'mail_runs_warnings_ck',
    });
    await finish(row.id);
  });
});

describe('candidati lead dalla posta', () => {
  it('nasce in attesa; un messaggio è un solo candidato per azienda', async () => {
    const [row] = await candidate({ message_id: 'unico1', thread_id: 't1' });
    expect(row).toMatchObject({ status: 'pending', lead_id: null });
    await expect(candidate({ message_id: 'unico1', thread_id: 't1' })).rejects.toMatchObject({
      code: '23505',
      constraint_name: 'mail_lead_candidates_message_uq',
    });
    await expect(candidate({ status: 'accepted' })).rejects.toThrow(/mail_lead_candidates_insert_guard/);
  });

  it('testi brevi, senza caratteri di controllo; identificativi con il formato di Gmail', async () => {
    await expect(candidate({ excerpt: 'x'.repeat(201) })).rejects.toMatchObject({ constraint_name: 'mail_lead_candidates_text_ck' });
    await expect(candidate({ subject: 'riga\nnuova' })).rejects.toMatchObject({ constraint_name: 'mail_lead_candidates_text_ck' });
    await expect(candidate({ sender_name: 'a\u0007b' })).rejects.toMatchObject({ constraint_name: 'mail_lead_candidates_text_ck' });
    await expect(candidate({ sender_address: 'a b@x.it' })).rejects.toMatchObject({ constraint_name: 'mail_lead_candidates_text_ck' });
    await expect(candidate({ message_id: '../altro' })).rejects.toMatchObject({ constraint_name: 'mail_lead_candidates_ids_ck' });
    await expect(candidate({ excerpt: 'x'.repeat(200) })).resolves.toHaveLength(1);
  });

  it('esecuzione, lead e chi decide della stessa azienda', async () => {
    const [other] = await sql`insert into mail_runs (organization_id, purpose, trigger) values (${otherOrg}, 'leads', 'schedule') returning id`;
    await expect(candidate({ run_id: other?.id })).rejects.toMatchObject({ constraint_name: 'mail_lead_candidates_run_id_fkey' });
    const [row] = await candidate();
    await expect(
      sql`update mail_lead_candidates set status = 'accepted', lead_id = ${otherLead}, decided_by = ${user}, decided_at = now()
        where id = ${row.id}`,
    ).rejects.toMatchObject({ constraint_name: 'mail_lead_candidates_lead_id_fkey' });
    await expect(
      sql`update mail_lead_candidates set status = 'discarded', decided_by = ${otherUser}, decided_at = now() where id = ${row.id}`,
    ).rejects.toMatchObject({ constraint_name: 'mail_lead_candidates_decided_by_fkey' });
  });

  it('decisione: accettato con lead e decisione; scartato senza lead; poi non cambia più e non si cancella', async () => {
    const [row] = await candidate();
    await expect(sql`update mail_lead_candidates set status = 'accepted' where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'mail_lead_candidates_decision_ck',
    });
    await sql`update mail_lead_candidates set status = 'accepted', lead_id = ${lead}, decided_by = ${user}, decided_at = now()
      where id = ${row.id}`;
    await expect(sql`update mail_lead_candidates set status = 'discarded', lead_id = null where id = ${row.id}`).rejects.toThrow(
      /mail_lead_candidates_transition/,
    );
    await expect(sql`delete from mail_lead_candidates where id = ${row.id}`).rejects.toThrow(/mail_lead_candidates_append_only/);
    // lo stesso lead non nasce da due candidati
    const [second] = await candidate();
    await expect(
      sql`update mail_lead_candidates set status = 'accepted', lead_id = ${lead}, decided_by = ${user}, decided_at = now()
        where id = ${second.id}`,
    ).rejects.toMatchObject({ constraint_name: 'mail_lead_candidates_lead_uq' });
    await expect(
      sql`update mail_lead_candidates set status = 'discarded', lead_id = ${lead}, decided_by = ${user}, decided_at = now()
        where id = ${second.id}`,
    ).rejects.toMatchObject({ constraint_name: 'mail_lead_candidates_decision_ck' });
    await sql`update mail_lead_candidates set status = 'discarded', discarded_reason = 'pubblicità', decided_by = ${user},
      decided_at = now() where id = ${second.id}`;
  });

  it('i dati del messaggio non cambiano', async () => {
    const [row] = await candidate();
    await expect(sql`update mail_lead_candidates set excerpt = 'altro' where id = ${row.id}`).rejects.toThrow(
      /mail_lead_candidates_transition/,
    );
  });
});

describe('F24 in bozza dalla posta', () => {
  const taxPayment = (fields: Record<string, unknown>) => sql`
    insert into tax_payments ${sql({
      organization_id: org,
      title: 'F24 ricevuto per email',
      reference_year: 2026,
      source: 'email',
      source_ref: 'msg1',
      ...fields,
    })} returning *`;

  it('una bozza può non avere importo né scadenza; fuori dalla bozza servono entrambi', async () => {
    const [draft] = await taxPayment({ document_ref: 'F24.pdf', document_checksum: 'a'.repeat(64) });
    expect(draft).toMatchObject({ status: 'draft', amount: null, due_on: null });
    await expect(sql`update tax_payments set status = 'to_pay' where id = ${draft.id}`).rejects.toMatchObject({
      constraint_name: 'tax_payments_complete_ck',
    });
    await expect(sql`update tax_payments set status = 'to_pay', amount = '10' where id = ${draft.id}`).rejects.toMatchObject({
      constraint_name: 'tax_payments_complete_ck',
    });
    await sql`update tax_payments set status = 'to_pay', amount = '10', due_on = '2026-12-16' where id = ${draft.id}`;
    await expect(sql`update tax_payments set amount = null where id = ${draft.id}`).rejects.toMatchObject({
      constraint_name: 'tax_payments_complete_ck',
    });
    await expect(
      taxPayment({ status: 'to_pay', source: 'manual', source_ref: null, amount: '5' }),
    ).rejects.toMatchObject({ constraint_name: 'tax_payments_complete_ck' });
  });

  it('stesso messaggio e stesso allegato: una sola bozza (con impronta o, senza, per nome del file)', async () => {
    await taxPayment({ source_ref: 'msg2', document_ref: 'F24.pdf', document_checksum: 'b'.repeat(64) });
    await expect(
      taxPayment({ source_ref: 'msg2', document_ref: 'altro.pdf', document_checksum: 'b'.repeat(64) }),
    ).rejects.toMatchObject({ code: '23505', constraint_name: 'tax_payments_source_uq' });
    await taxPayment({ source_ref: 'msg3', document_ref: 'F24-grande.pdf', document_checksum: null });
    await expect(
      taxPayment({ source_ref: 'msg3', document_ref: 'F24-grande.pdf', document_checksum: null }),
    ).rejects.toMatchObject({ code: '23505', constraint_name: 'tax_payments_email_document_uq' });
    // stesso nome nello stesso messaggio ma con impronte diverse: due allegati distinti
    await taxPayment({ source_ref: 'msg3', document_ref: 'F24-grande.pdf', document_checksum: 'c'.repeat(64) });
  });
});
