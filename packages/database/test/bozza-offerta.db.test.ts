import { randomUUID } from 'node:crypto';
import { checkLeadQualification, checkOfferDraft, type LeadQualificationReportOutput, type OfferDraftReportOutput } from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  createDatabase,
  type Database,
  OfferDraftCatalogEmpty,
  OfferDraftCatalogTooLarge,
  OfferDraftSubjectClosed,
  OfferDraftSubjectMissing,
  readOfferDraftFacts,
  recordDeniedModelCall,
  requestAgentReport,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Listino dei servizi, contenuto delle offerte e bozza d'offerta del CMO (migrazione 0029) su PostgreSQL reale: listino
// senza cancellazioni con le voci usate bloccate; righe d'offerta con l'importo di riga e il totale verificati dal
// database, l'istantanea della voce, nessun cambio fuori dalla bozza; la trattativa come soggetto del rapporto; i dati
// minimi letti dal codice.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };
type Owner = typeof A;
const TASK = 'cmo.offer_draft';
const INPUT = { schemaVersion: 1 };
const OUTPUT: OfferDraftReportOutput = {
  subject: 'Offerta',
  body: 'Buongiorno,\nla nostra proposta.\n\nIl team commerciale',
  items: [{ code: 'WEB', quantity: 1, note: null }],
  openQuestions: [],
  assumptions: [],
};
const send = async () => undefined;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const rows = await sql`select key, id from agents where organization_id = ${target.org}`;
    for (const row of rows) target.agents[row.key as string] = row.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

/** Messaggio, vincolo e codice SQLSTATE del rifiuto. */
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

let codeCounter = 0;
async function catalogItem(owner: Owner, fields: Record<string, unknown> = {}): Promise<{ id: string; code: string }> {
  codeCounter += 1;
  const code = (fields.code as string | undefined) ?? `VOCE-${codeCounter}`;
  const [row] = await sql`insert into service_catalog_items ${sql({
    organization_id: owner.org,
    code,
    description: `Servizio ${codeCounter}`,
    unit_amount: '100.00',
    currency: 'EUR',
    unit: 'forfait',
    kind: 'work',
    // Dalla migrazione 0035 una voce nuova ha l'aliquota: qui 0 con la natura N2.2 (IVA zero, totale = imponibile).
    vat_rate: 0,
    vat_nature: 'N2.2',
    created_by: owner.user,
    updated_by: owner.user,
    ...fields,
  } as never)} returning id, code`;
  return { id: row?.id as string, code: row?.code as string };
}

async function client(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into clients ${sql({ organization_id: owner.org, kind: 'company', name: 'Cliente Srl', ...fields } as never)} returning id`;
  return row?.id as string;
}

async function opportunity(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const clientId = (fields.client_id as string | undefined) ?? (await client(owner));
  const [row] = await sql`insert into opportunities ${sql({
    organization_id: owner.org,
    client_id: clientId,
    title: 'Gestionale',
    stage: 'open',
    ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

let versionCounter = 0;
async function proposal(owner: Owner, opportunityId: string, fields: Record<string, unknown> = {}): Promise<string> {
  versionCounter += 1;
  const [row] = await sql`insert into proposals ${sql({
    organization_id: owner.org,
    opportunity_id: opportunityId,
    version: versionCounter,
    amount: '0',
    ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

/** Versione con righe nella stessa transazione (il totale si controlla alla fine). */
async function proposalWithItems(
  owner: Owner,
  opportunityId: string,
  amount: string,
  items: Array<Record<string, unknown>>,
  currency = 'EUR',
): Promise<string> {
  return sql.begin(async (tx) => {
    versionCounter += 1;
    const [row] = await tx`insert into proposals ${tx({
      organization_id: owner.org,
      opportunity_id: opportunityId,
      version: versionCounter,
      amount,
      currency,
      vat_amount: '0.00',
      gross_amount: amount,
    } as never)} returning id`;
    const id = row?.id as string;
    let position = 0;
    for (const item of items) {
      position += 1;
      const vat = { vat_rate: 0, vat_nature: 'N2.2', line_net_amount: item.line_amount };
      await tx`insert into proposal_items ${tx({ organization_id: owner.org, proposal_id: id, position, ...vat, ...item } as never)}`;
    }
    return id;
  }) as Promise<string>;
}

const free = (fields: Record<string, unknown> = {}) => ({
  description: 'Formazione',
  quantity: '2',
  unit: 'ora',
  unit_amount: '80.00',
  line_amount: '160.00',
  kind: 'work',
  vat_rate: 0,
  vat_nature: 'N2.2',
  line_net_amount: (fields.line_amount as string | undefined) ?? '160.00',
  ...fields,
});

describe('listino dei servizi', () => {
  it('codice, unità, valuta e importo controllati; codice unico per azienda (non tra aziende)', async () => {
    expect(await rejection(catalogItem(A, { code: 'web ecom' }))).toMatch(/service_catalog_items_code_ck/);
    expect(await rejection(catalogItem(A, { unit: 'settimana' }))).toMatch(/service_catalog_items_unit_ck/);
    expect(await rejection(catalogItem(A, { unit_amount: '-1' }))).toMatch(/service_catalog_items_unit_amount_ck/);
    expect(await rejection(catalogItem(A, { currency: 'eu' }))).toMatch(/service_catalog_items_currency_ck/);
    expect(await rejection(catalogItem(A, { description: 'due\nrighe' }))).toMatch(/service_catalog_items_description_ck/);
    await catalogItem(A, { code: 'DOPPIO' });
    expect(await rejection(catalogItem(A, { code: 'DOPPIO' }))).toMatch(/service_catalog_items_code_uq/);
    await catalogItem(B, { code: 'DOPPIO' });
  });

  it('l’autore è un utente della stessa azienda', async () => {
    expect(await rejection(catalogItem(A, { created_by: B.user }))).toMatch(/service_catalog_items_created_by_fkey/);
  });

  it('nessuna cancellazione; una voce non usata cambia tutto', async () => {
    const item = await catalogItem(A);
    expect(await rejection(sql`delete from service_catalog_items where id = ${item.id}`)).toMatch(/non si cancella/);
    await sql`update service_catalog_items set unit_amount = '120.00', code = ${`${item.code}-B`}, unit = 'ora' where id = ${item.id}`;
  });

  it('una voce usata in un’offerta non cambia codice, importo, valuta né unità; descrizione e attiva sì', async () => {
    const item = await catalogItem(A, { unit_amount: '50.00', description: 'Assistenza' });
    const op = await opportunity(A);
    await proposalWithItems(A, op, '100.00', [
      { catalog_item_id: item.id, kind: 'work', code: item.code, description: 'Assistenza', quantity: '2', unit: 'forfait', unit_amount: '50.00', line_amount: '100.00' },
    ]);
    for (const change of [{ unit_amount: '60.00' }, { code: `${item.code}-X` }, { currency: 'USD' }, { unit: 'ora' }]) {
      expect(await rejection(sql`update service_catalog_items set ${sql(change as never)} where id = ${item.id}`)).toMatch(/già usata.*23001/s);
    }
    await sql`update service_catalog_items set description = 'Assistenza annuale', active = false, notes = 'Sostituita' where id = ${item.id}`;
  });
});

describe('contenuto delle offerte', () => {
  it('oggetto su una riga, testo con il suo tetto', async () => {
    const op = await opportunity(A);
    expect(await rejection(proposal(A, op, { subject: 'a\nb' }))).toMatch(/proposals_subject_ck/);
    expect(await rejection(proposal(A, op, { body: '   ' }))).toMatch(/proposals_body_ck/);
    expect(await rejection(proposal(A, op, { body: 'x'.repeat(20001) }))).toMatch(/proposals_body_ck/);
    await proposal(A, op, { subject: 'Offerta', body: 'Testo', amount: '10' });
  });

  it('importo di riga = quantità × importo unitario, half-up al centesimo', async () => {
    const op = await opportunity(A);
    // 1.5 × 33.33 = 49.995 ⇒ 50.00
    await proposalWithItems(A, op, '50.00', [free({ quantity: '1.5', unit_amount: '33.33', line_amount: '50.00' })]);
    expect(await rejection(proposalWithItems(A, op, '49.99', [free({ quantity: '1.5', unit_amount: '33.33', line_amount: '49.99' })]))).toMatch(
      /proposal_items_line_amount_ck/,
    );
    expect(await rejection(proposalWithItems(A, op, '0', [free({ quantity: '0', line_amount: '0' })]))).toMatch(/proposal_items_quantity_ck/);
  });

  it('con righe, l’importo della versione è la loro somma (controllata a fine transazione); senza righe resta a mano', async () => {
    const op = await opportunity(A);
    await proposalWithItems(A, op, '240.00', [free(), free({ quantity: '1', line_amount: '80.00' })]);
    expect(await rejection(proposalWithItems(A, op, '200.00', [free(), free({ quantity: '1', line_amount: '80.00' })]))).toMatch(
      /proposals_items_total/,
    );
    await proposal(A, op, { amount: '999.00' });
  });

  it('una riga dal listino copia la voce: attiva, nella valuta della versione, con codice, descrizione, unità e importo', async () => {
    const op = await opportunity(A);
    const item = await catalogItem(A, { unit_amount: '75.00', description: 'Hosting', unit: 'mese' });
    const snapshot = { catalog_item_id: item.id, kind: 'work', code: item.code, description: 'Hosting', quantity: '12', unit: 'mese', unit_amount: '75.00', line_amount: '900.00' };
    await proposalWithItems(A, op, '900.00', [snapshot]);
    expect(await rejection(proposalWithItems(A, op, '960.00', [{ ...snapshot, unit_amount: '80.00', line_amount: '960.00' }]))).toMatch(
      /copia codice, descrizione, unità, importo, tipo/,
    );
    const usd = await catalogItem(A, { currency: 'USD' });
    expect(
      await rejection(
        proposalWithItems(A, op, '100.00', [
          { catalog_item_id: usd.id, kind: 'work', code: usd.code, description: `Servizio ${codeCounter}`, quantity: '1', unit: 'forfait', unit_amount: '100.00', line_amount: '100.00' },
        ]),
      ),
    ).toMatch(/è in USD e l'offerta in EUR/);
    const inactive = await catalogItem(A, { active: false });
    expect(
      await rejection(
        proposalWithItems(A, op, '100.00', [
          { catalog_item_id: inactive.id, kind: 'work', code: inactive.code, description: `Servizio ${codeCounter}`, quantity: '1', unit: 'forfait', unit_amount: '100.00', line_amount: '100.00' },
        ]),
      ),
    ).toMatch(/inesistente o non attiva/);
    const other = await catalogItem(B);
    expect(
      await rejection(
        proposalWithItems(A, op, '100.00', [
          { catalog_item_id: other.id, kind: 'work', code: other.code, description: `Servizio ${codeCounter}`, quantity: '1', unit: 'forfait', unit_amount: '100.00', line_amount: '100.00' },
        ]),
      ),
    ).toMatch(/proposal_items_catalog_item_id_fkey|inesistente o non attiva/);
  });

  it('fuori dalla bozza contenuto e righe non cambiano; un’offerta non si cancella e non cambia identità', async () => {
    const op = await opportunity(A);
    const id = await proposalWithItems(A, op, '160.00', [free()]);
    // In bozza le righe cambiano (con il totale coerente a fine transazione).
    await sql.begin(async (tx) => {
      await tx`update proposal_items set quantity = '1', line_amount = '80.00', line_net_amount = '80.00' where proposal_id = ${id}`;
      await tx`update proposals set amount = '80.00', gross_amount = '80.00' where id = ${id}`;
    });
    await sql`update proposals set status = 'sent', sent_at = now() where id = ${id}`;
    expect(await rejection(sql`update proposals set subject = 'Nuovo' where id = ${id}`)).toMatch(/non è più una bozza/);
    expect(await rejection(sql`update proposals set amount = '1' where id = ${id}`)).toMatch(/non è più una bozza/);
    expect(await rejection(sql`update proposal_items set description = 'Altro' where proposal_id = ${id}`)).toMatch(/non è più una bozza/);
    expect(await rejection(sql`delete from proposal_items where proposal_id = ${id}`)).toMatch(/non è più una bozza/);
    expect(
      await rejection(
        sql`insert into proposal_items ${sql({ organization_id: A.org, proposal_id: id, position: 2, ...free() } as never)}`,
      ),
    ).toMatch(/non è più una bozza/);
    // Lo stato prosegue.
    await sql`update proposals set status = 'accepted' where id = ${id}`;
    expect(await rejection(sql`delete from proposals where id = ${id}`)).toMatch(/non si cancella/);
    expect(await rejection(sql`update proposals set version = 99 where id = ${id}`)).toMatch(/identità/);
  });

  it('la riga è della stessa azienda dell’offerta', async () => {
    const op = await opportunity(A);
    const id = await proposal(A, op, { amount: '5' });
    expect(
      await rejection(sql`insert into proposal_items ${sql({ organization_id: B.org, proposal_id: id, position: 1, ...free() } as never)}`),
    ).toMatch(/proposal_items_proposal_id_fkey/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Bozza d'offerta del CMO: la trattativa come soggetto
// ---------------------------------------------------------------------------------------------------------------

async function queued(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: owner.org,
    agent_id: owner.agents.cmo as string,
    task_key: TASK,
    requested_by: owner.user,
    requested_at: new Date(Date.now() - 60_000),
    ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

const set = (id: string, fields: Record<string, unknown>) => sql`update agent_reports set ${sql(fields as never)} where id = ${id}`;

async function closeActive(): Promise<void> {
  await sql`update agent_reports set status = 'failed', outcome_code = 'QUEUE_EXPIRED', finished_at = now() + interval '1 second'
    where organization_id in (${A.org}, ${B.org}) and status = 'queued'`;
  await sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', lease_until = null,
      finished_at = greatest(now(), started_at) + interval '1 second'
    where organization_id in (${A.org}, ${B.org}) and status = 'running'`;
}

const running = () => ({
  status: 'running',
  started_at: new Date(),
  lease_until: new Date(Date.now() + 60_000),
  input: sql.json(INPUT),
  input_hash: payloadHash(INPUT),
});

async function modelEntry(owner: Owner): Promise<string> {
  const [row] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
    values (${owner.org}, ${`voce-${randomUUID().slice(0, 8)}`}, 'Modello di prova', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5',
      '{"awsRegion": "eu-west-1"}'::jsonb, 'standard', true, '5', '25', 'USD', '2026-11-17',
      '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, true, 1, ${owner.user})
    returning id`;
  return row?.id as string;
}

async function complete(owner: Owner, id: string, taskKey: string, output: unknown, checks: unknown, finishedAt = new Date(Date.now() + 1000)) {
  const call = await recordDeniedModelCall(db, {
    organizationId: owner.org,
    agentKey: 'cmo',
    taskKey,
    denyCode: 'MODEL_NOT_ASSIGNED',
    agentId: owner.agents.cmo as string,
    now: new Date(),
  });
  return set(id, {
    status: 'completed',
    finished_at: finishedAt,
    lease_until: null,
    output: sql.json(output as never),
    output_checks: checks === null ? null : sql.json(checks as never),
    model_call_ids: [call],
    model_entry_id: await modelEntry(owner),
    region: 'eu',
    forced: false,
    estimated_cost: '0.0100',
    currency: 'USD',
  });
}

describe('rapporto con la trattativa', () => {
  afterEach(closeActive);

  it('chiave esterna composta, indici separati, trattativa obbligatoria solo per la bozza', async () => {
    const [fk] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'agent_reports_opportunity_id_fkey'`;
    expect(fk?.def).toBe('FOREIGN KEY (organization_id, opportunity_id) REFERENCES opportunities(organization_id, id)');
    const [index] = await sql`select indexdef from pg_indexes where indexname = 'agent_reports_active_opportunity_uq'`;
    expect(index?.indexdef).toMatch(/\(organization_id, task_key, opportunity_id\) WHERE .*opportunity_id IS NOT NULL/);
    expect(await rejection(queued(A))).toMatch(/agent_reports_subject_ck/);
    const op = await opportunity(A);
    expect(await rejection(queued(A, { agent_id: A.agents.cto, task_key: 'cto.system_report', opportunity_id: op }))).toMatch(
      /agent_reports_subject_ck/,
    );
    const opB = await opportunity(B);
    expect(await rejection(queued(A, { opportunity_id: opB }))).toMatch(/agent_reports_opportunity_id_fkey/);
  });

  it('una in corso per trattativa; due trattative insieme; la trattativa non cambia; mai pianificata', async () => {
    const [one, two] = [await opportunity(A), await opportunity(A)];
    const id = await queued(A, { opportunity_id: one });
    expect(await rejection(queued(A, { opportunity_id: one }))).toMatch(/agent_reports_active_opportunity_uq/);
    await queued(A, { opportunity_id: two });
    expect(await rejection(set(id, { ...running(), opportunity_id: two }))).toMatch(/l'identità del rapporto non cambia/);
    const withoutGuard = await rejection(
      sql.begin(async (tx) => {
        await tx`alter table agent_reports disable trigger agent_reports_guard`;
        await tx`insert into agent_reports ${tx({
          organization_id: A.org,
          agent_id: A.agents.cmo as string,
          task_key: TASK,
          requested_by: A.user,
          opportunity_id: one,
          origin: 'scheduled',
          scheduled_for: '2026-11-19',
        } as never)}`;
      }),
    );
    expect(withoutGuard).toMatch(/agent_reports_subject_origin_ck/);
  });

  it('esito dei controlli obbligatorio per la bozza completata', async () => {
    const op = await opportunity(A);
    const id = await queued(A, { opportunity_id: op });
    await set(id, running());
    expect(await rejection(complete(A, id, TASK, OUTPUT, null))).toMatch(/agent_reports_output_checks_ck/);
    await complete(A, id, TASK, OUTPUT, checkOfferDraft(OUTPUT, INPUT));
  });

  it('richiesta: trattativa obbligatoria, dell’azienda, aperta; una alla volta', async () => {
    const now = new Date();
    const code = async (promise: Promise<unknown>) => {
      try {
        await promise;
      } catch (error) {
        return error instanceof AgentReportError ? error.code : String(error);
      }
      return 'nessun errore';
    };
    const op = await opportunity(A);
    const opB = await opportunity(B);
    const lost = await opportunity(A, { stage: 'lost', lost_reason: 'Prezzo' });
    expect(await code(requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, now }))).toBe('AGENT_REPORT_SUBJECT_REQUIRED');
    expect(
      await code(requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: 'ceo.briefing', opportunityId: op, now })),
    ).toBe('AGENT_REPORT_SUBJECT_NOT_ALLOWED');
    expect(await code(requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, opportunityId: opB, now }))).toBe(
      'AGENT_REPORT_SUBJECT_NOT_FOUND',
    );
    expect(await code(requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, opportunityId: lost, now }))).toBe(
      'AGENT_REPORT_SUBJECT_CLOSED',
    );
    const first = await requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, opportunityId: op, now });
    expect(first).toMatchObject({ status: 'queued', opportunityId: op, leadId: null, mailCandidateId: null });
    const again = await requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, opportunityId: op, now }).catch(
      (error: unknown) => error,
    );
    expect(again).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: first.id });
  });
});

describe('dati della trattativa inviati al modello', () => {
  it('solo i dati minimi: ragione sociale, qualificazione superata, versioni con i codici, listino attivo nella valuta', async () => {
    const now = new Date('2026-11-19T09:00:00Z');
    const clientA = await client(A, {
      name: 'Zefiro Logistica Srl',
      email: 'amministrazione@zefiro.it',
      phone: '+39 081 7654321',
      vat_number: '01234567890',
      address: 'Via Roma 1',
    });
    const [leadRow] = await sql`insert into leads (organization_id, source, received_at, legal_basis, contact_name, company_name, email, phone)
      values (${A.org}, 'email', now(), 'Richiesta del contatto', 'Laura Fenzi', 'Zefiro', 'laura@zefiro.it', '+39 333 1112223') returning id`;
    const leadId = leadRow?.id as string;
    const op = await opportunity(A, { client_id: clientA, lead_id: leadId, estimated_value: '12000', currency: 'CHF', expected_close_date: '2026-12-31' });
    // Qualificazioni del lead: la più recente ha i controlli falliti, quella prima li ha superati.
    const good: LeadQualificationReportOutput = {
      fit: 'alta',
      need: 'Gestionale per tre magazzini.',
      context: 'Arrivato dalla posta.',
      missingInfo: ['Quanti utenti?'],
      nextStep: 'preparare_offerta',
      risks: ['Un rischio che non esce'],
      draft: null,
    };
    const bad: LeadQualificationReportOutput = { ...good, need: 'Bisogno con 4321 numeri inventati.' };
    const older = await queued(A, { task_key: 'cmo.lead_qualification', lead_id: leadId, requested_at: new Date(Date.now() - 120_000) });
    await set(older, running());
    await complete(A, older, 'cmo.lead_qualification', good, checkLeadQualification(good, { x: 1 }));
    const newer = await queued(A, { task_key: 'cmo.lead_qualification', lead_id: leadId });
    await set(newer, running());
    const badChecks = checkLeadQualification(bad, { x: 1 });
    expect(badChecks.passed).toBe(false);
    await complete(A, newer, 'cmo.lead_qualification', bad, badChecks, new Date(Date.now() + 60_000));

    // Listino in franchi (le altre prove usano gli euro): attive e non, altre valute.
    const web = await catalogItem(A, { code: 'WEB-ECOM', description: 'Negozio online', unit_amount: '7500.00', currency: 'CHF' });
    await catalogItem(A, { code: 'MAN-12', description: 'Manutenzione', unit: 'mese', unit_amount: '150.00', currency: 'CHF', kind: 'product' });
    await catalogItem(A, { code: 'VECCHIA', active: false, currency: 'CHF' });
    await catalogItem(A, { code: 'IN-DOLLARI', currency: 'USD' });
    await proposalWithItems(A, op, '7660.00', [
      { catalog_item_id: web.id, kind: 'work', code: 'WEB-ECOM', description: 'Negozio online', quantity: '1', unit: 'forfait', unit_amount: '7500.00', line_amount: '7500.00' },
      free({ description: 'Riga libera senza codice' }),
    ], 'CHF');

    const facts = await readOfferDraftFacts(db, { organizationId: A.org, opportunityId: op, now });
    const text = JSON.stringify(facts);
    for (const secret of ['@zefiro.it', '7654321', '1112223', '01234567890', 'Via Roma', 'Laura', 'Richiesta del contatto', 'non esce']) {
      expect(text).not.toContain(secret);
    }
    expect(facts.opportunity).toEqual({ title: 'Gestionale', stage: 'open', estimatedValue: '12000.00', currency: 'CHF', expectedCloseDate: '2026-12-31' });
    expect(facts.counterparty).toEqual({ clientKind: 'company', companyName: 'Zefiro Logistica Srl', personNameWithheld: false });
    expect(facts.lead?.source).toBe('email');
    expect(facts.lead?.qualification).toMatchObject({ fit: 'alta', need: 'Gestionale per tre magazzini.', missingInfo: ['Quanti utenti?'] });
    expect(facts.previousVersions).toEqual([
      expect.objectContaining({ status: 'draft', amount: '7660.00', currency: 'CHF', itemCodes: ['WEB-ECOM'] }),
    ]);
    expect(facts.previousVersionsTotal).toBe(1);
    expect(facts.catalog).toEqual({
      currency: 'CHF',
      items: [
        { code: 'MAN-12', description: 'Manutenzione', unit: 'mese', unitAmount: '150.00', kind: 'product' },
        { code: 'WEB-ECOM', description: 'Negozio online', unit: 'forfait', unitAmount: '7500.00', kind: 'work' },
      ],
    });
    expect(facts.today).toBe('2026-11-19');
  });

  it('cliente persona fisica ⇒ il nome non esce (l’azienda del lead sì, se c’è)', async () => {
    const person = await client(A, { kind: 'person', name: 'Mario Bianchi' });
    const op = await opportunity(A, { client_id: person });
    const facts = await readOfferDraftFacts(db, { organizationId: A.org, opportunityId: op, now: new Date() });
    expect(facts.counterparty).toEqual({ clientKind: 'person', companyName: null, personNameWithheld: true });
    expect(JSON.stringify(facts)).not.toContain('Bianchi');
    expect(facts.lead).toBeNull();
  });

  it('trattativa chiusa, di un’altra azienda, listino vuoto o troppo lungo: nessun dato', async () => {
    const won = await opportunity(A, { stage: 'won' });
    await expect(readOfferDraftFacts(db, { organizationId: A.org, opportunityId: won, now: new Date() })).rejects.toBeInstanceOf(OfferDraftSubjectClosed);
    const opB = await opportunity(B, { currency: 'JPY' });
    await expect(readOfferDraftFacts(db, { organizationId: A.org, opportunityId: opB, now: new Date() })).rejects.toBeInstanceOf(
      OfferDraftSubjectMissing,
    );
    // B non ha voci attive in yen.
    await expect(readOfferDraftFacts(db, { organizationId: B.org, opportunityId: opB, now: new Date() })).rejects.toBeInstanceOf(
      OfferDraftCatalogEmpty,
    );
    const gbp = await opportunity(A, { currency: 'GBP' });
    await sql`insert into service_catalog_items (organization_id, code, description, unit_amount, currency, unit, kind, vat_rate, created_by, updated_by)
      select ${A.org}, 'GBP-' || g, 'Voce ' || g, 1, 'GBP', 'pezzo', 'product', 22, ${A.user}, ${A.user} from generate_series(1, 101) as g`;
    await expect(readOfferDraftFacts(db, { organizationId: A.org, opportunityId: gbp, now: new Date() })).rejects.toBeInstanceOf(
      OfferDraftCatalogTooLarge,
    );
  });
  it('titolo della trattativa ripulito: indirizzi, telefoni e importi non escono (puntata 81)', async () => {
    await catalogItem(A, { code: 'TITOLO-SEK', currency: 'SEK' });
    const op = await opportunity(A, { title: 'Gestionale per laura@zefiro.it, tel. 333 1112223, 7.500 €', currency: 'SEK' });
    const facts = await readOfferDraftFacts(db, { organizationId: A.org, opportunityId: op, now: new Date() });
    expect(facts.opportunity.title).toBe('Gestionale per [indirizzo omesso], tel. [numero omesso], [importo omesso]');
  });
});
