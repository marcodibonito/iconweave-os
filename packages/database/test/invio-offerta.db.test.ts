import { createHash, randomBytes } from 'node:crypto';
import { composeProposalEmail, proposalContentHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkOutboundEmailSend, createDatabase, type Database, OUTBOUND_SEND_BLOCK_CODES, readProposalForEmail } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Invio di una versione dell'offerta con il consenso (migrazione 0030), su PostgreSQL reale: origine `proposal` con la
// versione obbligatoria e immutabile; email solo per una versione in attesa proprio di quel consenso, di una trattativa
// aperta, a un indirizzo della trattativa; la versione entra in attesa solo dalla bozza con un consenso in attesa e ne
// esce solo con la sua email (rifiuto, revoca, scadenza, esito del registro, condizione fallita), in modo idempotente;
// condizione d'invio ricontrollata prima della chiamata; isolamento tra aziende.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const MAILBOX = 'mail:casella-configurata';
const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');

interface Org {
  org: string;
  user: string;
  cmo: string;
  client: string;
  otherClient: string;
  contact: string;
  lead: string;
  otherLead: string;
  opportunity: string;
}
const A = {} as Org;
const B = {} as Org;

async function one(query: Promise<postgres.RowList<postgres.Row[]>>): Promise<string> {
  const rows = await query;
  return rows[0]?.id as string;
}

async function seed(target: Org, name: string) {
  const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
  target.org = seeded.organizationId;
  target.user = seeded.userId;
  const o = target.org;
  const [agent] = await sql`select id from agents where organization_id = ${o} and key = 'cmo'`;
  target.cmo = agent?.id as string;
  target.client = await one(sql`insert into clients (organization_id, kind, name, email) values (${o}, 'company', 'Rossi', 'amm@rossi.example') returning id`);
  target.otherClient = await one(sql`insert into clients (organization_id, kind, name, email) values (${o}, 'company', 'Bianchi', 'info@bianchi.example') returning id`);
  target.contact = await one(sql`insert into client_contacts (organization_id, client_id, full_name, email)
    values (${o}, ${target.client}, 'Referente', 'ref@rossi.example') returning id`);
  target.lead = await one(sql`insert into leads (organization_id, source, received_at, legal_basis, email)
    values (${o}, 'manual', now(), 'prova', 'lead@rossi.example') returning id`);
  target.otherLead = await one(sql`insert into leads (organization_id, source, received_at, legal_basis, email)
    values (${o}, 'manual', now(), 'prova', 'altro@lead.example') returning id`);
  target.opportunity = await opportunity(target);
}

async function opportunity(t: Org): Promise<string> {
  return one(sql`insert into opportunities (organization_id, client_id, lead_id, title, stage)
    values (${t.org}, ${t.client}, ${t.lead}, 'Sito vetrina', 'proposal') returning id`);
}

let version = 0;
/** Versione in bozza con oggetto, testo e una riga (importo = riga). */
async function draft(t: Org, opportunityId = t.opportunity, fields: Record<string, unknown> = {}): Promise<string> {
  version += 1;
  return sql.begin(async (tx) => {
    const [row] = await tx`insert into proposals ${tx({
      organization_id: t.org,
      opportunity_id: opportunityId,
      version,
      amount: '1500.00',
      subject: 'Offerta sito',
      body: 'Gentile cliente,\necco la proposta.',
      valid_until: '2099-12-31',
      ...fields,
    } as never)} returning id`;
    const id = row?.id as string;
    await tx`insert into proposal_items (organization_id, proposal_id, position, description, quantity, unit, unit_amount, line_amount, kind)
      values (${t.org}, ${id}, 1, 'Sito vetrina', 1, 'forfait', 1500, 1500, 'work')`;
    return id;
  });
}

interface Prepared {
  emailId: string;
  approvalId: string;
  proposalId: string;
  logical: string;
}

interface PrepareOptions {
  proposalId?: string;
  to?: string;
  counterparty?: Record<string, unknown>;
  email?: Record<string, unknown>;
  setPending?: boolean;
  contentHash?: string;
}

/** Email d'offerta come la crea l'API: consenso in attesa, versione in attesa, email, tutto in una transazione. */
async function prepare(t: Org, options: PrepareOptions = {}): Promise<Prepared> {
  const proposalId = options.proposalId ?? (await draft(t));
  const loaded = await readProposalForEmail(db, t.org, proposalId);
  if (!loaded) throw new Error('versione non trovata');
  const composed = composeProposalEmail(loaded.content);
  if (!composed.ok) throw new Error('versione non componibile');
  const to = options.to ?? 'amm@rossi.example';
  return sql.begin(async (tx) => {
    const logical = `mail:send:${randomBytes(6).toString('hex')}`;
    const payloadHash = hex();
    const [a] = await tx`insert into approvals ${tx({
      organization_id: t.org,
      logical_action_id: logical,
      idempotency_key: hex(),
      operation_type: 'mail.message.send',
      provider: 'gmail',
      agent_id: t.cmo,
      payload: tx.json({ mailbox: MAILBOX, to: [to], subject: composed.subject, body: composed.body }),
      payload_hash: payloadHash,
      risk_level: 'L2',
      policy_version: 1,
      max_cost_cents: 0,
      requested_at: new Date(Date.now() - 50 * 3_600_000),
    })} returning id`;
    const approvalId = a?.id as string;
    if (options.setPending !== false) {
      await tx`update proposals set status = 'pending_approval', approval_request_id = ${approvalId}, payload_hash = ${payloadHash}
        where id = ${proposalId}`;
    }
    const [e] = await tx`insert into outbound_emails ${tx({
      organization_id: t.org,
      origin: 'proposal',
      agent_key: 'cmo',
      counterparty_kind: 'client',
      client_id: t.client,
      recipient: to,
      subject: composed.subject,
      body: composed.body,
      logical_action_id: logical,
      approval_id: approvalId,
      payload_hash: payloadHash,
      proposal_id: proposalId,
      proposal_content_hash: options.contentHash ?? composed.contentHash,
      created_by: t.user,
      ...options.counterparty,
      ...options.email,
    } as never)} returning id`;
    return { emailId: e?.id as string, approvalId, proposalId, logical };
  });
}

const proposalRow = async (id: string) => {
  const [row] = await sql`select status, approval_request_id, payload_hash, sent_at from proposals where id = ${id}`;
  return row as { status: string; approval_request_id: string | null; payload_hash: string | null; sent_at: Date | null };
};

const approve = (p: Prepared, t: Org, hoursAgo = 0) =>
  sql`update approvals set status = 'APPROVED', version = 2, decided_by = ${t.user},
    decided_at = now() - ${`${hoursAgo} hours`}::interval, expires_at = now() - ${`${hoursAgo} hours`}::interval + interval '48 hours'
    where id = ${p.approvalId}`;

/** Prenotazione nel registro e consumo del consenso, come il Gateway. */
async function reserve(p: Prepared): Promise<string> {
  return sql.begin(async (tx) => {
    const [a] = await tx`select * from approvals where id = ${p.approvalId} for update`;
    const [row] = await tx`insert into external_action_ledger ${tx({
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
      approval_id: p.approvalId,
    })} returning id`;
    await tx`update approvals set status = 'CONSUMED', version = 3, consumed_at = now() where id = ${p.approvalId}`;
    return row?.id as string;
  });
}

const ledgerSet = (id: string, fields: Record<string, unknown>) => sql`update external_action_ledger set ${sql(fields as never)} where id = ${id}`;
const executing = { status: 'EXECUTING', lease_owner: 'w1', lease_expires_at: new Date(Date.now() + 60_000), attempt_count: 1 };

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const inner = (error as { cause?: unknown }).cause ?? error;
    const { message, constraint_name: constraint, code } = inner as { message?: string; constraint_name?: string; code?: string };
    return `${message ?? ''} ${constraint ?? ''} ${code ?? ''}`;
  }
  throw new Error('Nessun errore: era atteso un rifiuto');
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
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

describe('origine proposal', () => {
  it('nasce con la versione in attesa del suo consenso, a nome del cmo, e non cambia più', async () => {
    const p = await prepare(A);
    expect(await proposalRow(p.proposalId)).toMatchObject({ status: 'pending_approval', approval_request_id: p.approvalId });
    expect(await rejection(sql`update outbound_emails set proposal_id = null where id = ${p.emailId}`)).toMatch(/outbound_emails_immutable/);
    expect(await rejection(sql`delete from outbound_emails where id = ${p.emailId}`)).toMatch(/outbound_emails_immutable/);
  });

  it('versione obbligatoria per l’origine proposal e vietata per le altre; niente fornitori né cfo', async () => {
    expect(await rejection(prepare(A, { email: { proposal_id: null } }))).toMatch(/outbound_emails_proposal_ck/);
    expect(await rejection(prepare(A, { email: { proposal_content_hash: null } }))).toMatch(/outbound_emails_proposal_ck/);
    expect(await rejection(prepare(A, { email: { origin: 'manual' } }))).toMatch(/outbound_emails_proposal_ck/);
    expect(await rejection(prepare(A, { email: { agent_key: 'cfo' } }))).toMatch(/outbound_emails_agent_ck/);
    expect(await rejection(prepare(A, { email: { proposal_content_hash: 'abc' } }))).toMatch(/outbound_emails_proposal_ck/);
  });

  it('solo per una versione in attesa proprio di questo consenso', async () => {
    expect(await rejection(prepare(A, { setPending: false }))).toMatch(/non è in attesa di questo consenso/);
  });

  it('destinatario della trattativa: cliente, suo referente o lead; altrimenti rifiuto', async () => {
    const contact = await prepare(A, { to: 'ref@rossi.example', counterparty: { counterparty_kind: 'client_contact', client_contact_id: A.contact } });
    expect(contact.emailId).toBeTruthy();
    const lead = await prepare(A, { to: 'lead@rossi.example', counterparty: { counterparty_kind: 'lead', client_id: null, lead_id: A.lead } });
    expect(lead.emailId).toBeTruthy();
    expect(
      await rejection(prepare(A, { to: 'info@bianchi.example', counterparty: { client_id: A.otherClient } })),
    ).toMatch(/non appartiene alla trattativa/);
    expect(
      await rejection(prepare(A, { to: 'altro@lead.example', counterparty: { counterparty_kind: 'lead', client_id: null, lead_id: A.otherLead } })),
    ).toMatch(/non appartiene alla trattativa/);
  });

  it('trattativa chiusa ⇒ nessuna email', async () => {
    const opp = await opportunity(A);
    const proposalId = await draft(A, opp);
    await sql`update opportunities set stage = 'won' where id = ${opp}`;
    expect(await rejection(prepare(A, { proposalId }))).toMatch(/la trattativa è chiusa/);
  });

  it('una versione di un’altra azienda non si collega', async () => {
    const other = await draft(B);
    expect(await rejection(prepare(A, { proposalId: other }))).toMatch(/approval_request_id_fkey|outbound_emails_proposal_id_fkey|versione/);
  });
});

describe('stati della versione', () => {
  it('in attesa si entra solo dalla bozza con un consenso in attesa d’invio e la sua impronta', async () => {
    const proposalId = await draft(A);
    expect(await rejection(sql`update proposals set status = 'pending_approval' where id = ${proposalId}`)).toMatch(/proposals_pending_ck|richiesta d'invio in attesa/);
    const p = await prepare(A);
    // consenso di un'altra versione, ma impronta sbagliata
    expect(
      await rejection(sql`update proposals set status = 'pending_approval', approval_request_id = ${p.approvalId}, payload_hash = ${hex()} where id = ${proposalId}`),
    ).toMatch(/richiesta d'invio in attesa/);
    expect(await rejection(sql`update proposals set status = 'approved' where id = ${proposalId}`)).toMatch(/approved non si usa/);
    await sql`update proposals set status = 'sent', sent_at = now() where id = ${proposalId}`;
    expect(
      await rejection(sql`update proposals set status = 'pending_approval', approval_request_id = ${p.approvalId}, payload_hash = ${hex()} where id = ${proposalId}`),
    ).toMatch(/solo dalla bozza/);
  });

  it('da in attesa non si esce a mano; contenuto e consenso fermi', async () => {
    const p = await prepare(A);
    expect(await rejection(sql`update proposals set status = 'sent', sent_at = now() where id = ${p.proposalId}`)).toMatch(/solo con la sua email/);
    expect(await rejection(sql`update proposals set status = 'draft' where id = ${p.proposalId}`)).toMatch(/solo con la sua email/);
    expect(await rejection(sql`update proposals set subject = 'Altro' where id = ${p.proposalId}`)).toMatch(/non è più una bozza/);
    expect(await rejection(sql`update proposals set approval_request_id = null, payload_hash = null where id = ${p.proposalId}`)).toMatch(
      /proposals_pending_ck|non cambia/,
    );
    expect(await rejection(sql`update proposal_items set quantity = 2, line_amount = 3000 where proposal_id = ${p.proposalId}`)).toMatch(
      /non è più una bozza/,
    );
  });

  it('consenso rifiutato ⇒ di nuovo bozza, senza consenso; si può preparare una nuova email', async () => {
    const p = await prepare(A);
    await sql`update approvals set status = 'REJECTED', version = 2, decided_by = ${A.user}, decided_at = now(), decision_reason = 'No'
      where id = ${p.approvalId}`;
    expect(await proposalRow(p.proposalId)).toMatchObject({ status: 'draft', approval_request_id: null, payload_hash: null });
    const again = await prepare(A, { proposalId: p.proposalId });
    expect(await proposalRow(p.proposalId)).toMatchObject({ status: 'pending_approval', approval_request_id: again.approvalId });
  });

  it('consenso revocato o scaduto ⇒ bozza', async () => {
    const revoked = await prepare(A);
    await approve(revoked, A);
    expect((await proposalRow(revoked.proposalId)).status).toBe('pending_approval');
    await sql`update approvals set status = 'REVOKED', version = 3, revoked_by = ${A.user}, revoked_at = now(), revocation_reason = 'Ci ripenso'
      where id = ${revoked.approvalId}`;
    expect((await proposalRow(revoked.proposalId)).status).toBe('draft');

    const expired = await prepare(A);
    await approve(expired, A, 49);
    await sql`update approvals set status = 'EXPIRED', version = 3, expired_at = now() where id = ${expired.approvalId}`;
    expect((await proposalRow(expired.proposalId)).status).toBe('draft');
  });

  it('invio riuscito ⇒ inviata con la data e lo stesso consenso; idempotente', async () => {
    const p = await prepare(A);
    await approve(p, A);
    const ledgerId = await reserve(p);
    expect((await proposalRow(p.proposalId)).status).toBe('pending_approval');
    await ledgerSet(ledgerId, executing);
    expect((await proposalRow(p.proposalId)).status).toBe('pending_approval');
    await ledgerSet(ledgerId, { status: 'COMPLETED', result: sql.json({ gmailId: 'g1' }) });
    const row = await proposalRow(p.proposalId);
    expect(row).toMatchObject({ status: 'sent', approval_request_id: p.approvalId });
    expect(row.sent_at).not.toBeNull();
    await sql`select proposal_send_sync(${A.org}, ${p.approvalId}, false)`;
    await sql`select proposal_send_sync(${A.org}, ${p.approvalId}, true)`;
    expect(await proposalRow(p.proposalId)).toEqual(row);
  });

  it('errore certo o prenotazione annullata ⇒ bozza', async () => {
    const failed = await prepare(A);
    await approve(failed, A);
    const l1 = await reserve(failed);
    await ledgerSet(l1, executing);
    await ledgerSet(l1, { status: 'FAILED', last_error: 'RATE_LIMITED: troppe richieste' });
    expect((await proposalRow(failed.proposalId)).status).toBe('draft');

    const cancelled = await prepare(A);
    await approve(cancelled, A);
    const l2 = await reserve(cancelled);
    await ledgerSet(l2, { status: 'CANCELLED', last_error: "Annullata prima dell'effetto" });
    expect((await proposalRow(cancelled.proposalId)).status).toBe('draft');
  });

  it('esito incerto ⇒ resta in attesa finché la riconciliazione non porta la prova', async () => {
    const p = await prepare(A);
    await approve(p, A);
    const ledgerId = await reserve(p);
    await ledgerSet(ledgerId, executing);
    await ledgerSet(ledgerId, { status: 'UNKNOWN', last_error: 'timeout' });
    expect((await proposalRow(p.proposalId)).status).toBe('pending_approval');
    await ledgerSet(ledgerId, { status: 'RECONCILING' });
    expect((await proposalRow(p.proposalId)).status).toBe('pending_approval');
    await ledgerSet(ledgerId, { status: 'COMPLETED', result: sql.json({}), reconciliation_evidence: sql.json({ found: true }) });
    expect((await proposalRow(p.proposalId)).status).toBe('sent');
  });

  it('condizione d’invio fallita (audit PRECONDITION_FAILED) ⇒ bozza; un negato dal Governor no', async () => {
    const p = await prepare(A);
    await approve(p, A);
    const audit = (status: string) => sql`insert into audit_events ${sql({
      organization_id: A.org,
      kind: 'action_result',
      actor_kind: 'agent',
      agent_key: 'cmo',
      operation_type: 'mail.message.send',
      risk_level: 'L2',
      logical_action_id: p.logical,
      approval_id: p.approvalId,
      reason: 'esito',
      details: sql.json({ status }),
    } as never)}`;
    await audit('PROVIDER_NOT_REGISTERED');
    expect((await proposalRow(p.proposalId)).status).toBe('pending_approval');
    await audit('PRECONDITION_FAILED');
    expect((await proposalRow(p.proposalId)).status).toBe('draft');
  });

  it('il consenso vecchio non tocca la versione che aspetta un consenso nuovo', async () => {
    const first = await prepare(A);
    await approve(first, A);
    await sql`insert into audit_events ${sql({
      organization_id: A.org, kind: 'action_result', actor_kind: 'agent', agent_key: 'cmo', operation_type: 'mail.message.send',
      approval_id: first.approvalId, details: sql.json({ status: 'PRECONDITION_FAILED' }),
    } as never)}`;
    const second = await prepare(A, { proposalId: first.proposalId });
    await sql`update approvals set status = 'REVOKED', version = 3, revoked_by = ${A.user}, revoked_at = now(), revocation_reason = 'Vecchio'
      where id = ${first.approvalId}`;
    expect(await proposalRow(first.proposalId)).toMatchObject({ status: 'pending_approval', approval_request_id: second.approvalId });
  });
});

describe('condizione d’invio (checkOutboundEmailSend)', () => {
  const payloadOf = async (p: Prepared) => {
    const [a] = await sql`select payload from approvals where id = ${p.approvalId}`;
    return a?.payload as Record<string, unknown>;
  };

  it('versione in attesa, contenuto uguale, trattativa aperta ⇒ si invia', async () => {
    const p = await prepare(A);
    expect(await checkOutboundEmailSend(db, A.org, p.logical, await payloadOf(p))).toEqual({ ok: true });
  });

  it('impronta diversa ⇒ contenuto cambiato', async () => {
    const p = await prepare(A, { contentHash: hex() });
    expect(await checkOutboundEmailSend(db, A.org, p.logical, await payloadOf(p))).toMatchObject({
      ok: false,
      code: OUTBOUND_SEND_BLOCK_CODES.proposalChanged,
    });
  });

  it('versione non più in attesa ⇒ non parte', async () => {
    const p = await prepare(A);
    const payload = await payloadOf(p);
    await sql`update approvals set status = 'REJECTED', version = 2, decided_by = ${A.user}, decided_at = now(), decision_reason = 'No'
      where id = ${p.approvalId}`;
    expect(await checkOutboundEmailSend(db, A.org, p.logical, payload)).toMatchObject({ ok: false, code: OUTBOUND_SEND_BLOCK_CODES.proposalNotPending });
  });

  it('validità passata ⇒ non parte', async () => {
    const proposalId = await draft(A, A.opportunity, { valid_until: '2020-01-01' });
    const p = await prepare(A, { proposalId });
    expect(await checkOutboundEmailSend(db, A.org, p.logical, await payloadOf(p))).toMatchObject({ ok: false, code: OUTBOUND_SEND_BLOCK_CODES.proposalExpired });
  });

  it('trattativa chiusa dopo la preparazione ⇒ non parte', async () => {
    const opp = await opportunity(A);
    const proposalId = await draft(A, opp);
    const p = await prepare(A, { proposalId });
    await sql`update opportunities set stage = 'lost', lost_reason = 'Prezzo' where id = ${opp}`;
    expect(await checkOutboundEmailSend(db, A.org, p.logical, await payloadOf(p))).toMatchObject({ ok: false, code: OUTBOUND_SEND_BLOCK_CODES.opportunityClosed });
  });

  it('readProposalForEmail: contenuto con le righe e impronta stabile; altra azienda ⇒ null', async () => {
    const proposalId = await draft(A);
    const loaded = await readProposalForEmail(db, A.org, proposalId);
    expect(loaded?.content).toMatchObject({ opportunityTitle: 'Sito vetrina', subject: 'Offerta sito', currency: 'EUR', amount: '1500.00' });
    expect(loaded?.content.items).toHaveLength(1);
    expect(proposalContentHash(loaded!.content)).toBe(proposalContentHash({ ...loaded!.content, amount: '1500' }));
    expect(await readProposalForEmail(db, B.org, proposalId)).toBeNull();
  });
});
