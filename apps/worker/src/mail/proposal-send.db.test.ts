import { createHash } from 'node:crypto';
import 'reflect-metadata';
import { MAIL_RESOURCE, outboundLogicalActionId, outboundMailPayload } from '@iconweave/contracts';
import { composeProposalEmail } from '@iconweave/core';
import { createDatabase, type Database, eq, insertOutboundEmailAttachment, readProposalForEmail, schema, seedOwner, sql } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import {
  changePolicy,
  currentPolicy,
  decideApproval,
  expireApprovals,
  proposeApprovalAction,
  renderProposalPdf,
  ToolGateway,
} from '@iconweave/integrations';
import { FakeGmail, presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApprovalExecutor } from '../approvals/executor.js';
import { LedgerVerifier } from '../reconciliation/verifier.js';
import { mailSendSetup } from './send.js';

// Invio della email di una versione dell'offerta nel worker (puntata 37), su PostgreSQL reale con il fornitore d'invio
// vero contro Gmail finto e il Governor vero: la versione diventa inviata solo quando l'invio è riuscito (anche dopo la
// verifica di un esito incerto), torna in bozza con un errore certo o un consenso scaduto, resta in attesa con l'esito
// incerto. Catalogo della baseline: T04 (riconsegna, un solo invio), T05 (risposta persa ⇒ nessun reinvio, verifica).

const MAILBOX = 'commerciale@ideaware.example';
const READ = {
  clientId: 'client-FINTO-901.apps.googleusercontent.com',
  clientSecret: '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E',
  refreshToken: '1//FINTO-lettura-NON-DEVE-USCIRE',
  mailbox: MAILBOX,
};
const SEND_TOKEN = '1//FINTO-invio-NON-DEVE-USCIRE';
const SEND = { ...READ, refreshToken: SEND_TOKEN };

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
let org = '';
let user = '';
let client = '';
let opportunity = '';
let versionNumber = 0;

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Offerte', email: 'offerte@example.test', fullName: 'P' });
  org = seeded.organizationId;
  user = seeded.userId;
  const { version } = await currentPolicy(db, org);
  await changePolicy(db, {
    organizationId: org,
    actor: { kind: 'owner', userId: user },
    expectedVersion: version,
    command: {
      kind: 'grant',
      capability: {
        agentKey: 'cmo',
        operationType: 'mail.message.send',
        maxLevel: 'L2',
        allowedResources: [MAIL_RESOURCE],
        allowedRecipients: null,
        maxCostCentsPerAction: 0,
        expiresAt: null,
      },
    },
    reason: 'Prova',
    evidence: 'Banco di prova',
    now: new Date(),
  });
  const [row] = await db.execute<{ id: string }>(
    sql`insert into clients (organization_id, kind, name, email) values (${org}, 'company', 'Rossi', 'amm@rossi.example') returning id`,
  );
  client = row?.id as string;
  const [opp] = await db.execute<{ id: string }>(sql`insert into opportunities (organization_id, client_id, title, stage)
    values (${org}, ${client}, 'Gestionale', 'proposal') returning id`);
  opportunity = opp?.id as string;
});

afterAll(async () => {
  await connection?.close();
  await testDb?.drop();
});

/** Versione in bozza e la sua email, creata come fa l'API: consenso, versione in attesa ed email nella stessa transazione. */
async function newProposalEmail(): Promise<{ proposalId: string; approvalId: string; logicalActionId: string; emailId: string; sha256: string }> {
  versionNumber += 1;
  const proposalId = await db.transaction(async (tx) => {
    const [p] = await tx.execute<{ id: string }>(sql`insert into proposals (organization_id, opportunity_id, version, amount, vat_amount, gross_amount, subject, body)
      values (${org}, ${opportunity}, ${versionNumber}, 800, 176, 976, 'Offerta gestionale', 'Buongiorno,\nla nostra proposta.') returning id`);
    await tx.execute(sql`insert into proposal_items (organization_id, proposal_id, position, description, quantity, unit, unit_amount, line_amount, line_net_amount, vat_rate, kind)
      values (${org}, ${p?.id}, 1, 'Analisi', 2, 'giorno', 400, 800, 800, 22, 'work')`);
    return p?.id as string;
  });
  const loaded = await readProposalForEmail(db, org, proposalId);
  const composed = composeProposalEmail(loaded!.content);
  if (!composed.ok) throw new Error('versione non componibile');
  const pdf = await renderProposalPdf({
    organizationName: loaded!.organizationName,
    clientName: loaded!.clientName,
    content: loaded!.content,
    createdAt: loaded!.createdAt,
  });
  if (!pdf.ok) throw new Error('PDF non generato');
  const attachment = { filename: pdf.filename, contentType: pdf.contentType, sizeBytes: pdf.sizeBytes, sha256: pdf.sha256 };
  const emailId = crypto.randomUUID();
  const logicalActionId = outboundLogicalActionId(emailId);
  return db.transaction(async (tx) => {
    const proposal = await proposeApprovalAction(
      tx,
      org,
      {
        organizationId: org,
        agentKey: 'cmo',
        logicalActionId,
        operationType: 'mail.message.send',
        payload: outboundMailPayload({ to: 'amm@rossi.example', subject: composed.subject, body: composed.body, attachments: [attachment] }),
        maxCostCents: 0,
      },
      new Date(),
    );
    if (proposal.status !== 'APPROVAL_REQUIRED') throw new Error(`atteso APPROVAL_REQUIRED, ricevuto ${proposal.status}`);
    await tx.execute(sql`update proposals set status = 'pending_approval', approval_request_id = ${proposal.approval.id},
      payload_hash = ${proposal.approval.payloadHash} where id = ${proposalId}`);
    await tx.insert(schema.outboundEmails).values({
      id: emailId,
      organizationId: org,
      origin: 'proposal',
      agentKey: 'cmo',
      counterpartyKind: 'client',
      clientId: client,
      recipient: 'amm@rossi.example',
      subject: composed.subject,
      body: composed.body,
      logicalActionId,
      approvalId: proposal.approval.id,
      payloadHash: proposal.approval.payloadHash,
      proposalId,
      proposalContentHash: composed.contentHash,
      createdBy: user,
    });
    await insertOutboundEmailAttachment(tx, { organizationId: org, outboundEmailId: emailId, ...attachment, content: pdf.bytes });
    return { proposalId, approvalId: proposal.approval.id, logicalActionId, emailId, sha256: pdf.sha256 };
  });
}

async function approve(approvalId: string, now = new Date()) {
  await presentIfQueuedForTests(db, approvalId, now);
  const [row] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, approvalId));
  if (!row) throw new Error('consenso non trovato');
  await decideApproval(
    db,
    { organizationId: org, userId: user, approvalId, decision: 'approve', expectedPayloadHash: row.payloadHash, expectedVersion: row.version, reason: null, now },
    async () => undefined,
  );
}

const proposalStatus = async (id: string) =>
  (await db.select({ status: schema.proposals.status, sentAt: schema.proposals.sentAt }).from(schema.proposals).where(eq(schema.proposals.id, id)))[0];

function setup(options: { withDb?: boolean } = {}) {
  const fake = new FakeGmail({ ...READ, sendRefreshToken: SEND_TOKEN });
  const send = mailSendSetup({
    sendCredentials: SEND,
    readCredentials: READ,
    fetch: fake.fetch,
    timeoutMs: 300,
    ...(options.withDb === false ? {} : { db }),
  });
  if (!send.provider) throw new Error('fornitore atteso');
  const gateway = new ToolGateway({ db, providers: [send.provider], executorId: 'worker-prova', timeoutMs: 2_000, preconditions: send.preconditions });
  return { fake, executor: new ApprovalExecutor({ db, gateway }), verifier: new LedgerVerifier({ db, gateway }) };
}

describe('email della versione dell’offerta nel worker', () => {
  it('T04: inviata una volta sola; la versione diventa inviata con la data', async () => {
    const { fake, executor } = setup();
    const email = await newProposalEmail();
    await approve(email.approvalId);
    const job = { organizationId: org, approvalId: email.approvalId };
    expect((await executor.run(job)).status).toBe('COMPLETED');
    expect((await executor.run(job)).status).toBe('COMPLETED');
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]?.headers.to).toBe('amm@rossi.example');
    // multipart con il PDF salvato, byte per byte (mai rigenerato)
    const raw = fake.sent[0]?.raw ?? '';
    expect(raw).toMatch(/Content-Type: multipart\/mixed;\s+boundary=/);
    const pdfPart = raw.split('Content-Disposition: attachment; filename="')[1] ?? '';
    const base64 = pdfPart.split('\r\n\r\n')[1]?.split('\r\n--')[0]?.replace(/\r\n/g, '') ?? '';
    expect(createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex')).toBe(email.sha256);
    const after = await proposalStatus(email.proposalId);
    expect(after?.status).toBe('sent');
    expect(after?.sentAt).not.toBeNull();
  });

  it('T05: risposta persa ⇒ resta in attesa, nessun reinvio; la verifica la trova ⇒ inviata', async () => {
    const { fake, executor, verifier } = setup();
    const email = await newProposalEmail();
    await approve(email.approvalId);
    fake.script({ on: 'send', kind: 'lost', after: 'network' });
    const job = { organizationId: org, approvalId: email.approvalId };
    expect((await executor.run(job)).status).toBe('UNKNOWN');
    expect((await executor.run(job)).status).toBe('UNKNOWN');
    expect((await proposalStatus(email.proposalId))?.status).toBe('pending_approval');
    const [ledger] = await db.execute<{ id: string }>(
      sql`select id from external_action_ledger where organization_id = ${org} and logical_action_id = ${email.logicalActionId}`,
    );
    expect(await verifier.run({ organizationId: org, ledgerId: ledger?.id as string })).toMatchObject({ status: 'COMPLETED' });
    expect((await proposalStatus(email.proposalId))?.status).toBe('sent');
    expect(fake.sent).toHaveLength(1);
  });

  it('limite di Gmail (errore certo) ⇒ di nuovo bozza, nessun nuovo invio', async () => {
    const { fake, executor } = setup();
    const email = await newProposalEmail();
    await approve(email.approvalId);
    fake.script({ on: 'send', kind: 'status', status: 429, retryAfter: '90', body: { error: { code: 429, status: 'RESOURCE_EXHAUSTED' } } });
    expect((await executor.run({ organizationId: org, approvalId: email.approvalId })).status).toBe('FAILED');
    expect((await proposalStatus(email.proposalId))?.status).toBe('draft');
    expect(fake.sent).toHaveLength(0);
  });

  it('allegato cambiato dopo il consenso ⇒ PROPOSAL_ATTACHMENT_CHANGED: non parte, versione di nuovo in bozza', async () => {
    const { fake, executor } = setup();
    const email = await newProposalEmail();
    await approve(email.approvalId);
    // manomissione simulata: i trigger della tabella impedirebbero qualunque modifica
    await db.transaction(async (tx) => {
      await tx.execute(sql`alter table outbound_email_attachments disable trigger outbound_email_attachments_immutable`);
      await tx.execute(sql`alter table outbound_email_attachments drop constraint outbound_email_attachments_sha256_ck`);
      await tx.execute(sql`update outbound_email_attachments set content = content || decode('00', 'hex'), size_bytes = size_bytes + 1
        where outbound_email_id = ${email.emailId}`);
      await tx.execute(sql`alter table outbound_email_attachments enable trigger outbound_email_attachments_immutable`);
      await tx.execute(sql`alter table outbound_email_attachments add constraint outbound_email_attachments_sha256_ck
        check (sha256 ~ '^[0-9a-f]{64}$') not valid`);
    });
    const result = await executor.run({ organizationId: org, approvalId: email.approvalId });
    expect(['BLOCKED', 'CANCELLED']).toContain(result.status);
    expect(fake.sent).toHaveLength(0);
    expect((await proposalStatus(email.proposalId))?.status).toBe('draft');
    const audits = await db.execute<{ details: unknown; reason: string | null }>(sql`select details, reason from audit_events
      where organization_id = ${org} and logical_action_id = ${email.logicalActionId} and kind = 'action_result'`);
    expect(JSON.stringify(audits)).toContain('PROPOSAL_ATTACHMENT_CHANGED');
    // il vincolo originale torna per le prove successive
    await db.execute(sql`alter table outbound_email_attachments drop constraint outbound_email_attachments_sha256_ck`);
    await db.execute(sql`alter table outbound_email_attachments add constraint outbound_email_attachments_sha256_ck
      check (sha256 ~ '^[0-9a-f]{64}$' and sha256 = encode(sha256(content), 'hex')) not valid`);
  });

  it('fornitore senza accesso agli allegati salvati ⇒ errore certo, nessun invio', async () => {
    const { fake, executor } = setup({ withDb: false });
    const email = await newProposalEmail();
    await approve(email.approvalId);
    expect((await executor.run({ organizationId: org, approvalId: email.approvalId })).status).toBe('FAILED');
    expect(fake.sent).toHaveLength(0);
    expect((await proposalStatus(email.proposalId))?.status).toBe('draft');
  });

  it('consenso scaduto dal controllo periodico ⇒ di nuovo bozza', async () => {
    const email = await newProposalEmail();
    await approve(email.approvalId);
    expect(await expireApprovals(db, { now: new Date(Date.now() + 49 * 3_600_000), organizationId: org })).toContain(email.approvalId);
    expect((await proposalStatus(email.proposalId))?.status).toBe('draft');
  });
});
