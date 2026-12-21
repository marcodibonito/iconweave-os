import { randomUUID } from 'node:crypto';
import type {
  ApprovalDetailResponse,
  BankAccountResponse,
  BankCoverageResponse,
  BankTransactionListResponse,
  ErrorResponse,
  OutboundEmailDetailResponse,
  PaymentMatchResponse,
  PaymentReminderCandidatesResponse,
  PaymentReminderPrepareResponse,
  PaymentReminderPreviewResponse,
  ReminderTemplateResponse,
} from '@iconweave/contracts';
import { MAIL_RESOURCE } from '@iconweave/contracts';
import { DEFAULT_PAYMENT_REMINDER_TEMPLATE } from '@iconweave/core';
import { checkOutboundEmailSend, sql } from '@iconweave/database';
import { approvedActionRequest, changePolicy, currentPolicy, GmailSendProvider, ToolGateway } from '@iconweave/integrations';
import { camt053Xml, FakeGmail, FIXTURE_IBANS, presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, startHarness } from '../testing/crm-harness.js';

// Estratti conto vecchi e solleciti (puntata 104), via HTTP su PostgreSQL reale: fino a che giorno si vede la banca, e una
// rata con un abbinamento confermato che non si sollecita, né alla preparazione né all'invio. Oggi è il 13/11/2026.

let h: Harness;
let api: Api;
let alfa: string;
let mainAccount: string;
/** 100,00 € che scade il 14/10; 40,00 € che scade il 5/11, dopo la fine dell'estratto. */
let first: string;
let second: string;
const movements = new Map<string, string>();

const one = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T> => (await h.db.execute<T>(query))[0] as T;

async function rate(number: string, due: string, amount: string): Promise<string> {
  const { id: invoiceId } = await one<{ id: string }>(sql`insert into invoices (organization_id, direction, document_type, fic_document_id, number,
      issue_date, client_id, net_amount, vat_amount, total_amount, source_hash)
    values (${h.organizationA}, 'issued', 'invoice', ${randomUUID()}, ${number}, '2026-10-01', ${alfa}, ${amount}, 0, ${amount}, 'h') returning id`);
  return (await one<{ id: string }>(sql`insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, source_hash)
    values (${h.organizationA}, ${invoiceId}, ${randomUUID()}, ${due}, ${amount}, 'not_paid', 'h') returning id`)).id;
}

const coverage = async (session?: string) => (await api<BankCoverageResponse>('/bank-accounts/coverage', session ? { session } : {})).body;
const candidates = async () => (await api<PaymentReminderCandidatesResponse>('/payment-reminders/candidates')).body;
const alfaRow = async () => (await candidates()).items.find((item) => item.clientId === alfa);
const match = async (movement: string, installment: string, amount: string) => {
  const reply = await api<PaymentMatchResponse>('/payment-matches', {
    body: { allocations: [{ bankTransactionId: movements.get(movement), invoicePaymentId: installment, amount }] },
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body.id;
};
const unmatch = async (id: string) => expect((await api(`/payment-matches/${id}/cancel`, { body: { reason: 'Prova' } })).status).toBeLessThan(300);

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  alfa = (await one<{ id: string }>(sql`insert into clients (organization_id, kind, name, email)
    values (${h.organizationA}, 'company', 'Alfa Servizi Srl', 'conti@alfa.example') returning id`)).id;
  first = await rate('10/2026', '2026-10-14', '100.00');
  second = await rate('11/2026', '2026-11-05', '40.00');
});

afterAll(async () => {
  await h?.close();
});

describe('fino a che giorno si vede la banca', () => {
  it('nessun conto; poi un conto mai caricato; un conto disattivato non conta', async () => {
    expect(await coverage()).toEqual({ today: '2026-11-13', staleDays: 30, accounts: [] });
    expect(await alfaRow()).toMatchObject({ bankCoverage: { state: 'no_account' }, possiblePayments: 0 });
    const main = (await api<BankAccountResponse>('/bank-accounts', { body: { name: 'Conto principale', iban: FIXTURE_IBANS.it } })).body;
    mainAccount = main.id;
    await api('/bank-accounts', { body: { name: 'Conto chiuso', iban: FIXTURE_IBANS.de, active: false } });
    expect((await coverage()).accounts).toEqual([{ id: main.id, name: 'Conto principale', kind: 'bank', state: 'never', coveredUntil: null, days: null }]);
    expect((await alfaRow())?.bankCoverage).toEqual({ state: 'not_covered', dueDate: '2026-10-14', coveredUntil: null, stale: false });
  });

  it('dopo l’estratto di ottobre: ultimo giorno, scadenza non coperta ed entrata che potrebbe pagare', async () => {
    const entry = (amount: string, remittance: string) => ({ amount, remittance: [remittance], counterpartyName: 'Alfa Servizi', accountServicerRef: remittance });
    const upload = await fetch(`${h.baseUrl}/api/v1/bank-statements`, {
      method: 'POST',
      headers: { 'content-type': 'application/xml', cookie: `iw_session=${h.sessionA}`, 'x-file-name': 'ottobre.xml' },
      body: camt053Xml({ statements: [{ iban: FIXTURE_IBANS.it, opening: '0.00', closing: '190.00', entries: [entry('40.00', 'uguale'), entry('150.00', 'acconto')] }] }),
    });
    expect(upload.status).toBe(201);
    for (const row of (await api<BankTransactionListResponse>('/bank-transactions')).body.items) movements.set(row.remittance as string, row.id);
    const body = await coverage();
    expect(body.accounts).toEqual([{ id: mainAccount, name: 'Conto principale', kind: 'bank', state: 'fresh', coveredUntil: '2026-10-31', days: 13 }]);
    expect(JSON.stringify(body)).not.toMatch(/IT60|190/);
    const list = await candidates();
    expect(list).toMatchObject({ possiblePaymentsIncomplete: false, excluded: { matchedAtBankInstallments: 0 } });
    expect(await alfaRow()).toMatchObject({
      overdueTotal: '140.00',
      installmentCount: 2,
      bankCoverage: { state: 'not_covered', dueDate: '2026-11-05' },
      possiblePayments: 1,
    });
  });

  it('più di 30 giorni dopo l’estratto è vecchio; un’altra azienda non vede i conti; senza sessione ⇒ 401', async () => {
    await h.setNow('2026-12-01T08:00:00.000Z');
    expect((await coverage()).accounts[0]).toMatchObject({ state: 'stale', days: 31 });
    await h.resetNow();
    expect((await coverage(h.sessionB)).accounts).toEqual([]);
    expect((await api('/bank-accounts/coverage', { session: null })).status).toBe(401);
  });
});

describe('rata già abbinata a un movimento della banca', () => {
  beforeAll(async () => {
    const { version } = await currentPolicy(h.db, h.organizationA);
    await changePolicy(h.db, {
      organizationId: h.organizationA,
      actor: { kind: 'owner', userId: h.userA },
      expectedVersion: version,
      command: {
        kind: 'grant',
        capability: { agentKey: 'cfo', operationType: 'mail.message.send', maxLevel: 'L2', allowedResources: [MAIL_RESOURCE], allowedRecipients: null, maxCostCentsPerAction: 0, expiresAt: null },
      },
      reason: 'Prova',
      evidence: 'Banco di prova',
      now: new Date(NOW),
    });
    const { subject, body } = DEFAULT_PAYMENT_REMINDER_TEMPLATE;
    expect((await api<ReminderTemplateResponse>('/mail/templates/payment-reminder', { method: 'PUT', body: { expectedVersion: 0, subject, body } })).status).toBe(200);
    expect((await api('/mail/templates/payment-reminder/confirm', { body: { expectedVersion: 1 } })).status).toBeLessThan(300);
  });

  const prepare = async () => (await api<PaymentReminderPrepareResponse>('/payment-reminders', { body: { clientIds: [alfa] } })).body.results[0];

  it('abbinata in parte ⇒ fuori da elenco, totale, anteprima e sollecito; annullato l’abbinamento ⇒ torna', async () => {
    const id = await match('acconto', first, '30.00');
    expect((await candidates()).excluded).toEqual({ otherCurrencyInstallments: 0, missingDocumentInstallments: 0, matchedAtBankInstallments: 1 });
    expect(await alfaRow()).toMatchObject({ overdueTotal: '40.00', installmentCount: 1, invoiceCount: 1, oldestDueDate: '2026-11-05' });
    const preview = (await api<PaymentReminderPreviewResponse>('/payment-reminders/preview', { body: { clientId: alfa } })).body;
    expect(preview.items.map((item) => item.installmentId)).toEqual([second]);
    expect(preview.totalAmount).toBe('40.00');
    expect(preview.body).not.toContain('n. 10/2026');
    const created = await prepare();
    expect(created).toMatchObject({ outcome: 'created', email: { reminder: { totalAmount: '40.00', installmentCount: 1 } } });
    const detail = (await api<OutboundEmailDetailResponse>(`/outbound-emails/${created?.email?.id}`)).body;
    expect(detail.items.map((item) => item.installmentId)).toEqual([second]);
    expect(detail.body).not.toContain('n. 10/2026');
    await decide(created?.email?.approvalId as string, 'reject');
    await unmatch(id);
    expect((await candidates()).excluded.matchedAtBankInstallments).toBe(0);
    expect(await alfaRow()).toMatchObject({ overdueTotal: '140.00', installmentCount: 2 });
  });

  it('tutte abbinate ⇒ il cliente non è candidato e il sollecito non si prepara', async () => {
    const ids = [await match('acconto', first, '100.00'), await match('uguale', second, '40.00')];
    expect(await alfaRow()).toBeUndefined();
    expect((await api<ErrorResponse>('/payment-reminders/preview', { body: { clientId: alfa } })).body).toMatchObject({
      code: 'NOTHING_OVERDUE',
      message: expect.stringContaining('abbinate a un movimento'),
    });
    expect(await prepare()).toMatchObject({ outcome: 'nothing_overdue', email: null });
    for (const id of ids) await unmatch(id);
  });

  it('abbinata dopo il consenso ⇒ non parte e il consenso resta dato; tra prenotazione e chiamata ⇒ annullata senza invio', async () => {
    const credentials = { clientId: 'c-FINTO', clientSecret: 's-FINTO', refreshToken: 'lettura-FINTO', mailbox: 'casella@ideaware.example' };
    const fake = new FakeGmail({ ...credentials, sendRefreshToken: 'invio-FINTO' });
    let beforeCheck: (check: number) => Promise<void> = async () => undefined;
    let checks = 0;
    const gateway = new ToolGateway({
      db: h.db,
      providers: [new GmailSendProvider({ credentials: { ...credentials, refreshToken: 'invio-FINTO' }, readCredentials: credentials, fetch: fake.fetch, timeoutMs: 300 })],
      executorId: 'worker-prova',
      clock: { now: () => new Date(NOW) },
      timeoutMs: 2_000,
      preconditions: {
        'mail.message.send': async (tx, input) => {
          checks += 1;
          await beforeCheck(checks);
          return checkOutboundEmailSend(tx, input.organizationId, input.logicalActionId, input.payload);
        },
      },
    });
    const run = async (approvalId: string) => {
      const action = await approvedActionRequest(h.db, h.organizationA, approvalId);
      if (!action) throw new Error('azione non trovata');
      return gateway.execute(h.organizationA, action);
    };
    const email = (await prepare())?.email;
    const approvalId = email?.approvalId as string;
    await decide(approvalId, 'approve');

    const id = await match('acconto', first, '1.00');
    expect((await run(approvalId)).status).toBe('BLOCKED');
    const blocked = (await api<OutboundEmailDetailResponse>(`/outbound-emails/${email?.id}`)).body;
    expect(blocked).toMatchObject({ approvalStatus: 'APPROVED', ledgerId: null });
    expect(blocked.state).toMatchObject({ code: 'approved_not_sent', reason: { code: 'REMINDER_INSTALLMENTS_MATCHED_AT_BANK' } });
    await unmatch(id);

    checks = 0;
    beforeCheck = async (check) => {
      if (check === 2) await match('acconto', first, '1.00');
    };
    expect((await run(approvalId)).status).toBe('CANCELLED');
    expect(checks).toBe(2);
    expect(fake.sent).toHaveLength(0);
  });
});

async function decide(approvalId: string, decision: 'approve' | 'reject') {
  await presentIfQueuedForTests(h.db, approvalId);
  const current = (await api<ApprovalDetailResponse>(`/approvals/${approvalId}`)).body;
  const reply = await api(`/approvals/${approvalId}/decision`, {
    body: { decision, expectedPayloadHash: current.payloadHash, expectedVersion: current.version, ...(decision === 'reject' ? { reason: 'Prova' } : {}) },
  });
  expect(reply.status).toBeLessThan(300);
}
