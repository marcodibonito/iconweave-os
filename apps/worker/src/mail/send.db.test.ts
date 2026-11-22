import 'reflect-metadata';
import type { LoggerService } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { APPROVAL_EXECUTION_QUEUE, MAIL_RESOURCE, outboundLogicalActionId, outboundMailPayload } from '@iconweave/contracts';
import { and, createDatabase, type Database, eq, schema, seedOwner, sql } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import {
  changePolicy,
  currentPolicy,
  decideApproval,
  type EnqueueApproved,
  type LedgerStatus,
  manualCloseBlock,
  proposeApprovalAction,
  setEmergencyStop,
  ToolGateway,
} from '@iconweave/integrations';
import { FakeGmail, presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { fromDrizzle, PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApprovalExecutor } from '../approvals/executor.js';
import { LedgerVerifier } from '../reconciliation/verifier.js';
import { WorkerModule } from '../worker.module.js';
import { mailSendSetup } from './send.js';

// Invio di email nel worker, su PostgreSQL reale, con il fornitore d'invio vero contro Gmail finto (nessuna rete,
// nessun servizio vero di Google) e il Governor vero. L'email nasce come la crea l'API (consenso L2 e riga
// `outbound_emails` nella stessa transazione); il worker la invia solo dal lavoro dell'azione approvata. Catalogo della
// baseline (sezione 27): T04 (riconsegna, un solo invio), T05 (risposta persa ⇒ UNKNOWN, verifica con la coda
// esistente, nessun reinvio), T06 (senza lettura ⇒ non verificabile, chiusura a mano possibile), T16 (arresto di
// emergenza). In più: destinatario tolto dall'anagrafica ⇒ non parte e consenso non consumato; limite di Gmail ⇒
// FAILED senza nuovo invio; senza GMAIL_SEND_REFRESH_TOKEN nessun fornitore e nessun consumo.

const MAILBOX = 'amministrazione@ideaware.example';
const READ = {
  clientId: 'client-FINTO-778.apps.googleusercontent.com',
  clientSecret: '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E',
  refreshToken: '1//FINTO-lettura-NON-DEVE-USCIRE',
  mailbox: MAILBOX,
};
const SEND_TOKEN = '1//FINTO-invio-NON-DEVE-USCIRE';
const SEND = { ...READ, refreshToken: SEND_TOKEN };
const ENV = {
  GMAIL_CLIENT_ID: READ.clientId,
  GMAIL_CLIENT_SECRET: READ.clientSecret,
  GMAIL_REFRESH_TOKEN: READ.refreshToken,
  GMAIL_MAILBOX: MAILBOX,
  GMAIL_SEND_REFRESH_TOKEN: SEND_TOKEN,
  FIC_IMPORT_SCHEDULE: 'off',
  MAIL_IMPORT_SCHEDULE: 'off',
};

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
let org = '';
let user = '';
let client = '';

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Invio', email: 'invio@example.test', fullName: 'P' });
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
});

afterAll(async () => {
  await connection?.close();
  await testDb?.drop();
});

/** Email scritta dal proprietario verso il cliente, creata come fa l'API: consenso in attesa e riga nella stessa transazione. */
async function newEmail(body = 'Buongiorno,\necco la proposta.'): Promise<{ emailId: string; approvalId: string; logicalActionId: string }> {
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
        payload: outboundMailPayload({ to: 'amm@rossi.example', subject: 'Proposta', body }),
        maxCostCents: 0,
      },
      new Date(),
    );
    if (proposal.status !== 'APPROVAL_REQUIRED') throw new Error(`atteso APPROVAL_REQUIRED, ricevuto ${proposal.status}`);
    await tx.insert(schema.outboundEmails).values({
      id: emailId,
      organizationId: org,
      origin: 'manual',
      agentKey: 'cmo',
      counterpartyKind: 'client',
      clientId: client,
      recipient: 'amm@rossi.example',
      subject: 'Proposta',
      body,
      logicalActionId,
      approvalId: proposal.approval.id,
      payloadHash: proposal.approval.payloadHash,
      createdBy: user,
    });
    return { emailId, approvalId: proposal.approval.id, logicalActionId };
  });
}

async function approve(approvalId: string, enqueue: EnqueueApproved = async () => undefined) {
  await presentIfQueuedForTests(db, approvalId, new Date());
  const [row] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, approvalId));
  if (!row) throw new Error('consenso non trovato');
  await decideApproval(
    db,
    {
      organizationId: org,
      userId: user,
      approvalId,
      decision: 'approve',
      expectedPayloadHash: row.payloadHash,
      expectedVersion: row.version,
      reason: null,
      now: new Date(),
    },
    enqueue,
  );
}

const approvalStatus = async (approvalId: string) =>
  (await db.select({ status: schema.approvals.status }).from(schema.approvals).where(eq(schema.approvals.id, approvalId)))[0]?.status;

const ledgerRow = async (logicalActionId: string) =>
  (
    await db
      .select()
      .from(schema.externalActionLedger)
      .where(and(eq(schema.externalActionLedger.organizationId, org), eq(schema.externalActionLedger.logicalActionId, logicalActionId)))
  )[0];

/** Worker come in produzione (stesso `mailSendSetup`), senza coda: lavori eseguiti a mano. */
function setup(options: { read?: boolean } = {}) {
  const fake = new FakeGmail({ ...READ, sendRefreshToken: SEND_TOKEN });
  const send = mailSendSetup({ sendCredentials: SEND, readCredentials: options.read === false ? null : READ, fetch: fake.fetch, timeoutMs: 300 });
  if (!send.provider) throw new Error('fornitore atteso');
  const gateway = new ToolGateway({ db, providers: [send.provider], executorId: 'worker-prova', timeoutMs: 2_000, preconditions: send.preconditions });
  return { fake, send, executor: new ApprovalExecutor({ db, gateway }), verifier: new LedgerVerifier({ db, gateway }) };
}

describe('invio di email approvate', () => {
  it('T04: invia una sola volta; la riconsegna del lavoro non invia di nuovo né consuma di nuovo', async () => {
    const { fake, executor } = setup();
    const email = await newEmail();
    await approve(email.approvalId);
    const job = { organizationId: org, approvalId: email.approvalId };
    expect(await executor.run(job)).toMatchObject({ status: 'COMPLETED', approvalStatus: 'APPROVED' });
    expect(await executor.run(job)).toMatchObject({ status: 'COMPLETED', approvalStatus: 'CONSUMED', result: { replayed: true } });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]?.headers.to).toBe('amm@rossi.example');
    expect(await approvalStatus(email.approvalId)).toBe('CONSUMED');
    expect((await ledgerRow(email.logicalActionId))?.status).toBe('COMPLETED');
  });

  it('destinatario tolto dall’anagrafica dopo il consenso ⇒ non parte, consenso non consumato; rimesso ⇒ parte', async () => {
    const { fake, executor } = setup();
    const email = await newEmail();
    await approve(email.approvalId);
    await db.execute(sql`update clients set email = 'nuovo@rossi.example' where id = ${client}`);
    const job = { organizationId: org, approvalId: email.approvalId };
    expect(await executor.run(job)).toMatchObject({ status: 'BLOCKED', result: { code: 'RECIPIENT_NOT_IN_REGISTRY' } });
    expect(await approvalStatus(email.approvalId)).toBe('APPROVED');
    expect(await ledgerRow(email.logicalActionId)).toBeUndefined();
    expect(fake.sent).toHaveLength(0);
    const [audit] = await db.execute<{ status: string; code: string }>(sql`
      select details->>'status' as status, details->>'code' as code from audit_events
      where organization_id = ${org} and logical_action_id = ${email.logicalActionId} and kind = 'action_result'`);
    expect(audit).toEqual({ status: 'PRECONDITION_FAILED', code: 'RECIPIENT_NOT_IN_REGISTRY' });
    await db.execute(sql`update clients set email = ' AMM@rossi.example' where id = ${client}`);
    expect((await executor.run(job)).status).toBe('COMPLETED');
    expect(fake.sent).toHaveLength(1);
  });

  it('T05: risposta persa dopo l’invio ⇒ UNKNOWN, nessun reinvio; la verifica trova il messaggio e chiude COMPLETED', async () => {
    const { fake, executor, verifier } = setup();
    const email = await newEmail();
    await approve(email.approvalId);
    fake.script({ on: 'send', kind: 'lost', after: 'network' });
    const job = { organizationId: org, approvalId: email.approvalId };
    expect((await executor.run(job)).status).toBe('UNKNOWN');
    expect((await executor.run(job)).status).toBe('UNKNOWN');
    expect(fake.sent).toHaveLength(1);
    const row = await ledgerRow(email.logicalActionId);
    expect(row?.status).toBe('UNKNOWN');
    // come Gmail vero: Message-ID sostituito, nessun originale conservato, contrassegno sì
    const sent = fake.sent[0];
    expect(sent?.headers['message-id']).toMatch(/@mail\.gmail\.com>$/);
    expect(sent?.headers['x-google-original-message-id']).toBeUndefined();
    expect(await verifier.run({ organizationId: org, ledgerId: row?.id as string })).toMatchObject({ status: 'COMPLETED' });
    const done = await ledgerRow(email.logicalActionId);
    expect(done).toMatchObject({ status: 'COMPLETED', remoteOperationId: sent?.id });
    expect(done?.result).toMatchObject({ gmailId: sent?.id, marker: sent?.headers['x-iconweave-action'], assignedMessageId: sent?.headers['message-id'] });
    expect(done?.result).not.toHaveProperty('messageId');
    expect(done?.reconciliationEvidence).toMatchObject({ verification: 'found', method: 'recipient_scan' });
    // nessun reinvio dopo la verifica
    expect((await executor.run(job)).status).toBe('COMPLETED');
    expect(fake.sent).toHaveLength(1);
    expect(fake.requestsTo('send')).toHaveLength(1);
  });

  it('T06: senza la lettura della casella l’esito incerto non è verificabile; resta UNKNOWN e si può chiudere a mano', async () => {
    const { fake, executor, verifier, send } = setup({ read: false });
    expect(send.status).toContain('non verificabili');
    const email = await newEmail();
    await approve(email.approvalId);
    fake.script({ on: 'send', kind: 'lost', after: 'server_error' });
    expect((await executor.run({ organizationId: org, approvalId: email.approvalId })).status).toBe('UNKNOWN');
    const row = await ledgerRow(email.logicalActionId);
    expect((await verifier.run({ organizationId: org, ledgerId: row?.id as string })).status).toBe('VERIFICATION_UNSUPPORTED');
    const after = await ledgerRow(email.logicalActionId);
    expect(after?.status).toBe('UNKNOWN');
    expect(manualCloseBlock(after as NonNullable<typeof after>, false)).toBeNull();
    expect(fake.sent).toHaveLength(1);
  });

  it('limite di Gmail ⇒ FAILED con codice e attesa, nessun nuovo invio alla riconsegna', async () => {
    const { fake, executor } = setup();
    const email = await newEmail();
    await approve(email.approvalId);
    fake.script({ on: 'send', kind: 'status', status: 429, retryAfter: '90', body: { error: { code: 429, status: 'RESOURCE_EXHAUSTED' } } });
    const job = { organizationId: org, approvalId: email.approvalId };
    expect(await executor.run(job)).toMatchObject({ status: 'FAILED', result: { errorCode: 'RATE_LIMITED', retryAfterSeconds: 90 } });
    expect(await executor.run(job)).toMatchObject({ status: 'FAILED', result: { replayed: true } });
    expect(fake.sent).toHaveLength(0);
    expect(fake.requests.filter((r) => r.endpoint === 'send')).toHaveLength(1);
  });

  it('T16: con l’arresto di emergenza attivo nulla parte e il consenso resta dato', async () => {
    const { fake, executor } = setup();
    const email = await newEmail();
    await approve(email.approvalId);
    await setEmergencyStop(db, { organizationId: org, userId: user, active: true, reason: 'Prova', now: new Date() });
    try {
      expect((await executor.run({ organizationId: org, approvalId: email.approvalId })).status).toBe('DENIED');
      expect(await approvalStatus(email.approvalId)).toBe('APPROVED');
      expect(fake.sent).toHaveLength(0);
    } finally {
      await setEmergencyStop(db, { organizationId: org, userId: user, active: false, reason: 'Ripresa', now: new Date() });
    }
  });
});

describe('worker avviato', () => {
  const capture = (lines: string[]): LoggerService => ({
    log: (message: unknown) => void lines.push(String(message)),
    error: (message: unknown) => void lines.push(String(message)),
    warn: (message: unknown) => void lines.push(String(message)),
  });

  // Stati in cui la riga non cambia più da sola: PENDING, EXECUTING e RECONCILING sono di passaggio.
  const SETTLED: readonly LedgerStatus[] = ['COMPLETED', 'FAILED', 'UNKNOWN', 'CANCELLED'];
  const waitLedger = async (logicalActionId: string) => {
    for (let i = 0; i < 200; i++) {
      const row = await ledgerRow(logicalActionId);
      if (row && SETTLED.includes(row.status as LedgerStatus)) return row;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return ledgerRow(logicalActionId);
  };

  it('con il permesso d’invio: il consenso dato dalla dashboard accoda il lavoro e il worker invia una volta', async () => {
    const fake = new FakeGmail({ ...READ, sendRefreshToken: SEND_TOKEN });
    const lines: string[] = [];
    const app = await NestFactory.createApplicationContext(WorkerModule.register({ databaseUrl: testDb.url, env: ENV, fetch: fake.fetch }), {
      logger: capture(lines),
    });
    await app.init();
    const sender = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: false });
    await sender.start();
    try {
      const startup = lines.find((line) => line.startsWith('Worker avviato'));
      expect(startup).toContain('invio email configurato (esiti incerti verificabili');
      for (const secret of [SEND_TOKEN, READ.refreshToken, READ.clientSecret, MAILBOX]) expect(lines.join('\n')).not.toContain(secret);
      const email = await newEmail('Testo inviato dal worker');
      await approve(email.approvalId, async (tx, job) => {
        await sender.send(APPROVAL_EXECUTION_QUEUE, job, { db: fromDrizzle(tx, sql) });
      });
      expect((await waitLedger(email.logicalActionId))?.status).toBe('COMPLETED');
      expect(fake.sent).toHaveLength(1);
      expect(await approvalStatus(email.approvalId)).toBe('CONSUMED');
    } finally {
      await sender.stop({ graceful: true });
      await app.close();
    }
  });

  it('senza GMAIL_SEND_REFRESH_TOKEN: nessun fornitore, il consenso resta dato e nulla parte', async () => {
    const fake = new FakeGmail({ ...READ, sendRefreshToken: SEND_TOKEN });
    const lines: string[] = [];
    const env: Record<string, string> = { ...ENV };
    delete env.GMAIL_SEND_REFRESH_TOKEN;
    const app = await NestFactory.createApplicationContext(WorkerModule.register({ databaseUrl: testDb.url, env, fetch: fake.fetch }), {
      logger: capture(lines),
    });
    await app.init();
    const sender = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: false });
    await sender.start();
    try {
      expect(lines.find((line) => line.startsWith('Worker avviato'))).toContain('invio email non configurato');
      const email = await newEmail();
      await approve(email.approvalId, async (tx, job) => {
        await sender.send(APPROVAL_EXECUTION_QUEUE, job, { db: fromDrizzle(tx, sql) });
      });
      let recorded = 0;
      for (let i = 0; i < 200 && recorded === 0; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const [row] = await db.execute<{ n: number }>(sql`select count(*)::int as n from audit_events
          where organization_id = ${org} and logical_action_id = ${email.logicalActionId} and kind = 'action_result'
            and details->>'status' = 'PROVIDER_NOT_REGISTERED'`);
        recorded = row?.n ?? 0;
      }
      expect(recorded).toBe(1);
      expect(await approvalStatus(email.approvalId)).toBe('APPROVED');
      expect(await ledgerRow(email.logicalActionId)).toBeUndefined();
      expect(fake.sent).toHaveLength(0);
    } finally {
      await sender.stop({ graceful: true });
      await app.close();
    }
  });
});
