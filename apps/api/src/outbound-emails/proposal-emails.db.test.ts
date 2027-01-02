import type {
  ApprovalDetailResponse,
  ErrorResponse,
  ListResponse,
  OpportunityDetailResponse,
  OutboundEmailCreateResponse,
  OutboundEmailDetailResponse,
  OutboundEmailResponse,
  OutboundRecipientsResponse,
  ProposalEmailPreviewResponse,
  ProposalResponse,
} from '@iconweave/contracts';
import { MAIL_RESOURCE } from '@iconweave/contracts';
import { createHash } from 'node:crypto';
import { composeProposalEmail } from '@iconweave/core';
import { checkOutboundEmailSend, loadOutboundSendAttachments, readProposalForEmail, sql } from '@iconweave/database';
import { approvedActionRequest, changePolicy, currentPolicy, extractPdfText, GmailSendProvider, ToolGateway } from '@iconweave/integrations';
import { FakeGmail, presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Invio di una versione dell'offerta con il consenso (puntata 37), via HTTP su PostgreSQL reale con il Governor vero:
// destinatari solo della trattativa, testo composto dall'API dalla versione (il client manda versione e destinatario),
// consenso L2 sul testo esatto, versione in attesa e poi inviata o di nuovo in bozza secondo il consenso e il registro.
// Catalogo della baseline (sezione 27): T01 (senza consenso nulla parte), T02 (rifiutata o revocata ⇒ non parte,
// versione in bozza), T03 (contenuto fermo: una versione in attesa non cambia), più capability mancante, blocchi del
// contenuto, condizione fallita prima dell'invio, isolamento tra aziende.

let h: Harness;
let api: Api;
let clientId: string;
let leadId: string;
let opportunityId: string;
let supplierId: string;

async function one<T extends Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T> {
  const rows = await h.db.execute<T>(query);
  return rows[0] as T;
}

async function grant(organizationId: string, userId: string) {
  const { version } = await currentPolicy(h.db, organizationId);
  await changePolicy(h.db, {
    organizationId,
    actor: { kind: 'owner', userId },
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
    now: new Date(NOW),
  });
}

async function newOpportunity(): Promise<string> {
  return (await one<{ id: string }>(sql`insert into opportunities (organization_id, client_id, lead_id, title, stage)
    values (${h.organizationA}, ${clientId}, ${leadId}, 'Sito vetrina', 'open') returning id`)).id;
}

const content = (fields: Record<string, unknown> = {}) => ({
  subject: 'Offerta per il sito',
  body: 'Buongiorno,\nle inviamo la nostra proposta.\n\nIl team commerciale',
  // Lontana nel futuro: la condizione d'invio confronta la validità con l'ora del database, non con l'orologio della prova.
  validUntil: '2099-12-31',
  items: [
    { description: 'Sito vetrina', quantity: '1', unit: 'forfait', unitAmount: '1500', kind: 'work', vatRate: '22' },
    { code: 'ASS', description: 'Assistenza', quantity: '2.5', unit: 'ora', unitAmount: '60', kind: 'work', vatRate: '22' },
  ],
  ...fields,
});

async function version(opportunity = opportunityId, fields: Record<string, unknown> = {}): Promise<ProposalResponse> {
  const reply = await api<ProposalResponse>(`/opportunities/${opportunity}/proposals`, { body: content(fields) });
  if (reply.status !== 201) throw new Error(`versione non creata: ${JSON.stringify(reply.body)}`);
  return reply.body;
}

const proposalOf = async (opportunity: string, id: string) =>
  (await api<OpportunityDetailResponse>(`/opportunities/${opportunity}`)).body.proposals.find((p) => p.id === id) as ProposalResponse;

const prepare = (proposalId: string, to = 'amm@rossi.example', session?: string) =>
  api<OutboundEmailCreateResponse & ErrorResponse>('/outbound-emails/proposal', { body: { proposalId, to }, ...(session ? { session } : {}) });

async function decide(approvalId: string, decision: 'approve' | 'reject') {
  await presentIfQueuedForTests(h.db, approvalId); // fuori dal tetto giornaliero, che qui non si prova
  const current = (await api<ApprovalDetailResponse>(`/approvals/${approvalId}`)).body;
  return api<ApprovalDetailResponse>(`/approvals/${approvalId}/decision`, {
    body: { decision, expectedPayloadHash: current.payloadHash, expectedVersion: current.version, ...(decision === 'reject' ? { reason: 'Non ora' } : {}) },
  });
}

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  clientId = (await one<{ id: string }>(sql`insert into clients (organization_id, kind, name, email)
    values (${h.organizationA}, 'company', 'Rossi S.r.l.', 'Amm@Rossi.example') returning id`)).id;
  await h.db.execute(sql`insert into client_contacts (organization_id, client_id, full_name, role, email, is_primary)
    values (${h.organizationA}, ${clientId}, 'Mario Rossi', 'Titolare', 'mario@rossi.example', true)`);
  await h.db.execute(sql`insert into client_contacts (organization_id, client_id, full_name, email)
    values (${h.organizationA}, ${clientId}, 'Senza indirizzo', null)`);
  leadId = (await one<{ id: string }>(sql`insert into leads (organization_id, source, received_at, legal_basis, contact_name, email)
    values (${h.organizationA}, 'manual', now(), 'prova', 'Lucia Verdi', 'lucia@rossi.example') returning id`)).id;
  supplierId = (await one<{ id: string }>(sql`insert into suppliers (organization_id, kind, name, email)
    values (${h.organizationA}, 'supplier', 'Fornitore', 'conti@fornitore.example') returning id`)).id;
  opportunityId = await newOpportunity();
});

afterAll(async () => {
  await h?.close();
});

describe('destinatari e anteprima', () => {
  it('indirizzi della trattativa: cliente, referenti e lead; senza indirizzo a parte', async () => {
    const reply = await api<OutboundRecipientsResponse>(`/outbound-emails/recipients?opportunityId=${opportunityId}`);
    expect(reply.status).toBe(200);
    expect(reply.body.options.map((o) => [o.counterpartyKind, o.address])).toEqual([
      ['client', 'amm@rossi.example'],
      ['client_contact', 'mario@rossi.example'],
      ['lead', 'lucia@rossi.example'],
    ]);
    expect(reply.body.withoutAddress.map((o) => o.label)).toEqual(['Senza indirizzo']);
    expect((await api(`/outbound-emails/recipients?opportunityId=${missingId()}`)).status).toBe(404);
    expect((await api(`/outbound-emails/recipients?opportunityId=${opportunityId}&clientId=${clientId}`)).status).toBe(400);
  });

  it('anteprima: oggetto e testo esatti composti dal codice, nessun blocco; destinatario estraneo ⇒ blocco', async () => {
    const proposal = await version();
    const reply = await api<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', { body: { proposalId: proposal.id } });
    expect(reply.status).toBe(200);
    const loaded = await readProposalForEmail(h.db, h.organizationA, proposal.id);
    const expected = composeProposalEmail(loaded!.content, '2026-11-13');
    expect(expected.ok).toBe(true);
    if (!expected.ok) return;
    expect(reply.body).toMatchObject({ subject: expected.subject, body: expected.body, contentHash: expected.contentHash, blockers: [], to: null });
    expect(reply.body.body).toContain('2. ASS · Assistenza: 2,5 ore × 60,00 EUR = 150,00 EUR');
    expect(reply.body.body).toContain('Imponibile: 1.650,00 EUR');
    expect(reply.body.body).toContain('IVA 22% su 1.650,00 EUR: 363,00 EUR');
    expect(reply.body.body).toContain('Totale: 2.013,00 EUR');
    expect(reply.body.body).toContain('Offerta valida fino al 31/12/2099.');
    // Senza segnaposto la firma breve resta in fondo, dopo le voci.
    expect(reply.body.body?.endsWith('Offerta valida fino al 31/12/2099.\n\nIl team commerciale')).toBe(true);
    const stranger = await api<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', {
      body: { proposalId: proposal.id, to: 'conti@fornitore.example' },
    });
    expect(stranger.body.blockers.map((b) => [b.code, b.field])).toEqual([['RECIPIENT_NOT_ALLOWED', 'to']]);
    expect((await api('/outbound-emails/proposal-preview', { body: { proposalId: missingId() } })).status).toBe(404);
  });

  it('versione senza contenuto o con la validità passata ⇒ blocchi con il campo', async () => {
    const empty = (await api<ProposalResponse>(`/opportunities/${opportunityId}/proposals`, { body: { amount: '100' } })).body;
    const reply = await api<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', { body: { proposalId: empty.id } });
    expect(reply.body).toMatchObject({ subject: null, body: null });
    expect(reply.body.blockers.map((b) => b.code)).toEqual(['SUBJECT_MISSING', 'BODY_MISSING', 'ITEMS_MISSING']);
    const old = await version(opportunityId, { validUntil: '2026-11-12' });
    const expired = await api<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', { body: { proposalId: old.id } });
    expect(expired.body.blockers.map((b) => [b.code, b.field])).toEqual([['VALIDITY_EXPIRED', 'validUntil']]);
  });
});

describe('segnaposto {{voci}}', () => {
  it('anteprima: il blocco al posto del segnaposto, la firma dopo', async () => {
    const proposal = await version(opportunityId, { body: 'Buongiorno,\necco la proposta.\n{{voci}}\nResto a disposizione.\nIl team commerciale' });
    const reply = await api<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', { body: { proposalId: proposal.id } });
    expect(reply.body.blockers).toEqual([]);
    expect(reply.body.body).not.toContain('{{voci}}');
    expect(reply.body.body?.startsWith('Buongiorno,\necco la proposta.\n\nOfferta n. ')).toBe(true);
    expect(reply.body.body?.endsWith('Offerta valida fino al 31/12/2099.\n\nResto a disposizione.\nIl team commerciale')).toBe(true);
  });

  it('segnaposto ripetuto o non da solo ⇒ blocco in anteprima e 422 PROPOSAL_NOT_SENDABLE sul testo', async () => {
    const twice = await version(opportunityId, { body: 'Buongiorno,\n{{voci}}\n\n{{voci}}\nIl team commerciale' });
    const preview = await api<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', { body: { proposalId: twice.id } });
    expect(preview.body).toMatchObject({ subject: null, body: null });
    expect(preview.body.blockers.map((b) => [b.code, b.field])).toEqual([['ITEMS_PLACEHOLDER_REPEATED', 'body']]);
    const reply = await prepare(twice.id);
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'PROPOSAL_NOT_SENDABLE', field: 'body' });
    expect(reply.body.message).toContain('{{voci}}');
    const inline = await version(opportunityId, { body: 'Buongiorno, ecco le voci: {{voci}}\n\nIl team commerciale' });
    expect((await prepare(inline.id)).body).toMatchObject({ code: 'PROPOSAL_NOT_SENDABLE', field: 'body' });
    expect((await proposalOf(opportunityId, inline.id)).status).toBe('draft');
  });
});

describe('preparazione', () => {
  it('senza la capability del cmo ⇒ 422 OUTBOUND_EMAIL_DENIED; versione in bozza, nessuna email', async () => {
    const proposal = await version();
    const reply = await prepare(proposal.id);
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'OUTBOUND_EMAIL_DENIED', ruleCode: 'CAPABILITY_MISSING' });
    expect((await proposalOf(opportunityId, proposal.id)).status).toBe('draft');
    expect((await one<{ n: number }>(sql`select count(*)::int as n from outbound_emails where proposal_id = ${proposal.id}`)).n).toBe(0);
    await grant(h.organizationA, h.userA);
  });

  it('T01: nasce l’email con il consenso sul testo composto; versione in attesa; nulla nel registro', async () => {
    const proposal = await version();
    const preview = (await api<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', { body: { proposalId: proposal.id } })).body;
    const reply = await prepare(proposal.id, ' Mario@Rossi.example ');
    expect(reply.status).toBe(201);
    expect(reply.body.email).toMatchObject({
      origin: 'proposal',
      agentKey: 'cmo',
      to: 'mario@rossi.example',
      subject: preview.subject,
      body: preview.body,
      counterparty: { kind: 'client_contact', clientId },
      proposal: { proposalId: proposal.id, opportunityId, version: proposal.version, opportunityTitle: 'Sito vetrina', proposalStatus: 'pending_approval', current: true },
      state: { code: 'awaiting_approval' },
      ledgerId: null,
    });
    const approval = (await api<ApprovalDetailResponse>(`/approvals/${reply.body.approvalId}`)).body;
    const attachment = { filename: preview.attachment?.filename, contentType: 'application/pdf', sizeBytes: preview.attachment?.sizeBytes, sha256: preview.attachment?.sha256 };
    expect(approval.payload).toEqual({ mailbox: MAIL_RESOURCE, to: ['mario@rossi.example'], subject: preview.subject, body: preview.body, attachments: [attachment] });
    expect(approval.attachments).toEqual([attachment]);
    expect(reply.body.email.attachment).toEqual(attachment);
    const after = await proposalOf(opportunityId, proposal.id);
    expect(after).toMatchObject({ status: 'pending_approval', approvalRequestId: reply.body.approvalId });
  });

  it('una sola email in attesa per versione (409); niente invio a mano mentre aspetta', async () => {
    const proposal = await version();
    expect((await prepare(proposal.id)).status).toBe(201);
    const again = await prepare(proposal.id, 'lucia@rossi.example');
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'PROPOSAL_SEND_PENDING', field: 'proposalId' });
    const manual = await api<ErrorResponse>(`/opportunities/${opportunityId}/proposals/${proposal.id}/status`, {
      method: 'PATCH',
      body: { status: 'sent' },
    });
    expect(manual.status).toBe(409);
    expect((await proposalOf(opportunityId, proposal.id)).status).toBe('pending_approval');
  });

  it('destinatario fuori dalla trattativa ⇒ 422 sul campo to; contenuto mancante ⇒ 422 PROPOSAL_NOT_SENDABLE col campo', async () => {
    const proposal = await version();
    expect((await prepare(proposal.id, 'conti@fornitore.example')).body).toMatchObject({ code: 'RECIPIENT_NOT_ALLOWED', field: 'to' });
    expect((await prepare(proposal.id, 'nessuno@altrove.example')).body).toMatchObject({ code: 'RECIPIENT_NOT_ALLOWED', field: 'to' });
    const empty = (await api<ProposalResponse>(`/opportunities/${opportunityId}/proposals`, { body: { amount: '10', subject: 'Solo oggetto' } })).body;
    const reply = await prepare(empty.id);
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'PROPOSAL_NOT_SENDABLE', field: 'body' });
    expect((await prepare(missingId())).body).toMatchObject({ code: 'REFERENCE_INVALID', field: 'proposalId' });
    expect(supplierId).toBeTruthy();
  });

  it('trattativa chiusa o versione già inviata a mano ⇒ 422', async () => {
    const closed = await newOpportunity();
    const proposal = await version(closed);
    await api(`/opportunities/${closed}/close`, { body: { outcome: 'won' } });
    expect((await prepare(proposal.id)).body).toMatchObject({ code: 'PROPOSAL_NOT_SENDABLE', field: 'proposalId' });
    const manual = await version();
    await api(`/opportunities/${opportunityId}/proposals/${manual.id}/status`, { method: 'PATCH', body: { status: 'sent' } });
    expect((await prepare(manual.id)).body).toMatchObject({ code: 'PROPOSAL_NOT_SENDABLE', field: 'proposalId' });
  });

  it('T02: rifiutata ⇒ di nuovo bozza e nuova email possibile; revocata ⇒ bozza', async () => {
    const proposal = await version();
    const first = (await prepare(proposal.id)).body;
    expect((await decide(first.approvalId, 'reject')).status).toBe(200);
    expect(await proposalOf(opportunityId, proposal.id)).toMatchObject({ status: 'draft', approvalRequestId: null });
    const email = (await api<OutboundEmailDetailResponse>(`/outbound-emails/${first.email.id}`)).body;
    expect(email).toMatchObject({ state: { code: 'rejected' }, proposal: { proposalStatus: 'draft', current: false } });
    const second = (await prepare(proposal.id)).body;
    expect(second.approvalId).not.toBe(first.approvalId);
    await decide(second.approvalId, 'approve');
    const approval = (await api<ApprovalDetailResponse>(`/approvals/${second.approvalId}`)).body;
    expect(
      (await api(`/approvals/${second.approvalId}/revoke`, { body: { expectedVersion: approval.version, reason: 'Cambio idea' } })).status,
    ).toBe(200);
    expect((await proposalOf(opportunityId, proposal.id)).status).toBe('draft');
  });

  it('elenco: filtro per origine, trattativa e versione', async () => {
    const byOrigin = (await api<ListResponse<OutboundEmailResponse>>('/outbound-emails?origin=proposal')).body;
    expect(byOrigin.total).toBeGreaterThan(0);
    expect(byOrigin.items.every((item) => item.origin === 'proposal' && item.proposal?.opportunityId === opportunityId)).toBe(true);
    const byOpportunity = (await api<ListResponse<OutboundEmailResponse>>(`/outbound-emails?opportunityId=${opportunityId}`)).body;
    expect(byOpportunity.total).toBe(byOrigin.total);
    const proposalId = byOrigin.items[0]?.proposal?.proposalId as string;
    const byVersion = (await api<ListResponse<OutboundEmailResponse>>(`/outbound-emails?proposalId=${proposalId}`)).body;
    expect(byVersion.items.every((item) => item.proposal?.proposalId === proposalId)).toBe(true);
    expect((await api<ListResponse<OutboundEmailResponse>>('/outbound-emails?origin=manual')).body.total).toBe(0);
  });

  it('isolamento: un’altra azienda non vede né prepara le offerte di A', async () => {
    const proposal = await version();
    expect((await api('/outbound-emails/proposal-preview', { body: { proposalId: proposal.id }, session: h.sessionB })).status).toBe(404);
    await grant(h.organizationB, h.userB);
    expect((await prepare(proposal.id, 'amm@rossi.example', h.sessionB)).body).toMatchObject({ code: 'REFERENCE_INVALID', field: 'proposalId' });
    expect((await api(`/outbound-emails/recipients?opportunityId=${opportunityId}`, { session: h.sessionB })).status).toBe(404);
    expect((await proposalOf(opportunityId, proposal.id)).status).toBe('draft');
  });
});

describe('PDF dell’offerta (puntata 40)', () => {
  const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  const pdfOf = async (path: string, body?: unknown, session?: string) => {
    const response = await h.raw(path, { ...(body === undefined ? {} : { body }), ...(session ? { session } : {}) });
    return { response, bytes: new Uint8Array(await response.arrayBuffer()) };
  };

  it('anteprima: nome, dimensione e impronta; il PDF dell’anteprima è quello che parte, salvato e coperto dal consenso', async () => {
    await grant(h.organizationA, h.userA).catch(() => undefined);
    const proposal = await version();
    const preview = (await api<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', { body: { proposalId: proposal.id } })).body;
    expect(preview.attachment).toMatchObject({ filename: `offerta-${proposal.version}-sito-vetrina.pdf` });
    const pdf = await pdfOf('/outbound-emails/proposal-preview/pdf', { proposalId: proposal.id });
    expect(pdf.response.status).toBe(200);
    expect(pdf.response.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.response.headers.get('content-disposition')).toBe(`attachment; filename="${preview.attachment?.filename}"`);
    expect(pdf.response.headers.get('cache-control')).toBe('no-store');
    expect(sha(pdf.bytes)).toBe(preview.attachment?.sha256);
    expect(pdf.bytes.length).toBe(preview.attachment?.sizeBytes);
    // l'anteprima non salva nulla
    expect((await one<{ n: number }>(sql`select count(*)::int as n from outbound_emails where proposal_id = ${proposal.id}`)).n).toBe(0);
    const text = await extractPdfText(pdf.bytes, { maxBytes: 3_000_000, maxPages: 20, timeoutMs: 20_000 });
    expect(text.status).toBe('ok');
    if (text.status === 'ok') {
      const flat = text.text.replace(/\s+/g, ' ');
      for (const part of ['Rossi S.r.l.', `Offerta n. ${proposal.version} — Sito vetrina`, 'Totale', '1.650,00 EUR', 'Offerta valida fino al 31/12/2099.']) {
        expect(flat).toContain(part);
      }
    }

    const created = (await prepare(proposal.id)).body;
    expect(created.email.attachment).toMatchObject({ filename: preview.attachment?.filename, sha256: preview.attachment?.sha256 });
    const download = await pdfOf(`/outbound-emails/${created.email.id}/attachment`);
    expect(download.response.status).toBe(200);
    expect(download.response.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(download.bytes).equals(Buffer.from(pdf.bytes))).toBe(true);
    // altra azienda ⇒ 404, email senza allegato o inesistente ⇒ 404
    expect((await pdfOf(`/outbound-emails/${created.email.id}/attachment`, undefined, h.sessionB)).response.status).toBe(404);
    expect((await pdfOf(`/outbound-emails/${missingId()}/attachment`)).response.status).toBe(404);
    expect((await pdfOf('/outbound-emails/non-un-id/attachment')).response.status).toBe(404);
    expect((await pdfOf('/outbound-emails/proposal-preview/pdf', { proposalId: proposal.id }, h.sessionB)).response.status).toBe(404);
    expect((await h.raw(`/outbound-emails/${created.email.id}/attachment`, { session: null })).status).toBe(401);
  });

  it('carattere che il PDF non sa scrivere ⇒ blocco nell’anteprima col campo e U+XXXX; 422 alla preparazione e all’anteprima del PDF', async () => {
    const proposal = await version(opportunityId, { body: 'Buongiorno ✓,\nla proposta.\n\nIl team commerciale' });
    const preview = (await api<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', { body: { proposalId: proposal.id } })).body;
    expect(preview.subject).not.toBeNull();
    expect(preview.attachment).toBeNull();
    expect(preview.blockers).toEqual([expect.objectContaining({ code: 'PDF_UNSUPPORTED_CHARACTER', field: 'body' })]);
    expect(preview.blockers[0]?.message).toContain('U+2713');
    const reply = await prepare(proposal.id);
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'PROPOSAL_NOT_SENDABLE', field: 'body' });
    const pdf = await api<ErrorResponse>('/outbound-emails/proposal-preview/pdf', { body: { proposalId: proposal.id } });
    expect(pdf.status).toBe(422);
    expect(pdf.body).toMatchObject({ code: 'PROPOSAL_NOT_SENDABLE', field: 'body' });
    expect((await proposalOf(opportunityId, proposal.id)).status).toBe('draft');
  });

  it('le email scritte a mano restano senza allegato, con il payload di sempre', async () => {
    const reply = await api<OutboundEmailCreateResponse>('/outbound-emails', {
      body: { counterpartyKind: 'client', counterpartyId: clientId, to: 'amm@rossi.example', subject: 'Ciao', body: 'Testo' },
    });
    expect(reply.status).toBe(201);
    expect(reply.body.email.attachment).toBeNull();
    const approval = (await api<ApprovalDetailResponse>(`/approvals/${reply.body.approvalId}`)).body;
    expect(Object.keys(approval.payload).sort()).toEqual(['body', 'mailbox', 'subject', 'to']);
    expect(approval.attachments).toEqual([]);
    expect((await h.raw(`/outbound-emails/${reply.body.email.id}/attachment`)).status).toBe(404);
  });
});

describe('dopo il consenso (Gateway con il fornitore d’invio e Gmail finto, come nel worker)', () => {
  const CREDENTIALS = {
    clientId: 'client-FINTO.apps.googleusercontent.com',
    clientSecret: 'GOCSPX-FINTO-NON-DEVE-USCIRE',
    refreshToken: '1//FINTO-lettura',
    mailbox: 'casella@ideaware.example',
  };
  const SEND_TOKEN = '1//FINTO-invio';
  let fake: FakeGmail;
  let gateway: ToolGateway;

  beforeAll(() => {
    fake = new FakeGmail({ ...CREDENTIALS, sendRefreshToken: SEND_TOKEN });
    gateway = new ToolGateway({
      db: h.db,
      providers: [
        new GmailSendProvider({
          credentials: { ...CREDENTIALS, refreshToken: SEND_TOKEN },
          readCredentials: CREDENTIALS,
          fetch: fake.fetch,
          timeoutMs: 300,
          attachments: async (request) =>
            request.ledgerId
              ? (await loadOutboundSendAttachments(h.db, request.organizationId, request.ledgerId)).map((row) => ({
                  filename: row.filename,
                  contentType: 'application/pdf' as const,
                  content: row.content,
                }))
              : [],
        }),
      ],
      executorId: 'worker-prova',
      clock: { now: () => new Date(NOW) },
      timeoutMs: 2_000,
      preconditions: { 'mail.message.send': (tx, i) => checkOutboundEmailSend(tx, i.organizationId, i.logicalActionId, i.payload) },
    });
  });

  const run = async (approvalId: string) => {
    const action = await approvedActionRequest(h.db, h.organizationA, approvalId);
    if (!action) throw new Error('azione non trovata');
    return gateway.execute(h.organizationA, action);
  };

  it('approvata e partita ⇒ versione inviata con la data; il testo partito è quello approvato', async () => {
    const proposal = await version();
    const created = (await prepare(proposal.id)).body;
    expect(fake.sent).toHaveLength(0);
    await decide(created.approvalId, 'approve');
    expect((await proposalOf(opportunityId, proposal.id)).status).toBe('pending_approval');
    expect((await run(created.approvalId)).status).toBe('COMPLETED');
    const after = await proposalOf(opportunityId, proposal.id);
    expect(after).toMatchObject({ status: 'sent', approvalRequestId: created.approvalId });
    expect(after.sentAt).not.toBeNull();
    expect(fake.sent).toHaveLength(1);
    const email = (await api<OutboundEmailDetailResponse>(`/outbound-emails/${created.email.id}`)).body;
    expect(email).toMatchObject({ state: { code: 'sent' }, proposal: { proposalStatus: 'sent', current: true } });
    // il messaggio partito è multipart con il PDF salvato, byte per byte
    const raw = fake.sent[0]?.raw ?? '';
    expect(raw).toMatch(/Content-Type: multipart\/mixed;\s+boundary=/);
    expect(raw).toContain(`Content-Disposition: attachment; filename="${email.attachment?.filename}"`);
    const part = raw.split(`filename="${email.attachment?.filename}"`)[1] ?? '';
    const base64 = part.split('\r\n\r\n')[1]?.split('\r\n--')[0]?.replace(/\r\n/g, '') ?? '';
    expect(createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex')).toBe(email.attachment?.sha256);
    // riconsegna dello stesso lavoro: nessun secondo invio, versione invariata
    expect((await run(created.approvalId)).status).toBe('COMPLETED');
    expect(fake.sent).toHaveLength(1);
  });

  it('trattativa chiusa dopo il consenso ⇒ non parte (BLOCKED), versione di nuovo in bozza, consenso non consumato', async () => {
    const opportunity = await newOpportunity();
    const proposal = await version(opportunity);
    const created = (await prepare(proposal.id)).body;
    await decide(created.approvalId, 'approve');
    await api(`/opportunities/${opportunity}/close`, { body: { outcome: 'lost', reason: 'Prezzo' } });
    const result = await run(created.approvalId);
    expect(result).toMatchObject({ status: 'BLOCKED', code: 'OPPORTUNITY_CLOSED' });
    expect((await proposalOf(opportunity, proposal.id)).status).toBe('draft');
    const email = (await api<OutboundEmailDetailResponse>(`/outbound-emails/${created.email.id}`)).body;
    expect(email).toMatchObject({ approvalStatus: 'APPROVED', state: { code: 'approved_not_sent', reason: { code: 'OPPORTUNITY_CLOSED' } } });
    // un nuovo tentativo resta fermo: la versione non aspetta più questa email
    expect(await run(created.approvalId)).toMatchObject({ status: 'BLOCKED', code: 'PROPOSAL_NOT_PENDING' });
  });

  it('esito incerto ⇒ la versione resta in attesa', async () => {
    const proposal = await version();
    const created = (await prepare(proposal.id)).body;
    await decide(created.approvalId, 'approve');
    fake.script({ on: 'send', kind: 'lost', after: 'network' });
    expect((await run(created.approvalId)).status).toBe('UNKNOWN');
    expect((await proposalOf(opportunityId, proposal.id)).status).toBe('pending_approval');
  });
});

describe('IVA nella email dell’offerta (migrazione 0035)', () => {
  it('sconto e IVA per aliquota nel testo composto; impronta che cambia con lo sconto', async () => {
    const proposal = await version(opportunityId, {
      items: [
        { description: 'Sito vetrina', quantity: '1', unit: 'forfait', unitAmount: '1500', kind: 'work', vatRate: '22', discountPercent: '10' },
        { description: 'Corso', quantity: '1', unit: 'giorno', unitAmount: '400', kind: 'work', vatRate: '0', vatNature: 'N4' },
      ],
    });
    expect(proposal).toMatchObject({ amount: '1750.00', vatAmount: '297.00', grossAmount: '2047.00' });
    const reply = await api<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', { body: { proposalId: proposal.id } });
    expect(reply.body.blockers).toEqual([]);
    expect(reply.body.body).toContain('1. Sito vetrina: 1 forfait × 1.500,00 EUR = 1.500,00 EUR, sconto 10% = 1.350,00 EUR, IVA 22%');
    expect(reply.body.body).toContain('senza IVA, natura N4');
    expect(reply.body.body).toContain('Imponibile: 1.750,00 EUR');
    expect(reply.body.body).toContain('IVA 22% su 1.350,00 EUR: 297,00 EUR');
    expect(reply.body.body).toContain('Operazione senza IVA, natura N4, su 400,00 EUR');
    expect(reply.body.body).toContain('Totale: 2.047,00 EUR');
  });

  it('versione nata prima dell’IVA ⇒ VAT_MISSING in anteprima e 422 PROPOSAL_NOT_SENDABLE sul campo della voce', async () => {
    await grant(h.organizationA, h.userA).catch(() => undefined);
    const proposal = await version();
    // Simula una versione di prima della 0035: aliquote, IVA e totale tolti con i guardiani spenti.
    await h.db.execute(sql`alter table proposal_items disable trigger user`);
    await h.db.execute(sql`alter table proposals disable trigger user`);
    await h.db.execute(sql`update proposal_items set vat_rate = null, vat_nature = null where proposal_id = ${proposal.id}`);
    await h.db.execute(sql`update proposals set vat_amount = null, gross_amount = null where id = ${proposal.id}`);
    await h.db.execute(sql`alter table proposals enable trigger user`);
    await h.db.execute(sql`alter table proposal_items enable trigger user`);
    const reply = await api<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', { body: { proposalId: proposal.id } });
    expect(reply.body.blockers.map((b) => [b.code, b.field])).toEqual([
      ['VAT_MISSING', 'items.0.vatRate'],
      ['VAT_MISSING', 'items.1.vatRate'],
    ]);
    expect(reply.body).toMatchObject({ subject: null, body: null, attachment: null });
    const prepared = await prepare(proposal.id);
    expect(prepared).toMatchObject({ status: 422, body: { code: 'PROPOSAL_NOT_SENDABLE', field: 'items.0.vatRate' } });
    const detail = await proposalOf(opportunityId, proposal.id);
    expect(detail).toMatchObject({ status: 'draft', vatAmount: null, grossAmount: null, vatSummary: [] });
    expect(detail.items[0]).toMatchObject({ vatRate: null, vatNature: null });
  });
});
