import { MAIL_RESOURCE, outboundMailPayload } from '@iconweave/contracts';
import { and, asc, eq, schema } from '@iconweave/database';
import type { ActionRequest } from '@iconweave/governor';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  decideApproval,
  type GatewayResult,
  GmailSendProvider,
  type Precondition,
  proposeApprovalAction,
  setEmergencyStop,
  ToolGateway,
} from '../src/index.js';
import { FakeGmail } from '../src/testing/index.js';
import { type Bench, grant, ownerGrant, presentIfQueued, START, startBench, uniqueId } from './setup.js';

// Invio di email nel Tool Gateway, su PostgreSQL reale, con il fornitore d'invio vero contro Gmail finto. Il Governor
// non si simula. Catalogo della baseline (sezione 27): T01 (L2 senza consenso), T04 (riconsegna, un solo effetto),
// T05 (risposta persa dopo l'effetto ⇒ UNKNOWN e riconciliazione, nessun reinvio), T06 (fornitore senza verifica),
// T07 (stessa azione, contenuto diverso), T16 (arresto di emergenza durante la chiamata). In più: proposta dentro la
// transazione del chiamante, condizioni del dominio (destinatario tolto ⇒ non parte, consenso non consumato),
// limite di Gmail ⇒ FAILED senza nuovo invio, capability mancante ⇒ nessuna richiesta.

let bench: Bench;
const { approvals, auditEvents, externalActionLedger: ledger } = schema;
const MAILBOX = 'casella-finta@ideaware.example';
const CREDENTIALS = {
  clientId: 'client-FINTO-123.apps.googleusercontent.com',
  clientSecret: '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E',
  refreshToken: '1//FINTO-lettura-NON-DEVE-USCIRE',
  mailbox: MAILBOX,
};
const SEND = { ...CREDENTIALS, refreshToken: '1//FINTO-invio-NON-DEVE-USCIRE' };

beforeAll(async () => {
  bench = await startBench();
  await ownerGrant(bench, bench.orgA, bench.userA, grant({ operationType: 'mail.message.send', agentKey: 'cmo', allowedResources: [MAIL_RESOURCE] }));
  registry.add('cliente@rossi.example');
});

afterEach(() => {
  bench.clock.set(START);
});

afterAll(async () => {
  await bench?.close();
});

/** Destinatari ammessi dalla condizione di prova (al posto dell'anagrafica). */
const registry = new Set<string>();
let preconditionCalls = 0;
const recipientCheck: Precondition = async (_tx, input) => {
  preconditionCalls += 1;
  const to = (input.payload.to as string[])[0] ?? '';
  return registry.has(to) ? { ok: true } : { ok: false, code: 'RECIPIENT_NOT_IN_REGISTRY', reason: 'Indirizzo non più in anagrafica' };
};

function setup(options: { read?: boolean; fetch?: (fake: FakeGmail) => (input: string, init: RequestInit) => Promise<Response> } = {}) {
  const fake = new FakeGmail({ ...CREDENTIALS, sendRefreshToken: SEND.refreshToken });
  const provider = new GmailSendProvider({
    credentials: SEND,
    readCredentials: options.read === false ? null : CREDENTIALS,
    fetch: options.fetch ? options.fetch(fake) : fake.fetch,
    timeoutMs: 300,
    now: () => bench.clock.now().getTime(),
  });
  const gw = new ToolGateway({
    db: bench.db,
    providers: [provider],
    executorId: 'worker-1',
    clock: bench.clock,
    leaseMs: 60_000,
    timeoutMs: 2_000,
    preconditions: { 'mail.message.send': recipientCheck },
  });
  return { fake, gw };
}

const email = (fields: Partial<ActionRequest> = {}, to = 'cliente@rossi.example'): ActionRequest => ({
  organizationId: bench.orgA,
  agentKey: 'cmo',
  logicalActionId: `mail:send:${uniqueId('prova')}`,
  operationType: 'mail.message.send',
  payload: outboundMailPayload({ to, subject: 'Offerta di Città', body: 'Buongiorno,\necco la proposta.' }),
  maxCostCents: 0,
  ...fields,
});

function expectStatus<S extends GatewayResult['status']>(result: GatewayResult, status: S): Extract<GatewayResult, { status: S }> {
  expect(result.status).toBe(status);
  return result as Extract<GatewayResult, { status: S }>;
}

const approvalRow = async (id: string) => {
  const [row] = await bench.db.select().from(approvals).where(eq(approvals.id, id));
  if (!row) throw new Error('consenso non trovato');
  return row;
};

async function approve(approvalId: string) {
  await presentIfQueued(bench.db, bench.orgA, bench.userA, approvalId, bench.clock.now());
  const row = await approvalRow(approvalId);
  return decideApproval(
    bench.db,
    {
      organizationId: bench.orgA,
      userId: bench.userA,
      approvalId,
      decision: 'approve',
      expectedPayloadHash: row.payloadHash,
      expectedVersion: row.version,
      reason: null,
      now: bench.clock.now(),
    },
    async () => undefined,
  );
}

/** Proposta e consenso: l'azione pronta a partire con il suo `approvalId`. */
async function approved(gw: ToolGateway, action = email()) {
  const requested = expectStatus(await gw.execute(bench.orgA, action), 'APPROVAL_REQUIRED');
  await approve(requested.approvalId);
  return { ...action, approvalId: requested.approvalId };
}

const ledgerRows = (logicalActionId: string) =>
  bench.db.select().from(ledger).where(and(eq(ledger.organizationId, bench.orgA), eq(ledger.logicalActionId, logicalActionId)));

describe('consenso prima dell’invio', () => {
  it('T01: invio senza consenso ⇒ richiesta di consenso, nessuna riga nel registro, nessuna email', async () => {
    const { fake, gw } = setup();
    const action = email();
    expectStatus(await gw.execute(bench.orgA, action), 'APPROVAL_REQUIRED');
    // un consenso inventato (di un'altra azione) non apre la strada
    expect((await gw.execute(bench.orgA, { ...action, approvalId: '00000000-0000-4000-8000-000000000000' })).status).toBe('DENIED');
    expect(await ledgerRows(action.logicalActionId)).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
  });

  it('capability mancante (agente cfo senza concessione) ⇒ negata, nessuna richiesta di consenso', async () => {
    const { fake, gw } = setup();
    const action = email({ agentKey: 'cfo' });
    const denied = expectStatus(await gw.execute(bench.orgA, action), 'DENIED');
    expect(denied.decision.ruleCode).toBe('CAPABILITY_MISSING');
    const rows = await bench.db.select().from(approvals).where(eq(approvals.logicalActionId, action.logicalActionId));
    expect(rows).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
  });

  it('T07: stessa azione logica con un testo diverso ⇒ conflitto, nessuna nuova richiesta', async () => {
    const { gw } = setup();
    const action = email();
    expectStatus(await gw.execute(bench.orgA, action), 'APPROVAL_REQUIRED');
    const changed = { ...action, payload: { ...action.payload, body: 'Testo cambiato' } };
    expectStatus(await gw.execute(bench.orgA, changed), 'APPROVAL_CONFLICT');
  });
});

describe('proposta dentro la transazione del chiamante', () => {
  it('richiesta di consenso e audit nascono e si annullano con la transazione', async () => {
    const action = email();
    const result = await bench.db.transaction(async (tx) => proposeApprovalAction(tx, bench.orgA, action, bench.clock.now()));
    expect(result.status).toBe('APPROVAL_REQUIRED');
    const rolledBack = email();
    await expect(
      bench.db.transaction(async (tx) => {
        await proposeApprovalAction(tx, bench.orgA, rolledBack, bench.clock.now());
        throw new Error('annulla');
      }),
    ).rejects.toThrow('annulla');
    expect(await bench.db.select().from(approvals).where(eq(approvals.logicalActionId, rolledBack.logicalActionId))).toHaveLength(0);
    expect(await bench.db.select().from(auditEvents).where(eq(auditEvents.logicalActionId, rolledBack.logicalActionId))).toHaveLength(0);
  });

  it('capability mancante ⇒ DENIED con l’audit della decisione; un’azione non L2 o con consenso non è una proposta', async () => {
    const action = email({ agentKey: 'cfo' });
    const result = await bench.db.transaction(async (tx) => proposeApprovalAction(tx, bench.orgA, action, bench.clock.now()));
    expect(result).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'CAPABILITY_MISSING' } });
    const audit = await bench.db.select().from(auditEvents).where(eq(auditEvents.logicalActionId, action.logicalActionId));
    expect(audit.map((a) => [a.kind, a.outcome])).toEqual([['governor_decision', 'DENY']]);
    await expect(
      bench.db.transaction((tx) => proposeApprovalAction(tx, bench.orgA, { ...email(), approvalId: '00000000-0000-4000-8000-000000000000' }, bench.clock.now())),
    ).rejects.toMatchObject({ code: 'PROPOSAL_INVALID' });
  });
});

describe('invio dopo il consenso', () => {
  it('invia una volta; T04: la riconsegna (anche da due worker insieme) non invia di nuovo', async () => {
    const { fake, gw } = setup();
    const action = await approved(gw);
    const results = await Promise.all([gw.execute(bench.orgA, action), gw.execute(bench.orgA, action)]);
    const completed = results.filter((r) => r.status === 'COMPLETED');
    expect(completed.length).toBeGreaterThanOrEqual(1);
    for (const r of results) expect(['COMPLETED', 'IN_PROGRESS']).toContain(r.status);
    const again = expectStatus(await gw.execute(bench.orgA, action), 'COMPLETED');
    expect(again.replayed).toBe(true);
    expect(fake.sent).toHaveLength(1);
    expect(again.remoteOperationId).toBe(fake.sent[0]?.id);
    const [row] = await ledgerRows(action.logicalActionId);
    expect(row?.status).toBe('COMPLETED');
    expect((await approvalRow(action.approvalId as string)).status).toBe('CONSUMED');
    // nessun token, segreto o testo dell'email nel registro e nell'audit
    const audit = await bench.db.select().from(auditEvents).where(eq(auditEvents.logicalActionId, action.logicalActionId));
    const stored = JSON.stringify([row?.result, row?.lastError, audit]);
    for (const secret of [...fake.accessTokens, SEND.refreshToken, CREDENTIALS.clientSecret, 'ecco la proposta']) {
      expect(stored).not.toContain(secret);
    }
  });

  it('destinatario tolto dall’anagrafica dopo il consenso ⇒ non parte, consenso non consumato, motivo nell’audit', async () => {
    const { fake, gw } = setup();
    registry.add('tolto@rossi.example');
    const action = await approved(gw, email({}, 'tolto@rossi.example'));
    registry.delete('tolto@rossi.example');
    const blocked = expectStatus(await gw.execute(bench.orgA, action), 'BLOCKED');
    expect(blocked).toMatchObject({ code: 'RECIPIENT_NOT_IN_REGISTRY', reason: 'Indirizzo non più in anagrafica' });
    expect((await approvalRow(action.approvalId as string)).status).toBe('APPROVED');
    expect(await ledgerRows(action.logicalActionId)).toHaveLength(0);
    expect(fake.sent).toHaveLength(0);
    const audit = await bench.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.logicalActionId, action.logicalActionId))
      .orderBy(asc(auditEvents.createdAt));
    expect(audit.at(-1)?.details).toMatchObject({ status: 'PRECONDITION_FAILED', code: 'RECIPIENT_NOT_IN_REGISTRY' });
    // l'indirizzo torna: lo stesso consenso, ancora valido, porta all'invio
    registry.add('tolto@rossi.example');
    expectStatus(await gw.execute(bench.orgA, action), 'COMPLETED');
    expect(fake.sent).toHaveLength(1);
  });

  it('destinatario tolto tra la prenotazione e la chiamata ⇒ annullata prima dell’effetto, nessuna email', async () => {
    const { fake, gw } = setup();
    registry.add('ultimo@rossi.example');
    const action = await approved(gw, email({}, 'ultimo@rossi.example'));
    const before = preconditionCalls;
    const flaky: Precondition = async (tx, input) => {
      if (preconditionCalls - before >= 1) registry.delete('ultimo@rossi.example');
      return recipientCheck(tx, input);
    };
    const provider = new GmailSendProvider({ credentials: SEND, readCredentials: CREDENTIALS, fetch: fake.fetch, timeoutMs: 300 });
    const strict = new ToolGateway({
      db: bench.db,
      providers: [provider],
      executorId: 'worker-1',
      clock: bench.clock,
      leaseMs: 60_000,
      timeoutMs: 2_000,
      preconditions: { 'mail.message.send': flaky },
    });
    const cancelled = expectStatus(await strict.execute(bench.orgA, action), 'CANCELLED');
    expect(cancelled.reason).toContain('RECIPIENT_NOT_IN_REGISTRY');
    expect(fake.sent).toHaveLength(0);
  });

  it('limite di Gmail ⇒ FAILED con codice e attesa; nessun nuovo invio automatico', async () => {
    const { fake, gw } = setup();
    fake.script({ on: 'send', kind: 'status', status: 429, retryAfter: '90', body: { error: { code: 429, status: 'RESOURCE_EXHAUSTED' } } });
    const action = await approved(gw);
    const failed = expectStatus(await gw.execute(bench.orgA, action), 'FAILED');
    expect(failed).toMatchObject({ errorCode: 'RATE_LIMITED', retryAfterSeconds: 90, replayed: false });
    const again = expectStatus(await gw.execute(bench.orgA, action), 'FAILED');
    expect(again).toMatchObject({ errorCode: 'RATE_LIMITED', replayed: true });
    expect(fake.requestsTo('send')).toHaveLength(1);
    expect(fake.sent).toHaveLength(0);
  });
});

describe('richiesta mai partita (puntata 112)', () => {
  it('connessione mai aperta ⇒ FAILED con NOT_SENT, nessuna riga UNKNOWN, nessuna email; il consenso è usato come per ogni errore certo dopo la prenotazione', async () => {
    const { fake, gw } = setup();
    fake.script({ on: 'send', kind: 'not_sent', code: 'ENOTFOUND' });
    const action = await approved(gw);
    const failed = expectStatus(await gw.execute(bench.orgA, action), 'FAILED');
    expect(failed).toMatchObject({ errorCode: 'NOT_SENT', replayed: false });
    const [row] = await ledgerRows(action.logicalActionId);
    expect(row?.status).toBe('FAILED');
    expect(row?.lastError).toMatch(/^NOT_SENT: /);
    for (const secret of [SEND.refreshToken, CREDENTIALS.clientSecret, MAILBOX, 'host.invalid']) expect(row?.lastError).not.toContain(secret);
    // oggi il consenso si consuma alla prenotazione nel registro, quindi prima della chiamata: un errore certo lo lascia
    // CONSUMED, come per il limite di Gmail. Per riprovare serve una nuova email (nuova azione logica, nuovo consenso).
    expect((await approvalRow(action.approvalId as string)).status).toBe('CONSUMED');
    const again = expectStatus(await gw.execute(bench.orgA, action), 'FAILED');
    expect(again).toMatchObject({ errorCode: 'NOT_SENT', replayed: true });
    expect(fake.requestsTo('send')).toHaveLength(1);
    expect(fake.sent).toHaveLength(0);
  });

  it('rete senza una causa certa ⇒ UNKNOWN come prima', async () => {
    const { fake, gw } = setup();
    fake.script({ on: 'send', kind: 'network' });
    const action = await approved(gw);
    expectStatus(await gw.execute(bench.orgA, action), 'UNKNOWN');
  });
});

describe('esiti incerti', () => {
  it('T05: risposta persa dopo l’invio ⇒ UNKNOWN, la riconsegna non reinvia; la verifica la ritrova per contrassegno', async () => {
    const { fake, gw } = setup();
    fake.script({ on: 'send', kind: 'lost', after: 'network' });
    const action = await approved(gw);
    const unknown = expectStatus(await gw.execute(bench.orgA, action), 'UNKNOWN');
    expectStatus(await gw.execute(bench.orgA, action), 'UNKNOWN');
    expect(fake.sent).toHaveLength(1);
    expect(fake.requestsTo('send')).toHaveLength(1);
    // come Gmail vero: Message-ID assegnato da Gmail, contrassegno conservato
    const sent = fake.sent[0];
    expect(sent?.headers['message-id']).toMatch(/@mail\.gmail\.com>$/);
    const [before] = await ledgerRows(action.logicalActionId);
    const reconciled = await gw.reconcile(bench.orgA, unknown.ledgerId);
    expect(reconciled).toMatchObject({
      status: 'COMPLETED',
      evidence: { verification: 'found', method: 'recipient_scan', gmailId: sent?.id, messageId: sent?.headers['message-id'] },
    });
    const [row] = await ledgerRows(action.logicalActionId);
    expect(row).toMatchObject({ status: 'COMPLETED', remoteOperationId: sent?.id });
    expect(row?.result).toEqual({
      gmailId: sent?.id,
      threadId: sent?.threadId,
      labelIds: ['SENT'],
      marker: sent?.headers['x-iconweave-action'],
      assignedMessageId: sent?.headers['message-id'],
    });
    // finestra dalla prenotazione nel registro (un'ora prima), non dall'orologio di prova
    const window = (row?.reconciliationEvidence as { window?: { from?: string; reservedAtKnown?: boolean } }).window;
    expect(window?.reservedAtKnown).toBe(true);
    expect(Date.parse(window?.from ?? '')).toBe(new Date(before?.createdAt ?? '').getTime() - 3_600_000);
    expect(fake.requestsTo('list').some((r) => (r.url.searchParams.get('q') ?? '').startsWith('rfc822msgid:'))).toBe(false);
    // nessun reinvio dopo la riconciliazione
    expectStatus(await gw.execute(bench.orgA, action), 'COMPLETED');
    expect(fake.sent).toHaveLength(1);
    expect(fake.requestsTo('send')).toHaveLength(1);
  });

  it('T05 con due email allo stesso destinatario: il contrassegno ritrova quella giusta', async () => {
    const { fake, gw } = setup();
    const done = await approved(gw);
    expectStatus(await gw.execute(bench.orgA, done), 'COMPLETED');
    fake.script({ on: 'send', kind: 'lost', after: 'server_error' });
    const action = await approved(gw);
    const unknown = expectStatus(await gw.execute(bench.orgA, action), 'UNKNOWN');
    expect(await gw.reconcile(bench.orgA, unknown.ledgerId)).toMatchObject({
      status: 'COMPLETED',
      evidence: { verification: 'found', method: 'recipient_scan', gmailId: fake.sent[1]?.id },
    });
    expect(fake.sent).toHaveLength(2);
  });

  it('T06: timeout senza traccia in Posta inviata ⇒ resta incerta (mai «non avvenuta»); senza lettura ⇒ verifica non disponibile', async () => {
    const { fake, gw } = setup();
    fake.script({ on: 'send', kind: 'hang' });
    const action = await approved(gw);
    const unknown = expectStatus(await gw.execute(bench.orgA, action), 'UNKNOWN');
    expect(fake.sent).toHaveLength(0);
    expect(await gw.reconcile(bench.orgA, unknown.ledgerId)).toMatchObject({ status: 'UNKNOWN', evidence: { verification: 'inconclusive' } });

    const blind = setup({ read: false });
    blind.fake.script({ on: 'send', kind: 'lost', after: 'hang' });
    const other = await approved(blind.gw);
    const uncertain = expectStatus(await blind.gw.execute(bench.orgA, other), 'UNKNOWN');
    expect(await blind.gw.reconcile(bench.orgA, uncertain.ledgerId)).toMatchObject({
      status: 'VERIFICATION_UNSUPPORTED',
      evidence: { verification: 'unsupported' },
    });
    expect(blind.fake.sent).toHaveLength(1);
  });

  it('T16: arresto di emergenza durante la chiamata ⇒ esito incerto, nessuna nuova azione, la verifica resta ammessa', async () => {
    const { fake, gw } = setup({
      fetch: (service) => async (input, init) => {
        if (String(input).includes('/messages/send')) {
          await setEmergencyStop(bench.db, { organizationId: bench.orgA, userId: bench.userA, active: true, reason: 'Prova T16', now: bench.clock.now() });
          await service.fetch(input, init);
          throw new TypeError('fetch failed');
        }
        return service.fetch(input, init);
      },
    });
    const action = await approved(gw);
    const unknown = expectStatus(await gw.execute(bench.orgA, action), 'UNKNOWN');
    // con l'arresto attivo il Governor nega anche la richiesta di un nuovo consenso
    expect(expectStatus(await gw.execute(bench.orgA, email()), 'DENIED').decision.ruleCode).toBe('EMERGENCY_STOP');
    expect(await gw.reconcile(bench.orgA, unknown.ledgerId)).toMatchObject({ status: 'COMPLETED', evidence: { verification: 'found' } });
    expect(fake.sent).toHaveLength(1);
    await setEmergencyStop(bench.db, { organizationId: bench.orgA, userId: bench.userA, active: false, reason: 'Fine prova', now: bench.clock.now() });
  });
});
