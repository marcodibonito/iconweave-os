import { randomBytes } from 'node:crypto';
import {
  declareModelProviderStatus,
  insertModelBudgetVersion,
  recordDeniedModelCall,
  requestAgentReport,
  schema,
  sql,
} from '@iconweave/database';
import { approvedActionRequest, changePolicy, currentPolicy, ToolGateway } from '@iconweave/integrations';
import { camt053Xml, FakeProvider, FIXTURE_IBANS, presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { FIC_PAYMENT_OPERATIONS } from '@iconweave/contracts';
import { safeErrorText, type SecurityContext, type SecurityReply } from './security-context.js';

// Dati dell'azienda B per la prova T09: una riga per ogni tabella del catalogo, creata dove si può con l'API vera e la
// sessione di B (così i dati sono quelli che il dominio scrive davvero), altrimenti come li scrive il worker. Ogni nome
// porta il contrassegno di B, che non deve mai comparire in una risposta data alla sessione di A.

export class SeedError extends Error {
  readonly safe: boolean;
  constructor(readonly step: string, readonly status: number, readonly code: string | null) {
    super(`Preparazione dei dati di B non riuscita: ${step} (HTTP ${status}${code ? `, ${code}` : ''})`);
    this.name = 'SeedError';
    this.safe = true;
  }
}

const hex = (bytes = 8) => randomBytes(bytes).toString('hex');
const digits = () => String(Number.parseInt(randomBytes(4).toString('hex'), 16));

function codeOf(reply: SecurityReply): string | null {
  const body = reply.json as { code?: unknown; field?: unknown } | null;
  const code = typeof body?.code === 'string' ? body.code : null;
  const field = typeof body?.field === 'string' ? body.field : null;
  return [code, field].filter(Boolean).join(' su ') || null;
}

const idOf = (reply: SecurityReply, ...path: string[]): string => {
  let value: unknown = reply.json;
  for (const key of path) value = (value as Record<string, unknown> | null)?.[key];
  if (typeof value !== 'string') throw new SeedError(`identificativo mancante (${path.join('.')})`, reply.status, null);
  return value;
};

export async function seedTenantB(ctx: SecurityContext, marker: string): Promise<void> {
  const progress = { stage: 'inizio' };
  try {
    await seedSteps(ctx, marker, progress);
  } catch (error) {
    if (error instanceof SeedError) throw error;
    throw new SeedError(`${progress.stage}: ${safeErrorText(error)}`, 0, null);
  }
}

async function seedSteps(ctx: SecurityContext, marker: string, progress: { stage: string }): Promise<void> {
  const { db, b } = ctx;
  const orgId = b.organizationId;
  const userId = b.userId;
  const now = new Date();
  const asB = async (step: string, path: string, body?: unknown, method?: string, headers?: Record<string, string>) => {
    const options = { session: b.session, ...(method ? { method } : {}), ...(headers ? { headers } : {}) };
    const reply = typeof body === 'string' ? await ctx.api(path, { ...options, rawBody: body }) : await ctx.api(path, { ...options, ...(body === undefined ? {} : { body }) });
    if (reply.status < 200 || reply.status > 299) throw new SeedError(step, reply.status, codeOf(reply));
    return reply;
  };
  const one = async (query: ReturnType<typeof sql>): Promise<string> => {
    const rows = await db.execute<{ id: string }>(query);
    const id = rows[0]?.id;
    if (!id) throw new SeedError('inserimento senza riga', 0, null);
    return id;
  };
  const grant = async (agentKey: string, operationType: string, maxLevel: 'L0' | 'L1' | 'L2') => {
    const { version } = await currentPolicy(db, orgId);
    await changePolicy(db, {
      organizationId: orgId,
      actor: { kind: 'owner', userId },
      expectedVersion: version,
      command: {
        kind: 'grant',
        capability: { agentKey, operationType, maxLevel, allowedResources: null, allowedRecipients: null, maxCostCentsPerAction: 0, expiresAt: null },
      },
      reason: 'Prova di sicurezza',
      evidence: 'Banco della batteria ostile',
      now,
    });
  };

  // Anagrafiche e CRM
  progress.stage = 'Anagrafiche e CRM';
  const email = `cliente.${hex(4)}@b-riservata.example`;
  const client = idOf(await asB('cliente', '/clients', { kind: 'company', name: `Cliente ${marker}`, email }), 'id');
  await asB('referente', `/clients/${client}/contacts`, { fullName: `Referente ${marker}` });
  const agent = idOf(await asB('agente', '/suppliers', { kind: 'sales_agent', name: `Agente ${marker}` }), 'id');
  const supplier = idOf(await asB('fornitore', '/suppliers', { kind: 'supplier', name: `Fornitore ${marker}` }), 'id');
  const lead = idOf(
    await asB('lead', '/leads', { contactName: `Lead ${marker}`, email: `lead.${hex(4)}@b-riservata.example`, legalBasis: 'Richiesta diretta' }),
    'id',
  );
  const opportunity = idOf(await asB('trattativa', '/opportunities', { clientId: client, leadId: lead, title: `Trattativa ${marker}` }), 'id');
  await asB('offerta', `/opportunities/${opportunity}/proposals`, { amount: '1000.00', subject: `Offerta ${marker}`, body: 'Testo' });
  // Catena commerciale di B (scritta direttamente: senza modelli assegnati l'API non la farebbe partire; i guardiani
  // del database valgono lo stesso).
  progress.stage = 'catena commerciale';
  await db.execute(sql`insert into commercial_chains (organization_id, opportunity_id, started_by, started_at, cap_eur, max_cost_eur,
      planned_steps, current_step, updated_at)
    values (${orgId}, ${opportunity}, ${userId}, ${now.toISOString()}, '5', '0',
      array['cmo.lead_qualification','cmo.offer_draft','proposal_version','cto.offer_estimate','cfo.offer_review','ceo.offer_assessment'],
      'cmo.lead_qualification', ${now.toISOString()})`);
  await asB('listino', '/service-catalog', {
    code: `B${hex(3).toUpperCase()}`,
    description: `Servizio ${marker}`,
    unitAmount: '100.00',
    unit: 'ora',
    kind: 'work',
    vatRate: '22',
  });
  const contract = idOf(await asB('contratto', '/contracts', { clientId: client, code: `C-${hex(3)}`, title: `Contratto ${marker}`, kind: 'recurring' }), 'id');
  await asB('abbonamento', '/subscriptions', {
    direction: 'sold',
    clientId: client,
    contractId: contract,
    serviceName: `Abbonamento ${marker}`,
    period: 'monthly',
    amount: '50.00',
    startsOn: '2026-11-01',
  });
  await asB('F24', '/tax-payments', { title: `F24 ${marker}`, referenceYear: 2026, dueOn: '2027-01-16', amount: '300.00' });
  await asB('scadenza', '/deadlines', { title: `Scadenza ${marker}`, dueOn: '2027-01-20' });

  // Fatture come le scrive l'importazione, con le rate
  progress.stage = `Fatture come le scrive l'importazione, con le rate`;
  const invoice = async (direction: 'issued' | 'received', documentType = 'invoice', status = 'not_paid') => {
    const counterpart = direction === 'issued' ? sql`${client}::uuid, null` : sql`null, ${supplier}::uuid`;
    const id = await one(sql`
      insert into invoices (organization_id, direction, document_type, fic_document_id, number, issue_date, client_id, supplier_id,
        net_amount, vat_amount, total_amount, source_hash)
      values (${orgId}, ${direction}, ${documentType}, ${digits()}, ${`${digits()}/2026`}, '2026-10-01', ${counterpart}, 100, 22, 122, 'h')
      returning id`);
    const rate = await one(sql`
      insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, source_hash)
      values (${orgId}, ${id}, ${digits()}, '2026-10-31', '122.00', ${status}, ${status === 'paid' ? '2026-10-20' : null}, 'h')
      returning id`);
    return { id, rate };
  };
  const toMatch = await invoice('issued');
  const toRegister = await invoice('issued');
  await invoice('issued', 'invoice', 'paid');
  await invoice('received');
  await invoice('issued', 'credit_note');

  // Provvigioni: accordo, righe (una liquidabile), pagamento, esame della nota di credito
  progress.stage = 'Provvigioni: accordo, righe (una liquidabile), pagamento, esame della nota di credito';
  await asB('accordo', '/commission-agreements', {
    supplierId: agent,
    scope: 'client_invoices',
    clientId: client,
    base: 'invoiced',
    ratePercent: '10',
    validFrom: '2026-01-01',
  });
  const payable = await db.execute<{ id: string; amount: string }>(sql`
    select id, amount::text as amount from commissions where organization_id = ${orgId} and status = 'payable' limit 1`);
  const row = payable[0];
  if (!row) throw new SeedError('riga di provvigione liquidabile', 0, null);
  await asB('pagamento della provvigione', '/commission-payments', {
    supplierId: agent,
    paidOn: '2026-11-10',
    amount: row.amount,
    proofRef: `CRO-${hex(4)}`,
    items: [{ commissionId: row.id, amount: row.amount }],
  });

  // Banca: due conti, un estratto ciascuno; giroconto, spesa classificata, abbinamento
  progress.stage = 'Banca: due conti, un estratto ciascuno; giroconto, spesa classificata, abbinamento';
  const bank = idOf(await asB('conto', '/bank-accounts', { name: `Conto ${marker}`, iban: FIXTURE_IBANS.it }), 'id');
  await asB('secondo conto', '/bank-accounts', { name: `Conto bis ${marker}`, iban: FIXTURE_IBANS.de });
  const upload = (iban: string, opening: string, closing: string, entries: { amount: string; indicator: 'CRDT' | 'DBIT'; ref: string }[]) =>
    asB(
      `estratto ${iban.slice(0, 2)}`,
      '/bank-statements',
      camt053Xml({
        messageId: `MSG-${hex(4)}`,
        statements: [
          {
            iban,
            from: '2026-11-01',
            to: '2026-11-30',
            opening,
            closing,
            entries: entries.map((entry) => ({
              amount: entry.amount,
              indicator: entry.indicator,
              bookingDate: '2026-11-05',
              accountServicerRef: entry.ref,
              counterpartyName: `Controparte ${marker}`,
            })),
          },
        ],
      }),
      'POST',
      { 'content-type': 'application/xml', 'x-file-name': `estratto-${hex(3)}.xml` },
    );
  await upload(FIXTURE_IBANS.it, '1000.00', '972.00', [
    { amount: '100.00', indicator: 'DBIT', ref: `R-${hex(4)}` },
    { amount: '50.00', indicator: 'DBIT', ref: `R-${hex(4)}` },
    { amount: '122.00', indicator: 'CRDT', ref: `R-${hex(4)}` },
  ]);
  await upload(FIXTURE_IBANS.de, '0.00', '100.00', [{ amount: '100.00', indicator: 'CRDT', ref: `R-${hex(4)}` }]);
  const movement = async (accountIban: string, amount: string) =>
    one(sql`select t.id from bank_transactions t join bank_accounts a on a.id = t.account_id
      where t.organization_id = ${orgId} and a.iban = ${accountIban} and t.amount = ${amount} limit 1`);
  const outgoing = await movement(FIXTURE_IBANS.it, '-100.00');
  const expense = await movement(FIXTURE_IBANS.it, '-50.00');
  const incoming = await movement(FIXTURE_IBANS.it, '122.00');
  const incomingDe = await movement(FIXTURE_IBANS.de, '100.00');
  await asB('giroconto', '/internal-transfers', { outgoingTransactionId: outgoing, incomingTransactionId: incomingDe });
  await asB('abbinamento', '/payment-matches', { allocations: [{ bankTransactionId: incoming, invoicePaymentId: toMatch.rate, amount: '122.00' }] });
  const category = await one(sql`insert into fic_expense_categories (organization_id, name) values (${orgId}, ${`Categoria ${marker}`}) returning id`);
  await asB('classificazione', `/bank-transactions/${expense}/classification`, { outcome: 'expense', categoryId: category, expectedVersion: 0 });
  await asB('spesa a mano', '/manual-expenses', {
    spentOn: '2026-11-03',
    amount: '30.00',
    counterparty: `Negozio ${marker}`,
    categoryId: category,
    description: `Spesa ${marker}`,
    receiptNumber: 'R1',
  });

  // Registrazione su Fatture in Cloud (consenso L2 in attesa)
  progress.stage = 'Registrazione su Fatture in Cloud (consenso L2 in attesa)';
  for (const operationType of Object.values(FIC_PAYMENT_OPERATIONS)) await grant('cfo', operationType, 'L2');
  await asB('registrazione su FIC', '/invoice-payment-updates', { invoicePaymentId: toRegister.rate, action: 'reversed' });

  // Email in uscita con consenso, approvata ed eseguita: consenso, email, riga del registro e azione logica
  progress.stage = 'Email in uscita con consenso, approvata ed eseguita: consenso, email, riga del registro e azione logica';
  await grant('cmo', 'mail.message.send', 'L2');
  const outbound = await asB('email in uscita', '/outbound-emails', {
    counterpartyKind: 'client',
    counterpartyId: client,
    to: email,
    subject: `Oggetto ${marker}`,
    body: `Testo ${marker}`,
  });
  const approvalId = idOf(outbound, 'approvalId');
  await presentIfQueuedForTests(db, approvalId, now);
  const approval = (await asB('scheda del consenso', `/approvals/${approvalId}`)).json as { payloadHash: string; version: number };
  await asB('approvazione', `/approvals/${approvalId}/decision`, {
    decision: 'approve',
    expectedPayloadHash: approval.payloadHash,
    expectedVersion: approval.version,
  });
  const action = await approvedActionRequest(db, orgId, approvalId);
  if (!action) throw new SeedError('azione approvata', 0, null);
  const gmail = new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] });
  const gateway = new ToolGateway({ db, providers: [gmail], executorId: 'prova-sicurezza', leaseMs: 60_000, timeoutMs: 5_000 });
  const result = await gateway.execute(orgId, action);
  if (result.status !== 'COMPLETED') throw new SeedError(`esecuzione dell'email (${result.status})`, 0, null);

  // Esecuzioni del worker
  progress.stage = 'Esecuzioni del worker';
  progress.stage = 'importazione';
  await db.execute(sql`insert into import_runs (organization_id, source, trigger, requested_by) values (${orgId}, 'fatture_in_cloud', 'manual', ${userId})`);
  progress.stage = 'sincronizzazione del calendario';
  await db.execute(sql`insert into calendar_sync_runs (organization_id, trigger, requested_by) values (${orgId}, 'manual', ${userId})`);
  progress.stage = 'lettura della posta';
  const mailRun = await one(sql`insert into mail_runs (organization_id, purpose, trigger, requested_by) values (${orgId}, 'leads', 'manual', ${userId}) returning id`);
  const messageId = `18f${hex(6)}`;
  progress.stage = 'candidato della posta';
  await db.insert(schema.mailLeadCandidates).values({
    organizationId: orgId,
    runId: mailRun,
    messageId,
    threadId: messageId,
    senderName: `Mittente ${marker}`,
    senderAddress: `mittente.${hex(4)}@b-riservata.example`,
    subject: `Richiesta ${marker}`,
    receivedAt: '2026-11-10T09:00:00.000Z',
    excerpt: `Estratto ${marker}`,
  });
  progress.stage = 'copia di sicurezza';
  await db.execute(sql`insert into backup_runs (organization_id, kind, origin, requested_by) values (${orgId}, 'backup', 'manual', ${userId})`);
  progress.stage = 'pulizia';
  await asB('conservazione', '/retention/settings', { expectedVersion: 0, domainEventsDays: 30 }, 'PUT');
  await asB('pulizia', '/retention/runs', {});
  const subject = randomBytes(16).toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  progress.stage = 'notifica';
  await db.insert(schema.notifications).values({
    organizationId: orgId,
    kind: 'approval_pending',
    key: `approval:${subject}`,
    subjectId: subject,
    status: 'pending',
    maturedAt: now.toISOString(),
    dueAt: now.toISOString(),
  });

  // Iniziativa autorizzata con il diario, compito degli agenti, verbale di un gate
  progress.stage = 'Iniziativa autorizzata con il diario, compito degli agenti, verbale di un gate';
  const initiative = idOf(
    await asB('iniziativa', '/initiatives', {
      kind: 'strategic',
      title: `Iniziativa ${marker}`,
      objective: 'Obiettivo della prova',
      responsibleAgentKey: 'ceo',
      evidence: [{ source: 'Prova', certainty: 'fact' }],
      alternatives: ['Prima', 'Seconda', 'Non procedere'],
      maxCostEur: '500.00',
      deadline: '2027-06-30',
      completionCriterion: 'Criterio',
      stopRule: 'Regola di arresto',
    }),
    'id',
  );
  let version = 1;
  for (const to of ['PROPOSED', 'EVALUATING', 'AUTHORIZED']) {
    await asB(`iniziativa ${to}`, `/initiatives/${initiative}/transitions`, { to, expectedVersion: version });
    version += 1;
  }
  await asB('diario', `/initiatives/${initiative}/journal`, { kind: 'expense', text: `Spesa ${marker}`, amountEur: '10.00', spentOn: '2026-12-01' });
  await asB('compito', '/tasks', { agentKey: 'cto', title: `Compito ${marker}`, description: 'Descrizione della prova' });
  await asB('verbale', '/gates/G1/decisions', {
    decision: 'no_go',
    releasedVersion: 'v0.1 prova',
    ownerName: 'Proprietario B',
    reviewOn: '2027-01-15',
    reason: `Verbale ${marker}`,
    resubmitConditions: 'Rifare le prove',
    expectedVersion: 0,
  });

  // Rapporto degli agenti (in coda: nessun modello si chiama)
  progress.stage = 'Rapporto degli agenti (in coda: nessun modello si chiama)';
  progress.stage = 'rapporto';
  await requestAgentReport(db, async () => undefined, { organizationId: orgId, userId, taskKey: 'cto.system_report', now });

  // Modelli: catalogo, tetto, forzatura, chiamata negata, confronto
  progress.stage = 'Modelli: catalogo, tetto, forzatura, chiamata negata, confronto';
  const entry = (key: string, route: 'anthropic_bedrock' | 'anthropic_api') => ({
    key,
    label: `Modello ${marker} ${key}`,
    route,
    modelId: route === 'anthropic_api' ? `claude-${key}` : `eu.anthropic.${key}`,
    routeConfig: route === 'anthropic_api' ? {} : { awsRegion: 'eu-central-1' },
    retention: route === 'anthropic_api' ? 'standard' : 'zero',
    dpa: route !== 'anthropic_api',
    inputPricePerMTok: '3',
    outputPricePerMTok: '15',
    priceCurrency: 'USD',
    pricesAsOf: '2026-11-17',
    capabilities: { structuredOutput: true, maxContextTokens: 200000 },
  });
  const eu1 = idOf(await asB('voce eu 1', '/models/catalog', entry('alfa', 'anthropic_bedrock')), 'id');
  const eu2 = idOf(await asB('voce eu 2', '/models/catalog', entry('beta', 'anthropic_bedrock')), 'id');
  const us = idOf(await asB('voce us', '/models/catalog', entry('gamma', 'anthropic_api')), 'id');
  const assignment = { primaryEntryId: us, fallbackEntryId: null, effort: 'medium', expectedVersion: 0 };
  const refused = await ctx.api('/models/assignments/cmo', { method: 'PUT', body: assignment, session: b.session });
  const violations = (refused.json as { violations?: { taskKey: string; entryId: string; role: string }[] } | null)?.violations?.map(({ taskKey, entryId, role }) => ({ taskKey, entryId, role }));
  if (!violations?.length) throw new SeedError('violazioni della forzatura', refused.status, codeOf(refused));
  await asB('forzatura', '/models/assignments/cmo', { ...assignment, force: { reason: 'Prova di sicurezza', violations } }, 'PUT');
  progress.stage = 'chiamata negata';
  await recordDeniedModelCall(db, { organizationId: orgId, agentKey: 'cto', taskKey: 'cto.system_report', denyCode: 'BUDGET_NOT_SET', now });
  progress.stage = 'tetto di spesa';
  await insertModelBudgetVersion(db, {
    organizationId: orgId,
    userId,
    version: 1,
    monthlyLimitEur: '1000.00',
    dailyLimitEur: '500.00',
    perCallLimitEur: '5.00',
    usdEurRate: '0.92',
    alertThresholds: [50, 80],
    reason: 'Tetto della prova',
    now,
  });
  progress.stage = 'strada dei modelli';
  await declareModelProviderStatus(db, { organizationId: orgId, route: 'anthropic_bedrock', configured: true, now });
  const comparisonBody = { entryIds: [eu1, eu2], caseKeys: ['mail_triage'] };
  const preview = await asB('anteprima del confronto', '/models/comparisons/preview', comparisonBody);
  const maxCost = (preview.json as { maxCostEur?: string }).maxCostEur;
  await asB('confronto', '/models/comparisons', { ...comparisonBody, capEur: '100', expectedMaxCostEur: maxCost });
}
