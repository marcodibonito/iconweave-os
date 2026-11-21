import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Vincoli dell'invio di email (migrazione 0016), su PostgreSQL reale: email in uscita immutabili e senza
// cancellazione, uguali al consenso in attesa che nasce con loro, destinatario solo dall'anagrafica, controparte
// coerente, un solo sollecito in attesa per cliente, rate del sollecito della stessa transazione e dello stesso
// cliente, versioni del modello in sola aggiunta confermate una volta sola, isolamento tra aziende.

let testDb: TestDatabase;
let sql: postgres.Sql;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
  cmo: string;
  cfo: string;
  client: string;
  otherClient: string;
  contact: string;
  otherContact: string;
  lead: string;
  supplier: string;
  invoice: string;
  installments: string[];
  paidInstallment: string;
  otherClientInstallment: string;
}

const A = {} as Org;
const B = {} as Org;
const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const MAILBOX = 'mail:casella-configurata';

async function one(query: Promise<postgres.RowList<postgres.Row[]>>): Promise<string> {
  const rows = await query;
  return rows[0]?.id as string;
}

async function seed(target: Org, name: string, db: ReturnType<typeof createDatabase>['db']) {
  const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
  target.org = seeded.organizationId;
  target.user = seeded.userId;
  const agents = await sql`select id, key from agents where organization_id = ${target.org}`;
  target.cmo = agents.find((r) => r.key === 'cmo')?.id as string;
  target.cfo = agents.find((r) => r.key === 'cfo')?.id as string;
  const o = target.org;
  target.client = await one(sql`insert into clients (organization_id, kind, name, email) values (${o}, 'company', 'Rossi', ' Amm@Rossi.Example ') returning id`);
  target.otherClient = await one(sql`insert into clients (organization_id, kind, name, email) values (${o}, 'company', 'Bianchi', 'info@bianchi.example') returning id`);
  target.contact = await one(sql`insert into client_contacts (organization_id, client_id, full_name, email, is_primary)
    values (${o}, ${target.client}, 'Referente', 'ref@rossi.example', true) returning id`);
  target.otherContact = await one(sql`insert into client_contacts (organization_id, client_id, full_name, email)
    values (${o}, ${target.otherClient}, 'Altro', 'altro@bianchi.example') returning id`);
  target.lead = await one(sql`insert into leads (organization_id, source, received_at, legal_basis, email)
    values (${o}, 'manual', now(), 'prova', 'lead@nuovo.example') returning id`);
  target.supplier = await one(sql`insert into suppliers (organization_id, kind, name, email) values (${o}, 'supplier', 'Fornitore', 'conti@fornitore.example') returning id`);
  const invoice = (client: string, ref: string) =>
    one(sql`insert into invoices (organization_id, direction, fic_document_id, number, issue_date, client_id, net_amount, vat_amount, total_amount, source_hash)
      values (${o}, 'issued', ${ref}, ${ref}, '2026-09-01', ${client}, 100, 22, 122, 'h') returning id`);
  target.invoice = await invoice(target.client, 'F-1');
  const otherInvoice = await invoice(target.otherClient, 'F-2');
  const installment = (inv: string, ref: string, amount: string, status = 'not_paid') =>
    one(sql`insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, source_hash)
      values (${o}, ${inv}, ${ref}, '2026-10-01', ${amount}, ${status}, ${status === 'paid' ? '2026-10-02' : null}, 'h') returning id`);
  target.installments = [await installment(target.invoice, 'P-1', '61.99'), await installment(target.invoice, 'P-2', '60.01')];
  target.paidInstallment = await installment(target.invoice, 'P-3', '10', 'paid');
  target.otherClientInstallment = await installment(otherInvoice, 'P-4', '122');
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 1 });
  closeDb = connection.close;
  await seed(A, 'A', connection.db);
  await seed(B, 'B', connection.db);
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

interface Content {
  to: string;
  subject: string;
  body: string;
}

const content = (over: Partial<Content> = {}): Content => ({ to: 'amm@rossi.example', subject: 'Offerta', body: 'Testo\nseconda riga', ...over });

/** Consenso in attesa per un invio, con il payload esatto. */
async function approval(t: Org, agentId: string, c: Content, over: Record<string, unknown> = {}, tx: postgres.Sql | postgres.TransactionSql = sql) {
  const logical = `mail:send:${randomBytes(6).toString('hex')}`;
  const payloadHash = hex();
  const [row] = await tx`insert into approvals ${tx({
    organization_id: t.org,
    logical_action_id: logical,
    idempotency_key: hex(),
    operation_type: 'mail.message.send',
    provider: 'gmail',
    agent_id: agentId,
    payload: tx.json({ mailbox: MAILBOX, to: [c.to], subject: c.subject, body: c.body }),
    payload_hash: payloadHash,
    risk_level: 'L2',
    policy_version: 1,
    max_cost_cents: 0,
    presented_at: new Date(Date.now() + 60_000), presentation: 'urgent', // presentata: fuori dal tetto, non è il caso provato qui
    ...over,
  })} returning id`;
  return { approvalId: row?.id as string, logical, payloadHash };
}

/** Email manuale al cliente di `t` (o alla controparte indicata) con il suo consenso. */
async function manual(t: Org, over: Record<string, unknown> = {}, c: Content = content(), agentId = t.cmo) {
  const a = await approval(t, agentId, c);
  const [row] = await sql`insert into outbound_emails ${sql({
    organization_id: t.org,
    origin: 'manual',
    agent_key: 'cmo',
    counterparty_kind: 'client',
    client_id: t.client,
    recipient: c.to,
    subject: c.subject,
    body: c.body,
    logical_action_id: a.logical,
    approval_id: a.approvalId,
    payload_hash: a.payloadHash,
    created_by: t.user,
    ...over,
  })} returning id`;
  return row?.id as string;
}

async function template(t: Org, confirm = true, tx: postgres.Sql = sql) {
  const [last] = await tx`select coalesce(max(version), 0)::int as v from email_templates where organization_id = ${t.org}`;
  const [row] = await tx`insert into email_templates (organization_id, kind, version, subject, body, created_by)
    values (${t.org}, 'payment_reminder', ${(last?.v as number) + 1}, 'Promemoria {{azienda}}', 'Gentile {{cliente}},\n{{fatture}}', ${t.user})
    returning id`;
  const id = row?.id as string;
  if (confirm) await tx`update email_templates set confirmed_by = ${t.user}, confirmed_at = now() where id = ${id}`;
  return id;
}

interface ReminderOptions {
  items?: Array<{ payment: string; amount: string; invoice?: string }>;
  itemCount?: number;
  total?: string;
  templateId?: string;
  clientId?: string;
  to?: string;
  db?: postgres.Sql;
}

/** Sollecito al cliente di `t` con le sue rate, tutto in una transazione. */
async function reminder(t: Org, options: ReminderOptions = {}) {
  const items = options.items ?? [
    { payment: t.installments[0] as string, amount: '61.99' },
    { payment: t.installments[1] as string, amount: '60.01' },
  ];
  const tpl = options.templateId ?? (await template(t));
  const c = content({ to: options.to ?? 'amm@rossi.example', subject: 'Promemoria di pagamento', body: 'Rate scadute' });
  return (options.db ?? sql).begin(async (tx) => {
    const a = await approval(t, t.cfo, c, {}, tx);
    const [email] = await tx`insert into outbound_emails ${tx({
      organization_id: t.org,
      origin: 'payment_reminder',
      agent_key: 'cfo',
      counterparty_kind: 'client',
      client_id: options.clientId ?? t.client,
      recipient: c.to,
      subject: c.subject,
      body: c.body,
      template_id: tpl,
      item_count: options.itemCount ?? items.length,
      total_amount: options.total ?? '122.00',
      logical_action_id: a.logical,
      approval_id: a.approvalId,
      payload_hash: a.payloadHash,
      created_by: t.user,
    })} returning id`;
    const emailId = email?.id as string;
    let position = 1;
    for (const item of items) {
      await tx`insert into outbound_email_items (organization_id, outbound_email_id, position, invoice_id, invoice_payment_id, due_date, amount, days_overdue)
        values (${t.org}, ${emailId}, ${position}, ${item.invoice ?? t.invoice}, ${item.payment}, '2026-10-01', ${item.amount}, 45)`;
      position += 1;
    }
    return { emailId, approvalId: a.approvalId };
  });
}

const reject = (approvalId: string, t: Org) =>
  sql`update approvals set status = 'REJECTED', version = 2, decided_by = ${t.user}, decided_at = now(), decision_reason = 'No'
    where id = ${approvalId}`;

describe('schema', () => {
  it('la migrazione aggiunge le tre tabelle e i due vincoli di unicità per le chiavi composte', async () => {
    const tables = await sql`select table_name from information_schema.tables
      where table_schema = 'public' and table_name in ('outbound_emails', 'outbound_email_items', 'email_templates') order by 1`;
    expect(tables.map((r) => r.table_name)).toEqual(['email_templates', 'outbound_email_items', 'outbound_emails']);
    const constraints = await sql`select conname from pg_constraint
      where conname in ('client_contacts_organization_id_client_id_id_uq', 'invoice_payments_organization_id_invoice_id_id_uq') order by 1`;
    expect(constraints).toHaveLength(2);
  });
});

describe('email manuale', () => {
  it('nasce con il suo consenso; il destinatario si confronta in minuscolo e senza spazi con l’anagrafica', async () => {
    const id = await manual(A);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('referente (con il suo cliente), lead e fornitore', async () => {
    const ref = content({ to: 'ref@rossi.example' });
    await expect(manual(A, { counterparty_kind: 'client_contact', client_contact_id: A.contact }, ref)).resolves.toBeTruthy();
    await expect(manual(A, { counterparty_kind: 'lead', client_id: null, lead_id: A.lead }, content({ to: 'lead@nuovo.example' }))).resolves.toBeTruthy();
    await expect(
      manual(A, { counterparty_kind: 'supplier', client_id: null, supplier_id: A.supplier }, content({ to: 'conti@fornitore.example' })),
    ).resolves.toBeTruthy();
    // referente di un altro cliente
    await expect(
      manual(A, { counterparty_kind: 'client_contact', client_contact_id: A.otherContact }, content({ to: 'altro@bianchi.example' })),
    ).rejects.toThrow(/outbound_emails_client_contact_id_fkey/);
  });

  it('destinatario fuori anagrafica o non in forma canonica ⇒ rifiutata', async () => {
    await expect(manual(A, {}, content({ to: 'spia@altrove.example' }))).rejects.toThrow(/destinatario non è l'indirizzo del record/);
    // indirizzo di un altro record dell'anagrafica: non basta che sia in anagrafica, deve essere del record indicato
    await expect(manual(A, {}, content({ to: 'info@bianchi.example' }))).rejects.toThrow(/destinatario non è l'indirizzo del record/);
    await expect(manual(A, {}, content({ to: 'Amm@rossi.example' }))).rejects.toThrow(/outbound_emails_recipient_ck/);
    await expect(manual(A, {}, content({ to: 'amm@rossi.example, spia@altrove.example' }))).rejects.toThrow(/outbound_emails_recipient_ck/);
  });

  it('il contenuto deve essere quello del consenso, in attesa, dello stesso agente e della stessa operazione', async () => {
    const c = content();
    const a = await approval(A, A.cmo, c);
    const insert = (over: Record<string, unknown>) =>
      sql`insert into outbound_emails ${sql({
        organization_id: A.org,
        origin: 'manual',
        agent_key: 'cmo',
        counterparty_kind: 'client',
        client_id: A.client,
        recipient: c.to,
        subject: c.subject,
        body: c.body,
        logical_action_id: a.logical,
        approval_id: a.approvalId,
        payload_hash: a.payloadHash,
        created_by: A.user,
        ...over,
      })}`;
    await expect(insert({ subject: 'Altro oggetto' })).rejects.toThrow(/non corrisponde al consenso/);
    await expect(insert({ body: 'Altro testo' })).rejects.toThrow(/non corrisponde al consenso/);
    await expect(insert({ payload_hash: hex() })).rejects.toThrow(/non corrisponde al consenso/);
    await expect(insert({ logical_action_id: 'mail:send:altro' })).rejects.toThrow(/non corrisponde al consenso/);
    // consenso del cfo per un'email manuale (che è del cmo)
    const cfo = await approval(A, A.cfo, c);
    await expect(insert({ approval_id: cfo.approvalId, logical_action_id: cfo.logical, payload_hash: cfo.payloadHash })).rejects.toThrow(
      /non corrisponde al consenso/,
    );
    await expect(insert({ agent_key: 'cfo' })).rejects.toThrow(/outbound_emails_agent_ck/);
    // consenso già deciso
    await reject(a.approvalId, A);
    await expect(insert({})).rejects.toThrow(/il consenso è REJECTED/);
    // un campo in più nel payload (per esempio una copia nascosta)
    const extra = await approval(A, A.cmo, c, { payload: sql.json({ mailbox: MAILBOX, to: [c.to], subject: c.subject, body: c.body, bcc: ['x@y.example'] }) });
    await expect(insert({ approval_id: extra.approvalId, logical_action_id: extra.logical, payload_hash: extra.payloadHash })).rejects.toThrow(
      /non corrisponde al consenso/,
    );
  });

  it('un consenso ⇒ al più una email; stessa azione logica ⇒ una sola', async () => {
    const c = content();
    const a = await approval(A, A.cmo, c);
    const row = {
      organization_id: A.org,
      origin: 'manual',
      agent_key: 'cmo',
      counterparty_kind: 'client',
      client_id: A.client,
      recipient: c.to,
      subject: c.subject,
      body: c.body,
      logical_action_id: a.logical,
      approval_id: a.approvalId,
      payload_hash: a.payloadHash,
      created_by: A.user,
    };
    await sql`insert into outbound_emails ${sql(row)}`;
    await expect(sql`insert into outbound_emails ${sql(row)}`).rejects.toThrow(/outbound_emails_(logical_action|approval)_uq/);
  });

  it('controparte coerente: un solo record, del tipo dichiarato', async () => {
    await expect(manual(A, { lead_id: A.lead })).rejects.toThrow(/outbound_emails_counterparty_ck/);
    await expect(manual(A, { counterparty_kind: 'lead' })).rejects.toThrow(/outbound_emails_counterparty_ck/);
    await expect(manual(A, { counterparty_kind: 'client_contact' })).rejects.toThrow(/outbound_emails_counterparty_ck/);
  });

  it('oggetto su una riga, testo senza ritorni a capo CR, tetti', async () => {
    await expect(manual(A, {}, content({ subject: 'Offerta\r\nBcc: spia@altrove.example' }))).rejects.toThrow(/outbound_emails_subject_ck/);
    await expect(manual(A, {}, content({ body: 'riga\r\nriga' }))).rejects.toThrow(/outbound_emails_body_ck/);
    await expect(manual(A, {}, content({ subject: 'a'.repeat(251) }))).rejects.toThrow(/outbound_emails_subject_ck/);
    await expect(manual(A, {}, content({ body: 'a'.repeat(20001) }))).rejects.toThrow(/outbound_emails_body_ck/);
    await expect(manual(A, {}, content({ body: '   ' }))).rejects.toThrow(/outbound_emails_body_ck/);
  });

  it('un’email manuale non ha modello né rate', async () => {
    const tpl = await template(A);
    await expect(manual(A, { template_id: tpl })).rejects.toThrow(/outbound_emails_reminder_ck/);
  });

  it('immutabile e mai cancellata', async () => {
    const id = await manual(A);
    await expect(sql`update outbound_emails set subject = 'Cambiato' where id = ${id}`).rejects.toThrow(/outbound_emails_immutable/);
    await expect(sql`delete from outbound_emails where id = ${id}`).rejects.toThrow(/outbound_emails_immutable/);
  });

  it('isolamento: consenso, cliente o autore di un’altra azienda ⇒ rifiutata', async () => {
    const c = content();
    const foreign = await approval(B, B.cmo, c);
    await expect(
      manual(A, { approval_id: foreign.approvalId, logical_action_id: foreign.logical, payload_hash: foreign.payloadHash }),
    ).rejects.toThrow(/outbound_emails_approval_id_fkey|consenso inesistente/);
    await expect(manual(A, { client_id: B.client })).rejects.toThrow(/outbound_emails_client_id_fkey|destinatario/);
    await expect(manual(A, { created_by: B.user })).rejects.toThrow(/outbound_emails_created_by_fkey/);
  });
});

describe('sollecito di pagamento', () => {
  it('nasce con le sue rate nella stessa transazione; numero e totale dichiarati coincidono', async () => {
    const { emailId, approvalId } = await reminder(A);
    const [n] = await sql`select count(*)::int as n from outbound_email_items where outbound_email_id = ${emailId}`;
    expect(n?.n).toBe(2);
    await reject(approvalId, A);
  });

  it('senza rate, con un numero o un totale diversi ⇒ rifiutato alla fine della transazione', async () => {
    await expect(reminder(A, { items: [], itemCount: 1 })).rejects.toThrow(/reminder_complete/);
    await expect(reminder(A, { total: '122.01' })).rejects.toThrow(/reminder_complete/);
    await expect(reminder(A, { itemCount: 3 })).rejects.toThrow(/reminder_complete/);
    await expect(reminder(A, { itemCount: 0 })).rejects.toThrow(/outbound_emails_reminder_ck/);
  });

  it('rate di un altro cliente, pagate o oltre il numero dichiarato ⇒ rifiutato', async () => {
    await expect(
      reminder(A, { items: [{ payment: A.otherClientInstallment, amount: '122', invoice: undefined }], total: '122' }),
    ).rejects.toThrow(/invoice_payment_id|payment_fkey|non è di una fattura emessa/);
    const [other] = await sql`select invoice_id from invoice_payments where id = ${A.otherClientInstallment}`;
    await expect(
      reminder(A, { items: [{ payment: A.otherClientInstallment, amount: '122', invoice: other?.invoice_id as string }], total: '122' }),
    ).rejects.toThrow(/non è di una fattura emessa a questo cliente/);
    await expect(reminder(A, { items: [{ payment: A.paidInstallment, amount: '10' }], total: '10' })).rejects.toThrow(/non è da pagare/);
    await expect(
      reminder(A, {
        items: [
          { payment: A.installments[0] as string, amount: '61.99' },
          { payment: A.installments[1] as string, amount: '60.01' },
        ],
        itemCount: 1,
        total: '61.99',
      }),
    ).rejects.toThrow(/ha già tutte le sue rate/);
  });

  it('una rata si aggiunge solo nella transazione del sollecito: dopo non si aggiunge, non cambia, non si cancella', async () => {
    const { emailId, approvalId } = await reminder(A, { items: [{ payment: A.installments[0] as string, amount: '61.99' }], total: '61.99' });
    await expect(
      sql`insert into outbound_email_items (organization_id, outbound_email_id, position, invoice_id, invoice_payment_id, due_date, amount, days_overdue)
        values (${A.org}, ${emailId}, 2, ${A.invoice}, ${A.installments[1] as string}, '2026-10-01', 60.01, 45)`,
    ).rejects.toThrow(/ha già tutte le sue rate/);
    await expect(sql`update outbound_email_items set amount = 1 where outbound_email_id = ${emailId}`).rejects.toThrow(/immutable/);
    await expect(sql`delete from outbound_email_items where outbound_email_id = ${emailId}`).rejects.toThrow(/immutable/);
    await reject(approvalId, A);
  });

  it('un’email manuale non elenca rate', async () => {
    const id = await manual(A);
    await expect(
      sql`insert into outbound_email_items (organization_id, outbound_email_id, position, invoice_id, invoice_payment_id, due_date, amount, days_overdue)
        values (${A.org}, ${id}, 1, ${A.invoice}, ${A.installments[0] as string}, '2026-10-01', 61.99, 45)`,
    ).rejects.toThrow(/solo un sollecito elenca rate/);
  });

  it('un solo sollecito in attesa per cliente; dopo la decisione se ne prepara un altro', async () => {
    const first = await reminder(A);
    await expect(reminder(A)).rejects.toThrow(/outbound_emails_pending_reminder/);
    // un'email manuale allo stesso cliente non conta
    await expect(manual(A)).resolves.toBeTruthy();
    await reject(first.approvalId, A);
    const second = await reminder(A);
    await reject(second.approvalId, A);
  });

  it('due solleciti in corsa per lo stesso cliente: uno solo passa', async () => {
    const tpl = await template(A);
    const pool = postgres(testDb.url, { max: 2, onnotice: () => undefined });
    const results = await Promise.allSettled([reminder(A, { templateId: tpl, db: pool }), reminder(A, { templateId: tpl, db: pool })]);
    await pool.end();
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const ok = results.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ approvalId: string }>;
    await reject(ok.value.approvalId, A);
  });

  it('modello non confermato, di un’altra azienda o assente ⇒ rifiutato; solo clienti e referenti', async () => {
    const unconfirmed = await template(A, false);
    await expect(reminder(A, { templateId: unconfirmed })).rejects.toThrow(/modello del sollecito non è confermato/);
    await sql`update email_templates set confirmed_by = ${A.user}, confirmed_at = now() where id = ${unconfirmed}`;
    const foreign = await template(B);
    await expect(reminder(A, { templateId: foreign })).rejects.toThrow(/outbound_emails_template_id_fkey|non è confermato/);
    const c = content({ to: 'lead@nuovo.example' });
    await expect(
      manual(A, { origin: 'payment_reminder', agent_key: 'cfo', counterparty_kind: 'lead', client_id: null, lead_id: A.lead, template_id: unconfirmed, item_count: 1, total_amount: '1' }, c, A.cfo),
    ).rejects.toThrow(/outbound_emails_reminder_ck/);
  });
});

describe('modello del sollecito', () => {
  it('versioni in fila; il testo non cambia; si conferma una volta sola; nessuna cancellazione', async () => {
    const [last] = await sql`select coalesce(max(version), 0)::int as v from email_templates where organization_id = ${B.org}`;
    const next = (last?.v as number) + 1;
    const insert = (version: number) =>
      sql`insert into email_templates (organization_id, kind, version, subject, body, created_by)
        values (${B.org}, 'payment_reminder', ${version}, 'Oggetto', 'Testo', ${B.user}) returning id`;
    await expect(insert(next + 1)).rejects.toThrow(/email_templates_insert_guard/);
    const [row] = await insert(next);
    const id = row?.id as string;
    await expect(insert(next)).rejects.toThrow(/email_templates_insert_guard|email_templates_version_uq/);
    await expect(sql`update email_templates set body = 'Altro' where id = ${id}`).rejects.toThrow(/testo di una versione/);
    await expect(sql`update email_templates set confirmed_at = now() where id = ${id}`).rejects.toThrow(/email_templates_confirmed_ck/);
    await sql`update email_templates set confirmed_by = ${B.user}, confirmed_at = now() where id = ${id}`;
    await expect(sql`update email_templates set confirmed_at = now() + interval '1 hour' where id = ${id}`).rejects.toThrow(/già confermata/);
    await expect(sql`delete from email_templates where id = ${id}`).rejects.toThrow(/email_templates_no_delete/);
  });

  it('tipo, oggetto su una riga e autore della stessa azienda', async () => {
    const [last] = await sql`select coalesce(max(version), 0)::int as v from email_templates where organization_id = ${B.org}`;
    const next = (last?.v as number) + 1;
    await expect(
      sql`insert into email_templates (organization_id, kind, version, subject, body, created_by)
        values (${B.org}, 'newsletter', 1, 'Oggetto', 'Testo', ${B.user})`,
    ).rejects.toThrow(/email_templates_kind_ck/);
    await expect(
      sql`insert into email_templates (organization_id, kind, version, subject, body, created_by)
        values (${B.org}, 'payment_reminder', ${next}, 'Riga\nDue', 'Testo', ${B.user})`,
    ).rejects.toThrow(/email_templates_subject_ck/);
    await expect(
      sql`insert into email_templates (organization_id, kind, version, subject, body, created_by)
        values (${B.org}, 'payment_reminder', ${next}, 'Oggetto', 'Testo', ${A.user})`,
    ).rejects.toThrow(/email_templates_created_by_fkey/);
  });
});
