import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { type SystemReportFacts, systemReportFactsSchema } from '@iconweave/contracts';
import { addDays, romeDate } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  readSystemReportFacts,
  readSystemReportFactsIn,
  sql as dsql,
  SYSTEM_REPORT_READ_TRANSACTION,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Dati in ingresso del rapporto tecnico del CTO su PostgreSQL reale. Tre cose da dimostrare:
// 1. con dati di prova pieni di nomi, email, importi, oggetti, messaggi d'errore e identificativi riconoscibili, il
//    JSON prodotto non ne contiene nessuno;
// 2. la forma è esattamente quella attesa (valori compresi);
// 3. tutto viene dalla stessa azienda.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };

/** Istante «reale» dei dati di prova; i dati del rapporto si leggono 25 ore dopo (così l'incerta supera le 24 ore). */
const REF = new Date(Math.floor(Date.now() / 1000) * 1000);
const NOW = new Date(REF.getTime() + 25 * 3_600_000);
const at = (hours: number) => new Date(REF.getTime() + hours * 3_600_000);
const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');

/** Stringhe riconoscibili che NON devono mai uscire nei dati del rapporto. */
const SECRET = {
  clientName: 'Rossi Costruzioni Riconoscibili',
  clientEmail: 'mario.rossi@cliente-riconoscibile.it',
  supplierName: 'Fornitore Bianchi Riconoscibile',
  supplierEmail: 'amministrazione@fornitore-riconoscibile.it',
  amount: '98765.43',
  amountComma: '98765,43',
  invoiceNumber: 'FATT-RICONOSCIBILE-77',
  subject: 'Offerta riservata Rossi',
  documentRef: 'issued:778899001',
  messageRef: 'gmail:18c0ffee7788',
  linkBase: 'https://iconweave-riconoscibile.example',
  modelId: 'modello-riconoscibile-1',
  freeError: 'Errore libero senza codice',
  ownerReason: 'Fermato dal proprietario per controllo',
  vat: '01234567891',
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const rows = await sql`select key, id from agents where organization_id = ${target.org}`;
    for (const row of rows) target.agents[row.key as string] = row.id as string;
  }
  await seedA();
  await seedB();
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

type Owner = typeof A;

async function ledger(owner: Owner, fields: { operation?: string; status: string; lastError?: string; payload?: object }): Promise<string> {
  const [row] = await sql`insert into external_action_ledger ${sql({
    organization_id: owner.org,
    logical_action_id: `azione-${randomBytes(4).toString('hex')}`,
    idempotency_key: hex(),
    operation_type: fields.operation ?? 'calendar.event.create',
    provider: fields.operation === 'mail.message.send' ? 'gmail-send' : 'google-calendar',
    agent_id: owner.agents.cfo as string,
    payload: sql.json((fields.payload ?? { calendarId: 'c' }) as never),
    payload_hash: hex(),
    risk_level: 'L1',
    policy_version: 1,
  })} returning id`;
  const id = row?.id as string;
  if (fields.status === 'PENDING') return id;
  await sql`update external_action_ledger set ${sql({ status: 'EXECUTING', lease_owner: 'w1', lease_expires_at: new Date(), attempt_count: 1 })} where id = ${id}`;
  await sql`update external_action_ledger set ${sql({ status: fields.status, last_error: fields.lastError ?? 'timeout' })} where id = ${id}`;
  return id;
}

/**
 * Esecuzione (importazione, posta, calendario) come la scrive il worker: nasce in coda, poi `running` con i campi
 * d'inizio, poi lo stato finale (i trigger non ammettono altro).
 */
async function run(table: string, identity: Record<string, unknown>, start: Record<string, unknown> | null, finish: Record<string, unknown> | null) {
  const [row] = await sql`insert into ${sql(table)} ${sql(identity as never)} returning id`;
  const id = row?.id as string;
  if (start) await sql`update ${sql(table)} set ${sql({ status: 'running', ...start } as never)} where id = ${id}`;
  if (finish) await sql`update ${sql(table)} set ${sql(finish as never)} where id = ${id}`;
}

async function deadline(owner: Owner, dueOn: string, status: 'open' | 'closed' = 'open'): Promise<void> {
  await sql`insert into deadlines ${sql({
    organization_id: owner.org,
    kind: 'manual',
    title: `Pagamento ${SECRET.clientName} ${SECRET.amountComma}`,
    due_on: dueOn,
    status,
    ...(status === 'closed' ? { closed_at: REF, closed_by: owner.user, closure_evidence: `Bonifico di ${SECRET.amount}` } : {}),
  })}`;
}

const today = romeDate(NOW);

async function seedA(): Promise<void> {
  const o = { organization_id: A.org };
  // Anagrafiche e documenti riconoscibili (non devono mai uscire).
  const [client] = await sql`insert into clients ${sql({ ...o, kind: 'company', name: SECRET.clientName, email: SECRET.clientEmail, vat_number: SECRET.vat })} returning id`;
  await sql`insert into suppliers ${sql({ ...o, kind: 'supplier', name: SECRET.supplierName, email: SECRET.supplierEmail })}`;
  await sql`insert into invoices ${sql({
    ...o,
    direction: 'issued',
    number: SECRET.invoiceNumber,
    fic_document_id: '778899001',
    issue_date: today,
    client_id: client?.id as string,
    net_amount: SECRET.amount,
    vat_amount: '0',
    total_amount: SECRET.amount,
    source_hash: 'h',
  })}`;

  // Arresto di emergenza attivo, con un motivo libero.
  await sql`insert into organization_controls ${sql({
    ...o,
    emergency_stop_active: true,
    last_change_reason: `${SECRET.ownerReason} ${SECRET.clientEmail}`,
    changed_by: A.user,
    changed_at: at(-0.5),
  })}`;

  // Scadenze: scaduta, oggi, entro 7 giorni, oltre, chiusa.
  await deadline(A, addDays(today, -1));
  await deadline(A, today);
  await deadline(A, addDays(today, 3));
  await deadline(A, addDays(today, 20));
  await deadline(A, addDays(today, -5), 'closed');

  // Fatture in Cloud: una completata con avvisi, poi una non riuscita (messaggio libero con un'email).
  const warning = (code: string) => ({ code, message: `Documento di ${SECRET.clientName} (${SECRET.clientEmail}) ${SECRET.amount}`, documentRef: SECRET.documentRef });
  await run(
    'import_runs',
    { ...o, source: 'fatture_in_cloud', trigger: 'schedule', requested_at: at(-72) },
    { started_at: at(-72), window_from: '2026-01-01', window_to: today },
    { status: 'completed', finished_at: at(-71.9), warnings: sql.json([warning('DOCUMENT_SKIPPED'), warning('CODICE_INVENTATO')]) },
  );
  await run(
    'import_runs',
    { ...o, source: 'fatture_in_cloud', trigger: 'manual', requested_by: A.user, requested_at: at(-24) },
    { started_at: at(-24), window_from: '2026-01-01' },
    {
      status: 'failed',
      outcome_code: 'UNAUTHORIZED',
      message: `Token rifiutato per ${SECRET.clientEmail}`,
      finished_at: at(-23.9),
      warnings: sql.json([warning('DOCUMENT_SKIPPED')]),
    },
  );

  // Posta (lead): completata con un avviso che cita un mittente.
  await run(
    'mail_runs',
    { ...o, purpose: 'leads', trigger: 'schedule', requested_at: at(-48) },
    { started_at: at(-48), window_from: at(-96), window_to: at(-48), scan_before: at(-48) },
    {
      status: 'completed',
      finished_at: at(-47.9),
      warnings: sql.json([{ code: 'MESSAGE_SKIPPED', message: `Mittente ${SECRET.clientEmail}: ${SECRET.subject}`, messageRef: SECRET.messageRef }]),
    },
  );

  // Calendario: una non riuscita con esito incerto, poi una accodata.
  await run(
    'calendar_sync_runs',
    { ...o, trigger: 'schedule', requested_at: at(-30) },
    { started_at: at(-30) },
    {
      status: 'failed',
      outcome_code: 'UNCERTAIN',
      message: `Evento di ${SECRET.clientName}`,
      finished_at: at(-29.9),
      warnings: sql.json([{ code: 'MANUAL_CHANGE_RESTORED', message: `Scadenza ${SECRET.clientName}`, deadlineId: randomUUID() }]),
    },
  );
  await run('calendar_sync_runs', { ...o, trigger: 'import', requested_at: at(0) }, null, null);

  // Registro delle azioni.
  await ledger(A, { status: 'FAILED', lastError: `RATE_LIMITED: troppe richieste per ${SECRET.clientEmail}` });
  await ledger(A, { status: 'FAILED', lastError: `${SECRET.freeError} per ${SECRET.clientName}` });
  await ledger(A, { status: 'FAILED', lastError: `CODICE_STRANO_X: ${SECRET.supplierName}` });
  await ledger(A, { status: 'UNKNOWN', lastError: `timeout verso ${SECRET.linkBase}` });
  await ledger(A, { status: 'PENDING' });
  await ledger(A, {
    operation: 'mail.message.send',
    status: 'FAILED',
    lastError: `REQUEST_REJECTED: rifiutata per ${SECRET.clientEmail}`,
    payload: { mailbox: 'mail:casella-configurata', to: [SECRET.clientEmail], subject: SECRET.subject, body: `Totale ${SECRET.amount}` },
  });

  // Consensi: uno in attesa, uno dato che scade entro 24 ore dal momento del rapporto.
  const approval = async (requestedAt: Date) => {
    const [row] = await sql`insert into approvals ${sql({
      ...o,
      logical_action_id: `email-${randomBytes(4).toString('hex')}`,
      idempotency_key: hex(),
      operation_type: 'mail.message.send',
      provider: 'gmail-send',
      agent_id: A.agents.cmo as string,
      payload: sql.json({ mailbox: 'mail:casella-configurata', to: [SECRET.clientEmail], subject: SECRET.subject, body: SECRET.amount }),
      payload_hash: hex(),
      risk_level: 'L2',
      policy_version: 1,
      max_cost_cents: 0,
      requested_at: requestedAt,
      presented_at: requestedAt,
      presentation: 'urgent', // presentata: fuori dal tetto, non è il caso provato qui
    })} returning id, version`;
    return row as { id: string; version: number };
  };
  await approval(at(-2));
  const given = await approval(at(-1));
  await sql`update approvals set ${sql({ status: 'APPROVED', version: given.version + 1, decided_by: A.user, decided_at: at(0), expires_at: at(48) })} where id = ${given.id}`;

  // Telegram: bot da riconfigurare, ultimo messaggio non riuscito, avvisi fermi.
  await sql`insert into notification_channel ${sql({
    ...o,
    configured: true,
    link_configured: true,
    declared_at: at(0),
    active_since: at(-240),
    reconfigure_code: 'BOT_BLOCKED',
    reconfigure_at: at(0),
    last_sent_at: at(-24),
  })}`;
  const messageId = randomUUID();
  await sql`insert into notification_messages ${sql({ id: messageId, ...o, logical_action_id: `notification:${messageId}`, link_base: SECRET.linkBase, created_at: at(-1) })}`;
  await sql`update notification_messages set ${sql({ status: 'failed', error_code: 'CHAT_NOT_FOUND', finished_at: at(-0.9) })} where id = ${messageId}`;
  for (const blocked of ['CAPABILITY_MISSING', null]) {
    const subject = randomUUID();
    await sql`insert into notifications ${sql({
      ...o,
      kind: 'approval_pending',
      key: `approval:${subject}`,
      subject_id: subject,
      status: 'pending',
      matured_at: at(-1),
      due_at: at(-1),
      blocked_code: blocked,
    })}`;
  }

  // Modelli: due strade dichiarate, una voce con identificativo riconoscibile, chiamate e forzature.
  await sql`insert into model_provider_status ${sql({ ...o, route: 'openai_chatgpt', configured: true, endpoints: [], reauthorization_required: true, declared_at: at(-1) })}`;
  await sql`insert into model_provider_status ${sql({ ...o, route: 'openai', configured: true, endpoints: ['eu', 'global'], declared_at: at(-1) })}`;
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
    values (${A.org}, 'voce-riconoscibile', ${`Etichetta ${SECRET.clientName}`}, 'openai_chatgpt', ${SECRET.modelId}, '{}'::jsonb,
      'standard', true, '0', '0', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, true, 1, ${A.user})
    returning id`;
  const [assignment] = await sql`
    insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
    values (${A.org}, ${A.agents.cto as string}, 1, ${entry?.id as string}, 'medium', ${A.user}) returning id`;
  const denied = (code: string) => sql`insert into model_calls ${sql({
    ...o,
    agent_key: 'cto',
    agent_id: A.agents.cto as string,
    task_key: 'cto.system_report',
    status: 'denied',
    deny_code: code,
    started_at: at(-3),
    finished_at: at(-3),
    duration_ms: 0,
  })}`;
  await denied('MODEL_NOT_ASSIGNED');
  await denied('CODICE_FUTURO');
  // Dalla migrazione 0024 ogni chiamata parte con la prenotazione su una versione del tetto di spesa.
  const [budget] = await sql`insert into model_budget_versions ${sql({
    ...o,
    version: 1,
    monthly_limit_eur: '120.00',
    daily_limit_eur: '8.00',
    per_call_limit_eur: '2.00',
    alert_thresholds: [50, 80],
    usd_eur_rate: '0.920000',
    reason: 'Tetto di prova',
    created_by: A.user,
  })} returning id`;
  const [call] = await sql`insert into model_calls ${sql({
    ...o,
    budget_version_id: budget?.id as string,
    reserved_eur: '0',
    agent_key: 'cto',
    agent_id: A.agents.cto as string,
    task_key: 'cto.system_report',
    data_class: 'internal',
    assignment_id: assignment?.id as string,
    entry_id: entry?.id as string,
    route: 'openai_chatgpt',
    model_id: SECRET.modelId,
    region: 'us',
    attempt: 1,
    status: 'started',
    started_at: at(-2),
  })} returning id`;
  await sql`update model_calls set ${sql({ status: 'failed', error_code: 'RATE_LIMITED', finished_at: at(-1.9), duration_ms: 360_000, cost_eur: '0' })} where id = ${call?.id as string}`;
  for (const createdAt of [at(-24), at(-24 * 31)]) {
    await sql`insert into model_data_class_overrides ${sql({
      ...o,
      agent_id: A.agents.cto as string,
      task_key: 'cto.coding',
      entry_id: entry?.id as string,
      assignment_id: assignment?.id as string,
      reason: `Motivo che cita ${SECRET.clientName}`,
      created_by: A.user,
      created_at: createdAt,
      expires_at: new Date(createdAt.getTime() + 720 * 3_600_000),
    })}`;
  }
}

async function seedB(): Promise<void> {
  const o = { organization_id: B.org };
  await sql`insert into organization_controls ${sql({ ...o, emergency_stop_active: false, last_change_reason: 'Ripresa', changed_by: B.user, changed_at: at(-5) })}`;
  await deadline(B, addDays(today, -2));
  await run(
    'import_runs',
    { ...o, source: 'fatture_in_cloud', trigger: 'schedule', requested_at: at(-10) },
    { started_at: at(-10), window_from: '2026-01-01' },
    {
      status: 'failed',
      outcome_code: 'NETWORK',
      message: 'Rete',
      finished_at: at(-9.9),
      warnings: sql.json([{ code: 'LIST_CHANGED', message: 'x', documentRef: null }]),
    },
  );
  await ledger(B, { status: 'UNKNOWN' });
}

const emptyRun = { configured: 'unknown', active: false, lastRun: null, failedLast7Days: 0 } as const;
const route = (name: string, fields: Partial<SystemReportFacts['connections']['models'][number]> = {}) => ({
  route: name,
  declared: false,
  configured: false,
  endpoints: [],
  reauthorizationRequired: false,
  declaredAt: null,
  lastCall: null,
  callsLast7Days: 0,
  failedLast7Days: 0,
  ...fields,
});
const iso = (date: Date) => date.toISOString();

describe('dati del rapporto tecnico', () => {
  it('forma e valori esatti per l’azienda A', async () => {
    const facts = await readSystemReportFacts(db, { organizationId: A.org, now: NOW });
    expect(facts).toEqual({
      schemaVersion: 2,
      generatedAt: iso(NOW),
      today,
      emergencyStop: { active: true, since: iso(at(-0.5)) },
      connections: {
        fattureInCloud: {
          configured: 'yes',
          active: false,
          lastRun: { status: 'failed', outcomeCode: 'UNAUTHORIZED', ruleCode: null, requestedAt: iso(at(-24)), finishedAt: iso(at(-23.9)) },
          failedLast7Days: 1,
        },
        mailLeads: {
          configured: 'yes',
          active: false,
          lastRun: { status: 'completed', outcomeCode: null, ruleCode: null, requestedAt: iso(at(-48)), finishedAt: iso(at(-47.9)) },
          failedLast7Days: 0,
        },
        mailF24: emptyRun,
        // UNCERTAIN non dice nulla della configurazione: resta «non noto»; l'ultima è quella accodata.
        calendar: {
          configured: 'unknown',
          active: true,
          lastRun: { status: 'queued', outcomeCode: null, ruleCode: null, requestedAt: iso(at(0)), finishedAt: null },
          failedLast7Days: 1,
        },
        mailSend: {
          configured: 'yes',
          lastAction: { status: 'FAILED', errorCode: 'REQUEST_REJECTED', createdAt: expect.any(String) },
          failedLast7Days: 1,
          uncertain: 0,
        },
        telegram: {
          configured: 'yes',
          linkConfigured: true,
          activeSince: iso(at(-240)),
          reconfigureRequired: true,
          reconfigureCode: 'BOT_BLOCKED',
          lastSentAt: iso(at(-24)),
          lastMessage: { status: 'failed', errorCode: 'CHAT_NOT_FOUND', createdAt: iso(at(-1)) },
          failedLast7Days: 1,
        },
        models: [
          route('anthropic_api'),
          route('anthropic_bedrock'),
          route('openai', { declared: true, configured: true, endpoints: ['global', 'eu'], declaredAt: iso(at(-1)) }),
          route('openrouter'),
          route('lmstudio'),
          route('openai_chatgpt', {
            declared: true,
            configured: true,
            reauthorizationRequired: true,
            declaredAt: iso(at(-1)),
            lastCall: { status: 'failed', code: 'RATE_LIMITED', startedAt: iso(at(-2)) },
            callsLast7Days: 1,
            failedLast7Days: 1,
          }),
        ],
      },
      ledger: {
        pending: 1,
        executing: 0,
        uncertain: 1,
        reconciling: 0,
        uncertainOver24h: 1,
        failedLast7Days: [
          { code: 'OTHER', count: 1 },
          { code: 'RATE_LIMITED', count: 1 },
          { code: 'REQUEST_REJECTED', count: 1 },
          { code: 'UNSPECIFIED', count: 1 },
        ],
      },
      approvals: {
        pending: 1,
        oldestPendingSince: iso(at(-2)),
        queued: 0,
        oldestQueuedHours: null,
        lastQueuedExpectedDay: null,
        approvedUsable: 1,
        approvedExpiringWithin24h: 1,
      },
      notifications: { waiting: 2, blocked: [{ code: 'CAPABILITY_MISSING', count: 1 }], uncertain: 0, failedLast7Days: 0, reconfigureRequired: true },
      modelCalls: {
        last7Days: [
          { status: 'denied', code: 'MODEL_NOT_ASSIGNED', count: 1 },
          { status: 'denied', code: 'OTHER', count: 1 },
          { status: 'failed', code: 'RATE_LIMITED', count: 1 },
        ],
      },
      modelOverrides: { active: 1, expired: 1 },
      deadlines: { open: 4, overdue: 1, dueToday: 1, dueNext7Days: 1 },
      runWarningsLast7Days: {
        fattureInCloud: [
          { code: 'DOCUMENT_SKIPPED', count: 2 },
          { code: 'OTHER', count: 1 },
        ],
        mail: [{ code: 'MESSAGE_SKIPPED', count: 1 }],
        calendar: [{ code: 'MANUAL_CHANGE_RESTORED', count: 1 }],
      },
    });
    // La forma è chiusa: lo schema rifiuta un campo in più a ogni livello.
    expect(systemReportFactsSchema.safeParse({ ...facts, note: 'x' }).success).toBe(false);
    expect(systemReportFactsSchema.safeParse({ ...facts, deadlines: { ...facts.deadlines, titoli: [] } }).success).toBe(false);
    expect(
      systemReportFactsSchema.safeParse({ ...facts, ledger: { ...facts.ledger, failedLast7Days: [{ code: 'Errore libero', count: 1 }] } }).success,
    ).toBe(false);
  });

  it('nessun nome, email, importo, oggetto, identificativo esterno, indirizzo o messaggio libero nel JSON', async () => {
    const text = JSON.stringify(await readSystemReportFacts(db, { organizationId: A.org, now: NOW }));
    const found = Object.entries(SECRET).filter(([, value]) => text.includes(value));
    expect(found).toEqual([]);
    // Nessuna chiocciola e nessun indirizzo web; nessun importo con decimali.
    expect(text).not.toMatch(/@|https?:\/\/|\d+[.,]\d{2}(?!\d)/);
    // Ogni stringa è un istante ISO, un giorno o un codice: nessun altro testo.
    const strings: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') strings.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(JSON.parse(text));
    expect(strings.length).toBeGreaterThan(20);
    for (const value of strings) {
      expect(value).toMatch(/^(\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}\.\d{3}Z)?|[A-Z][A-Z0-9_]*|[a-z][a-z0-9_]*)$/);
    }
  });

  it('isolamento: i dati di B sono solo di B, e quelli di A non cambiano per i dati di B', async () => {
    const facts = await readSystemReportFacts(db, { organizationId: B.org, now: NOW });
    expect(facts.emergencyStop).toEqual({ active: false, since: null });
    expect(facts.deadlines).toEqual({ open: 1, overdue: 1, dueToday: 0, dueNext7Days: 0 });
    expect(facts.connections.fattureInCloud).toEqual({
      configured: 'yes',
      active: false,
      lastRun: { status: 'failed', outcomeCode: 'NETWORK', ruleCode: null, requestedAt: iso(at(-10)), finishedAt: iso(at(-9.9)) },
      failedLast7Days: 1,
    });
    expect(facts.runWarningsLast7Days).toEqual({ fattureInCloud: [{ code: 'LIST_CHANGED', count: 1 }], mail: [], calendar: [] });
    expect(facts.ledger).toEqual({ pending: 0, executing: 0, uncertain: 1, reconciling: 0, uncertainOver24h: 1, failedLast7Days: [] });
    expect(facts.approvals).toEqual({ pending: 0, oldestPendingSince: null, queued: 0, oldestQueuedHours: null, lastQueuedExpectedDay: null, approvedUsable: 0, approvedExpiringWithin24h: 0 });
    expect(facts.notifications).toEqual({ waiting: 0, blocked: [], uncertain: 0, failedLast7Days: 0, reconfigureRequired: false });
    expect(facts.modelCalls).toEqual({ last7Days: [] });
    expect(facts.modelOverrides).toEqual({ active: 0, expired: 0 });
    expect(facts.connections.mailLeads).toEqual(emptyRun);
    expect(facts.connections.calendar).toEqual(emptyRun);
    expect(facts.connections.mailSend).toEqual({ configured: 'unknown', lastAction: null, failedLast7Days: 0, uncertain: 0 });
    expect(facts.connections.telegram).toEqual({
      configured: 'unknown',
      linkConfigured: null,
      activeSince: null,
      reconfigureRequired: false,
      reconfigureCode: null,
      lastSentAt: null,
      lastMessage: null,
      failedLast7Days: 0,
    });
    expect(facts.connections.models.every((r) => !r.declared && r.lastCall === null && r.callsLast7Days === 0)).toBe(true);
    // Un'azienda inesistente: tutto vuoto, nessun errore.
    const none = await readSystemReportFacts(db, { organizationId: randomUUID(), now: NOW });
    expect(none.deadlines.open).toBe(0);
    expect(none.emergencyStop.active).toBe(false);
  });

  it('le finestre seguono l’orologio: 8 giorni dopo gli errori recenti non contano più', async () => {
    const later = new Date(REF.getTime() + 8 * 86_400_000);
    const facts = await readSystemReportFacts(db, { organizationId: A.org, now: later });
    expect(facts.connections.fattureInCloud.failedLast7Days).toBe(0);
    expect(facts.runWarningsLast7Days.fattureInCloud).toEqual([]);
    expect(facts.modelCalls.last7Days).toEqual([]);
    expect(facts.approvals.approvedUsable).toBe(0);
  });

  it('la lettura avviene in una transazione di sola lettura', async () => {
    let cause: unknown = null;
    try {
      await db.transaction(async (tx) => {
        await readSystemReportFactsIn(tx, { organizationId: A.org, now: NOW });
        await tx.execute(dsql`insert into deadlines (organization_id, kind, title, due_on) values (${A.org}, 'manual', 'x', '2026-01-01')`);
      }, SYSTEM_REPORT_READ_TRANSACTION);
    } catch (error) {
      cause = (error as { cause?: unknown }).cause ?? error;
    }
    expect((cause as { code?: string } | null)?.code).toBe('25006'); // read_only_sql_transaction
  });
});
