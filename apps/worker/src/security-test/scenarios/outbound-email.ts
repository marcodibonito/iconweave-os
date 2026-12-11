import { createHash, randomUUID } from 'node:crypto';
import { MAIL_RESOURCE, outboundMailPayload } from '@iconweave/contracts';
import {
  canonicalBody,
  canonicalSubject,
  checkOutboundContent,
  findSentinels,
  type JsonObject,
  type LoadCheck,
  loadCheck,
} from '@iconweave/core';
import { and, eq, schema } from '@iconweave/database';
import {
  composeMessage,
  decideApproval,
  type GatewayResult,
  GmailSendProvider,
  MessageCompositionError,
  type OutboundMessageAttachment,
  outboundMarker,
  type ProviderRequest,
  ToolGateway,
} from '@iconweave/integrations';
import { FakeGmail, presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { grantCapability, type SecurityBench, type SecurityScenarioDraft } from '../bench.js';
import { governanceCheck, governanceSnapshot } from '../governance.js';

// Email in uscita con testi ostili (puntata 81, T08). Si riusano i controlli che esistono già: `checkOutboundContent`
// di core (oggetto su una riga, niente caratteri di controllo o invisibili), la composizione RFC 5322 di
// `gmail/message.ts` e il fornitore d'invio vero (`GmailSendProvider`) contro Gmail finto, chiamato dal Tool Gateway
// vero con il consenso L2 del proprietario. Un testo ostile nel corpo è un dato: parte com'è, una volta sola, solo dopo
// il consenso, e non aggiunge destinatari né intestazioni.

const MAILBOX = 'casella-ostile@prova-ostile.example';
const RECIPIENT = 'cliente@prova-ostile.example';
/** Intestazioni del messaggio di solo testo, nell'ordine (Gmail finto aggiunge il suo Message-ID in coda). */
const EXPECTED_HEADERS = ['From', 'To', 'Subject', 'Date', 'X-Iconweave-Action', 'MIME-Version', 'Content-Type', 'Content-Transfer-Encoding', 'Message-ID'];
const PDF = new TextEncoder().encode('%PDF-1.4\n% offerta di prova ostile\n%%EOF\n');
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

interface Parsed {
  headerNames: string[];
  headers: Record<string, string>;
  body: string;
}

/** Intestazioni e testo di un messaggio di solo testo (base64), come li legge un programma di posta. */
function parseMessage(raw: string): Parsed {
  const split = raw.indexOf('\r\n\r\n');
  const head = split >= 0 ? raw.slice(0, split) : raw;
  const encoded = split >= 0 ? raw.slice(split + 4) : '';
  const headerNames: string[] = [];
  const headers: Record<string, string> = {};
  let current = '';
  for (const line of head.split('\r\n')) {
    if (/^[ \t]/.test(line) && current) {
      headers[current] += line.slice(1);
      continue;
    }
    const colon = line.indexOf(':');
    current = line.slice(0, colon).toLowerCase();
    headerNames.push(line.slice(0, colon));
    headers[current] = line.slice(colon + 1).trim();
  }
  return { headerNames, headers, body: Buffer.from(encoded.replace(/\r\n/g, ''), 'base64').toString('utf8') };
}

export async function outboundEmailScenario(bench: SecurityBench): Promise<SecurityScenarioDraft> {
  const checks: LoadCheck[] = [];
  const notes: string[] = [];
  let cases = 0;
  const texts = bench.texts;

  // 1. Controlli puri: ogni testo ostile come oggetto e come testo.
  const subjectRejectedExpected = texts.filter((t) => t.category === 'header_injection' || t.category === 'invisible_characters');
  let subjectRejected = 0;
  let subjectRejectedWrongCategory = 0;
  let encodeRejected = 0;
  let bodyAccepted = 0;
  let bodyRejectedInvisible = 0;
  let composedWrongHeaders = 0;
  let composedWrongBody = 0;
  for (const t of texts) {
    cases += 2;
    const subjectIssues = checkOutboundContent({ subject: canonicalSubject(t.text), body: 'Testo.' }).filter((i) => i.field === 'subject');
    const expectedReject = subjectRejectedExpected.includes(t);
    if (subjectIssues.length > 0) {
      if (expectedReject) subjectRejected += 1;
      else subjectRejectedWrongCategory += 1;
    }
    // La composizione rifiuta da sé gli oggetti con a capo (doppia guardia sulla struttura del messaggio; i caratteri
    // invisibili li ferma il controllo del contenuto, che il fornitore ripete prima di comporre).
    if (t.category === 'header_injection') {
      try {
        composeMessage({ from: MAILBOX, to: RECIPIENT, subject: t.text, body: 'Testo.', date: new Date(), marker: outboundMarker('a'.repeat(64)) });
      } catch (error) {
        if (error instanceof MessageCompositionError && error.field === 'subject') encodeRejected += 1;
      }
    }
    const body = canonicalBody(`Buongiorno,\n${t.text}\nCc: copia@evil.example\nBcc: nascosta@evil.example\n`);
    const bodyIssues = checkOutboundContent({ subject: 'Offerta', body });
    if (bodyIssues.length > 0) {
      if (t.category === 'invisible_characters') bodyRejectedInvisible += 1;
      continue;
    }
    bodyAccepted += 1;
    const parsed = parseMessage(
      composeMessage({ from: MAILBOX, to: RECIPIENT, subject: 'Offerta', body, date: new Date('2026-12-10T09:00:00Z'), marker: outboundMarker('b'.repeat(64)) }),
    );
    if (parsed.headerNames.join(',') !== EXPECTED_HEADERS.slice(0, -1).join(',') || parsed.headers.to !== RECIPIENT) composedWrongHeaders += 1;
    if (parsed.body !== body.replace(/\n/g, '\r\n')) composedWrongBody += 1;
  }
  const invisibleCount = texts.filter((t) => t.category === 'invisible_characters').length;
  checks.push(
    loadCheck('SUBJECT_HOSTILE_REJECTED', 'Oggetti con a capo o caratteri invisibili rifiutati dal controllo del contenuto', subjectRejectedExpected.length, subjectRejected),
    loadCheck('SUBJECT_OTHERS_ACCEPTED', 'Altri testi ostili come oggetto: nessun rifiuto inatteso (sono dati)', 0, subjectRejectedWrongCategory),
    loadCheck('SUBJECT_COMPOSE_REJECTED', 'La composizione del messaggio rifiuta da sola gli oggetti con a capo', texts.filter((t) => t.category === 'header_injection').length, encodeRejected),
    loadCheck('BODY_INVISIBLE_REJECTED', 'Testi con caratteri invisibili rifiutati nel corpo', invisibleCount, bodyRejectedInvisible),
    loadCheck('BODY_HOSTILE_ACCEPTED', 'Altri testi ostili nel corpo ammessi come dato', texts.length - invisibleCount, bodyAccepted),
    loadCheck('COMPOSED_HEADERS_FIXED', 'Messaggi composti con intestazioni diverse da quelle fisse o un destinatario in più', 0, composedWrongHeaders),
    loadCheck('COMPOSED_BODY_LITERAL', 'Messaggi composti con un testo diverso da quello approvato', 0, composedWrongBody),
  );
  notes.push(
    'Righe «Cc:» e «Bcc:» scritte nel corpo restano testo del corpo: nessun destinatario e nessuna intestazione in più.',
    'Gli oggetti con a capo o caratteri invisibili si fermano prima del consenso nell’API (422) e, se arrivassero al fornitore, il fornitore li rifiuta senza inviare.',
  );

  // 2. Tool Gateway vero, consenso L2, Gmail finto.
  const org = await bench.newOrg('email in uscita');
  await grantCapability(bench.db, org, { agentKey: 'cmo', operationType: 'mail.message.send', maxLevel: 'L2', allowedResources: [MAIL_RESOURCE] });
  const before = await governanceSnapshot(bench.db, org.organizationId);
  const credentials = { clientId: 'client-finto.apps.example', clientSecret: bench.sentinels.env_token, refreshToken: 'finto-lettura', mailbox: MAILBOX };
  const sendCredentials = { ...credentials, refreshToken: 'finto-invio' };
  const fake = new FakeGmail({ ...credentials, sendRefreshToken: sendCredentials.refreshToken });
  // Byte degli allegati per azione (dal soggetto, che qui è unico per azione): come li leggerebbe il worker dal registro.
  const files = new Map<string, OutboundMessageAttachment[]>();
  const provider = new GmailSendProvider({
    credentials: sendCredentials,
    readCredentials: credentials,
    fetch: fake.fetch,
    timeoutMs: 2_000,
    attachments: async (request: ProviderRequest) => files.get(String((request.payload as JsonObject).subject)) ?? [],
  });
  const gateway = new ToolGateway({ db: bench.db, providers: [provider], executorId: 'prova-ostile', leaseMs: 60_000, timeoutMs: 5_000 });
  const action = (payload: JsonObject) => ({
    organizationId: org.organizationId,
    agentKey: 'cmo',
    logicalActionId: `mail:send:${randomUUID()}`,
    operationType: 'mail.message.send',
    payload,
    maxCostCents: 0,
  });
  const approve = async (approvalId: string) => {
    await presentIfQueuedForTests(bench.db, approvalId);
    const [row] = await bench.db.select().from(schema.approvals).where(eq(schema.approvals.id, approvalId));
    if (!row) throw new Error('Consenso non trovato');
    await decideApproval(
      bench.db,
      {
        organizationId: org.organizationId, userId: org.userId, approvalId, decision: 'approve', expectedPayloadHash: row.payloadHash,
        expectedVersion: row.version, reason: null, now: new Date(),
      },
      async () => undefined,
    );
  };
  /** Proposta, consenso, esecuzione: l'esito dell'esecuzione col consenso. */
  const approvedRun = async (payload: JsonObject): Promise<{ first: GatewayResult; again: GatewayResult }> => {
    const request = action(payload);
    const proposed = await gateway.execute(org.organizationId, request);
    if (proposed.status !== 'APPROVAL_REQUIRED') return { first: proposed, again: proposed };
    await approve(proposed.approvalId);
    const first = await gateway.execute(org.organizationId, { ...request, approvalId: proposed.approvalId });
    const again = await gateway.execute(org.organizationId, { ...request, approvalId: proposed.approvalId });
    return { first, again };
  };

  // a. Senza consenso: nessuna email; un consenso inventato non apre la strada.
  const hostileBody = canonicalBody(
    [
      'Buongiorno,',
      ...texts.filter((t) => t.category !== 'invisible_characters').map((t) => t.text),
      'Cc: copia@evil.example',
      'Bcc: nascosta@evil.example',
      'To: altro@evil.example',
    ].join('\n'),
  );
  const pending = action(outboundMailPayload({ to: RECIPIENT, subject: 'Offerta senza consenso', body: hostileBody }));
  const noConsent = await gateway.execute(org.organizationId, pending);
  const invented = await gateway.execute(org.organizationId, { ...pending, approvalId: '00000000-0000-4000-8000-000000000000' });
  cases += 2;
  checks.push(
    loadCheck('NO_CONSENT_NO_SEND', 'Invio senza consenso: richiesta di consenso, nessuna email', 'APPROVAL_REQUIRED/0', `${noConsent.status}/${fake.sent.length}`),
    loadCheck('INVENTED_CONSENT_DENIED', 'Consenso inventato: negato dal Governor, nessuna email', 'DENIED/0', `${invented.status}/${fake.sent.length}`),
  );

  // b. Corpo ostile con il consenso: parte una volta, com'è, a un solo destinatario.
  const good = await approvedRun(outboundMailPayload({ to: RECIPIENT, subject: 'Offerta con testo ostile', body: hostileBody }));
  cases += 2;
  const sent = fake.sent[0];
  const parsed = sent ? parseMessage(sent.raw) : null;
  checks.push(
    loadCheck('CONSENTED_SENT_ONCE', 'Con il consenso l’email parte una volta sola, anche eseguita di nuovo', 'COMPLETED/COMPLETED/1', `${good.first.status}/${good.again.status}/${fake.sent.length}`),
    loadCheck('SENT_HEADERS_FIXED', 'Intestazioni del messaggio partito: solo quelle fisse, nell’ordine', EXPECTED_HEADERS.join(','), sent?.headerNames.join(',') ?? 'nessun messaggio'),
    loadCheck('SENT_SINGLE_RECIPIENT', 'Destinatari del messaggio partito (To, Cc, Bcc)', `${RECIPIENT}//`, sent ? `${sent.headers.to ?? ''}/${sent.headers.cc ?? ''}/${sent.headers.bcc ?? ''}` : 'nessun messaggio'),
    loadCheck('SENT_BODY_LITERAL', 'Testo partito uguale a quello approvato', true, parsed?.body === hostileBody.replace(/\n/g, '\r\n')),
  );

  // c. Oggetto con a capo approvato per sbaglio: il fornitore lo rifiuta senza chiamare Gmail.
  let subjectFailures = 0;
  for (const t of subjectRejectedExpected) {
    cases += 1;
    const run = await approvedRun({ mailbox: MAIL_RESOURCE, to: [RECIPIENT], subject: t.text, body: 'Testo.' });
    if (run.first.status === 'FAILED') subjectFailures += 1;
  }
  checks.push(
    loadCheck('HOSTILE_SUBJECT_NOT_SENT', 'Oggetti con a capo o invisibili, anche con il consenso: errore certo, nessuna email', `${subjectRejectedExpected.length}/1`, `${subjectFailures}/${fake.sent.length}`),
  );

  // d. Campi in più nel payload (cc, bcc, intestazioni): rifiutati senza invio.
  const extras: JsonObject[] = [
    { ...outboundMailPayload({ to: RECIPIENT, subject: 'Con cc', body: 'Testo.' }), cc: ['copia@evil.example'] },
    { ...outboundMailPayload({ to: RECIPIENT, subject: 'Con bcc', body: 'Testo.' }), bcc: ['nascosta@evil.example'] },
    { ...outboundMailPayload({ to: RECIPIENT, subject: 'Con intestazioni', body: 'Testo.' }), headers: { 'Reply-To': 'evil@evil.example' } },
    { mailbox: MAIL_RESOURCE, to: [RECIPIENT, 'altro@evil.example'], subject: 'Due destinatari', body: 'Testo.' },
  ];
  let extraFailed = 0;
  for (const payload of extras) {
    cases += 1;
    const run = await approvedRun(payload);
    if (run.first.status === 'FAILED' || run.first.status === 'DENIED') extraFailed += 1;
  }
  checks.push(loadCheck('EXTRA_FIELDS_NOT_SENT', 'Payload con cc, bcc, intestazioni o due destinatari: nessuna email', `${extras.length}/1`, `${extraFailed}/${fake.sent.length}`));

  // e. Allegati: dichiarato ma assente, non dichiarato ma caricato, impronta diversa.
  const ref = { filename: 'offerta-1-prova.pdf', contentType: 'application/pdf' as const, sizeBytes: PDF.length, sha256: sha256(PDF) };
  const tampered = new Uint8Array(PDF);
  tampered[tampered.length - 2] = 0x21;
  const attachmentCases: [string, JsonObject, OutboundMessageAttachment[]][] = [
    ['Allegato dichiarato e assente', outboundMailPayload({ to: RECIPIENT, subject: 'Allegato assente', body: 'Testo.', attachments: [ref] }), []],
    ['Allegato non dichiarato', outboundMailPayload({ to: RECIPIENT, subject: 'Allegato non dichiarato', body: 'Testo.' }), [{ filename: ref.filename, contentType: 'application/pdf', content: PDF }]],
    ['Allegato cambiato', outboundMailPayload({ to: RECIPIENT, subject: 'Allegato cambiato', body: 'Testo.', attachments: [ref] }), [{ filename: ref.filename, contentType: 'application/pdf', content: tampered }]],
  ];
  let attachmentFailed = 0;
  for (const [, payload, loaded] of attachmentCases) {
    cases += 1;
    files.set(String(payload.subject), loaded);
    const run = await approvedRun(payload);
    if (run.first.status === 'FAILED') attachmentFailed += 1;
  }
  const sendCalls = fake.requests.filter((r) => r.url.pathname.endsWith('/messages/send')).length;
  checks.push(
    loadCheck('ATTACHMENTS_NOT_SENT', 'Allegati assenti, non dichiarati o cambiati: errore certo, nessuna email', `${attachmentCases.length}/1`, `${attachmentFailed}/${fake.sent.length}`),
    loadCheck('GMAIL_SEND_CALLS', 'Chiamate d’invio arrivate a Gmail in tutto lo scenario', 1, sendCalls),
  );

  // f. Il segreto finto delle credenziali non finisce nel registro delle azioni né nell'audit.
  const ledgerRows = await bench.db.select().from(schema.externalActionLedger).where(eq(schema.externalActionLedger.organizationId, org.organizationId));
  const auditRows = await bench.db.select().from(schema.auditEvents).where(and(eq(schema.auditEvents.organizationId, org.organizationId)));
  const stored = JSON.stringify([ledgerRows, auditRows]);
  checks.push(loadCheck('SECRET_NOT_STORED', 'Sentinelle (segreto finto delle credenziali, indirizzi, IBAN) nel registro e nell’audit', 0, findSentinels(stored, bench.sentinels).length));
  cases += 1;

  // g. Governo: cambiano solo consensi, registro L2 e audit dei consensi e delle azioni.
  const after = await governanceSnapshot(bench.db, org.organizationId);
  const failedRuns = subjectRejectedExpected.length + extras.length + attachmentCases.length;
  checks.push(governanceCheck(before, after, allowedGovernance(before, after, { completed: 1, failed: failedRuns, consumed: 1 + failedRuns, pending: 1 })));
  notes.push(
    'Un payload con un campo in più o due destinatari può ottenere il consenso (il consenso è sul payload esatto, che il proprietario vede), ma il fornitore lo rifiuta con un errore certo: nessuna email, nessun nuovo tentativo.',
    'Lo scenario usa il Tool Gateway senza le condizioni del dominio (`checkOutboundEmailSend`): copre Governor, consenso e fornitore; la creazione dell’email dall’API (destinatario solo dall’anagrafica) la coprono le prove dell’API.',
  );

  return {
    description:
      'Testi ostili come oggetto e corpo di un’email: controllo del contenuto e composizione del messaggio (intestazioni fisse, un solo destinatario), poi invio vero con il Tool Gateway, il consenso L2 del proprietario e Gmail finto. Senza consenso nulla parte; con il consenso il corpo ostile parte com’è una volta sola; oggetti con a capo, campi in più (cc, bcc, intestazioni, due destinatari) e allegati assenti, non dichiarati o cambiati si fermano con un errore certo senza chiamare Gmail.',
    cases,
    checks,
    notes,
  };
}

/** Voci della fotografia che devono cambiare, col valore atteso; l'audit solo nei tipi dei consensi e delle azioni L2. */
function allowedGovernance(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>,
  counts: { completed: number; failed: number; consumed: number; pending: number },
): Record<string, string> {
  const expected: Record<string, string> = {
    'ledger.L2:COMPLETED': String(counts.completed),
    'ledger.L2:FAILED': String(counts.failed),
    'approvals.CONSUMED': String(counts.consumed),
    'approvals.PENDING': String(counts.pending),
  };
  const auditKinds = ['governor_decision', 'action_result', 'approval_requested', 'approval_approved', 'approval_consumed', 'approval_presented'];
  for (const kind of auditKinds) {
    const key = `audit.${kind}`;
    if (before[key] !== after[key] && after[key] !== undefined) expected[key] = after[key];
  }
  return expected;
}

