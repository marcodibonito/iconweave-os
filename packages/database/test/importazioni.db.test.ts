import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Importazione da Fatture in Cloud nel database (migrazione 0006), su PostgreSQL reale: registro delle esecuzioni,
// identificativi remoti per verso, nessuna cancellazione di fatture e rate.

let testDb: TestDatabase;
let sql: postgres.Sql;
let org: string;
let otherOrg: string;
let user: string;
let otherUser: string;
let client: string;
let supplier: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  [{ id: org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
  [{ id: otherOrg }] = await sql`insert into organizations (name) values ('Altra') returning id`;
  [{ id: user }] = await sql`
    insert into users (organization_id, email, full_name) values (${org}, 'p@example.test', 'P') returning id`;
  [{ id: otherUser }] = await sql`
    insert into users (organization_id, email, full_name) values (${otherOrg}, 'q@example.test', 'Q') returning id`;
  [{ id: client }] = await sql`
    insert into clients (organization_id, kind, name) values (${org}, 'company', 'Cliente') returning id`;
  [{ id: supplier }] = await sql`
    insert into suppliers (organization_id, kind, name) values (${org}, 'supplier', 'Fornitore') returning id`;
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

const run = (fields: Record<string, unknown> = {}) => sql`
  insert into import_runs ${sql({ organization_id: org, source: 'fatture_in_cloud', trigger: 'manual', requested_by: user, ...fields })}
  returning *`;

const start = (id: string) => sql`
  update import_runs set status = 'running', started_at = now(), heartbeat_at = now(), window_from = '2025-01-01',
    window_to = '2026-11-13', executor = 'worker-1'
  where id = ${id} returning *`;

const invoice = (fields: Record<string, unknown>) => sql`
  insert into invoices ${sql({
    organization_id: org,
    number: '1',
    issue_date: '2026-11-01',
    net_amount: '100',
    vat_amount: '22',
    total_amount: '122',
    source_hash: 'h',
    ...fields,
  })} returning id`;

describe('registro delle importazioni', () => {
  it('nasce in coda, con contatori a zero e avvisi vuoti', async () => {
    const [row] = await run();
    expect(row).toMatchObject({ status: 'queued', documents_read: 0, deadlines_created: 0, warnings: [] });
    await expect(run({ status: 'running' })).rejects.toThrow(/import_runs_insert_guard/);
  });

  it('una richiesta manuale ha chi la chiede, una pianificata no', async () => {
    await expect(run({ requested_by: null })).rejects.toMatchObject({ constraint_name: 'import_runs_requested_by_ck' });
    await expect(run({ trigger: 'schedule' })).rejects.toMatchObject({ constraint_name: 'import_runs_requested_by_ck' });
    await expect(run({ trigger: 'schedule', requested_by: null })).resolves.toHaveLength(1);
  });

  it("chi la chiede è un utente della stessa azienda", async () => {
    await expect(run({ requested_by: otherUser })).rejects.toMatchObject({
      constraint_name: 'import_runs_requested_by_fkey',
    });
  });

  it('una sola importazione in corso per azienda e origine', async () => {
    const [first] = await run();
    const [second] = await run();
    await start(first.id);
    await expect(start(second.id)).rejects.toMatchObject({ code: '23505', constraint_name: 'import_runs_one_running_uq' });
    await sql`update import_runs set status = 'completed', finished_at = now() where id = ${first.id}`;
    await expect(start(second.id)).resolves.toHaveLength(1);
    await sql`update import_runs set status = 'completed', finished_at = now() where id = ${second.id}`;
  });

  it('transizioni ammesse; una riga conclusa non cambia più e nessuna si cancella', async () => {
    const [row] = await run();
    await expect(sql`update import_runs set status = 'completed', finished_at = now() where id = ${row.id}`).rejects.toThrow(
      /import_runs_transition/,
    );
    await start(row.id);
    await sql`update import_runs set documents_read = 3, heartbeat_at = now() where id = ${row.id}`;
    await sql`update import_runs set status = 'completed', finished_at = now() where id = ${row.id}`;
    await expect(sql`update import_runs set documents_read = 4 where id = ${row.id}`).rejects.toThrow(/import_runs_transition/);
    await expect(sql`delete from import_runs where id = ${row.id}`).rejects.toThrow(/import_runs_append_only/);
  });

  it("l'identità dell'esecuzione non cambia", async () => {
    const [row] = await run();
    await expect(sql`update import_runs set trigger = 'schedule', requested_by = null where id = ${row.id}`).rejects.toThrow(
      /import_runs_transition/,
    );
    await sql`update import_runs set status = 'skipped', finished_at = now(), outcome_code = 'ALREADY_RUNNING',
      message = 'Già in corso' where id = ${row.id}`;
  });

  it('una non completata ha esito e messaggio; una completata non ha esito', async () => {
    const [row] = await run();
    await expect(sql`update import_runs set status = 'failed', finished_at = now() where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'import_runs_outcome_ck',
    });
    await expect(
      sql`update import_runs set status = 'failed', finished_at = now(), outcome_code = 'INVENTATO', message = 'x' where id = ${row.id}`,
    ).rejects.toMatchObject({ constraint_name: 'import_runs_outcome_code_ck' });
    await sql`update import_runs set status = 'failed', finished_at = now(), outcome_code = 'NOT_CONFIGURED',
      message = 'Collegamento non configurato' where id = ${row.id}`;
    const [other] = await run();
    await start(other.id);
    await expect(
      sql`update import_runs set status = 'completed', finished_at = now(), outcome_code = 'DENIED', message = 'x' where id = ${other.id}`,
    ).rejects.toMatchObject({ constraint_name: 'import_runs_outcome_ck' });
    await sql`update import_runs set status = 'failed', finished_at = now(), outcome_code = 'INTERNAL', message = 'x' where id = ${other.id}`;
  });

  it('contatori non negativi, avvisi come lista', async () => {
    const [row] = await run();
    await start(row.id);
    await expect(sql`update import_runs set documents_created = -1 where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'import_runs_counts_ck',
    });
    await expect(sql`update import_runs set warnings = '{}'::jsonb where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'import_runs_warnings_ck',
    });
    await sql`update import_runs set status = 'failed', finished_at = now(), outcome_code = 'INTERNAL', message = 'x' where id = ${row.id}`;
  });
});

describe('fatture importate', () => {
  it('lo stesso identificativo remoto può esistere tra le emesse e tra le ricevute', async () => {
    const ref = randomUUID();
    await invoice({ direction: 'issued', fic_document_id: ref, client_id: client });
    await expect(invoice({ direction: 'received', fic_document_id: ref, supplier_id: supplier })).resolves.toHaveLength(1);
    await expect(invoice({ direction: 'issued', fic_document_id: ref, client_id: client })).rejects.toMatchObject({
      code: '23505',
      constraint_name: 'invoices_organization_id_direction_fic_document_id_uq',
    });
  });

  it('una rata si riconosce dentro la sua fattura', async () => {
    const [{ id: a }] = await invoice({ direction: 'issued', fic_document_id: randomUUID(), client_id: client });
    const [{ id: b }] = await invoice({ direction: 'received', fic_document_id: randomUUID(), supplier_id: supplier });
    const payment = (invoiceId: string) => sql`
      insert into invoice_payments (organization_id, invoice_id, fic_payment_id, amount, status, source_hash)
      values (${org}, ${invoiceId}, '777', 10, 'not_paid', 'h')`;
    await payment(a);
    await expect(payment(b)).resolves.toBeDefined();
    await expect(payment(a)).rejects.toMatchObject({
      code: '23505',
      constraint_name: 'invoice_payments_invoice_id_fic_payment_id_uq',
    });
  });

  it('fatture e rate non si cancellano: una rata sparita riceve removed_at', async () => {
    const [{ id }] = await invoice({ direction: 'issued', fic_document_id: randomUUID(), client_id: client });
    await sql`insert into invoice_payments (organization_id, invoice_id, fic_payment_id, amount, status, source_hash)
      values (${org}, ${id}, 'p', 10, 'not_paid', 'h')`;
    await expect(sql`delete from invoice_payments where invoice_id = ${id}`).rejects.toThrow(/invoice_payments_no_delete/);
    await expect(sql`delete from invoices where id = ${id}`).rejects.toThrow(/invoices_no_delete/);
  });

  it('una fattura non più presente nel servizio si segna, non si cancella', async () => {
    const [{ id }] = await invoice({ direction: 'issued', fic_document_id: randomUUID(), client_id: client });
    const [row] = await sql`update invoices set missing_since = now() where id = ${id} returning missing_since`;
    expect(row.missing_since).toBeInstanceOf(Date);
  });
});

describe('anagrafiche create dall’importazione', () => {
  it("portano l'esecuzione che le ha create, della stessa azienda", async () => {
    const [row] = await run();
    const [created] = await sql`
      insert into clients (organization_id, kind, name, status, import_run_id)
      values (${org}, 'company', 'Da FIC', 'active', ${row.id}) returning import_run_id`;
    expect(created.import_run_id).toBe(row.id);
    await expect(sql`
      insert into suppliers (organization_id, kind, name, import_run_id)
      values (${otherOrg}, 'supplier', 'Altra', ${row.id})`).rejects.toMatchObject({
      constraint_name: 'suppliers_import_run_id_fkey',
    });
    const [manual] = await sql`insert into suppliers (organization_id, kind, name) values (${org}, 'supplier', 'A mano')
      returning import_run_id`;
    expect(manual.import_run_id).toBeNull();
  });
});
