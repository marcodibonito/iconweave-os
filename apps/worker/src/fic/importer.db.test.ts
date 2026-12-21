import { HOSTILE_TEXTS } from '@iconweave/core';
import { and, eq, readConnectionHealth, schema, seedOwner, sql } from '@iconweave/database';
import { setEmergencyStop } from '@iconweave/integrations';
import { FakeFattureInCloud, issuedDocument, receivedDocument } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  databaseText,
  FAKE_COMPANY,
  FAKE_TOKEN,
  type FicBench,
  grantFicReads,
  importerFor,
  queueRun,
  startFicBench,
} from '../testing/fic-bench.js';
import { grantMailReads, mailImporterFor, queueMailRun } from '../testing/mail-bench.js';

// Importazione da Fatture in Cloud su PostgreSQL reale, contro il servizio finto (nessuna rete, nessun servizio vero).
// Ogni gruppo usa la sua azienda di prova, così i casi non si disturbano.

const { invoices, invoicePayments, deadlines, clients, suppliers, importRuns, auditEvents, externalActionLedger } = schema;

let bench: FicBench;

beforeAll(async () => {
  bench = await startFicBench();
});

afterAll(async () => {
  await bench?.close();
});

/** Una nuova azienda con il suo proprietario (e, se indicato, la capability). */
async function company(granted = true): Promise<{ org: string; user: string }> {
  const suffix = Math.random().toString(36).slice(2, 8);
  const seeded = await seedOwner(bench.db, { organizationName: `Prova ${suffix}`, email: `${suffix}@example.test`, fullName: 'P' });
  if (granted) await grantFicReads(bench, seeded.organizationId, seeded.userId);
  return { org: seeded.organizationId, user: seeded.userId };
}

const fake = () => new FakeFattureInCloud({ token: FAKE_TOKEN, companyId: FAKE_COMPANY });

async function importOnce(org: string, user: string | null, setup: ReturnType<typeof importerFor>) {
  const runId = await queueRun(bench, org, user);
  const row = await setup.importer.run({ organizationId: org, runId });
  if (!row) throw new Error('Esecuzione non trovata');
  return row;
}

const invoicesOf = (org: string) => bench.db.select().from(invoices).where(eq(invoices.organizationId, org)).orderBy(invoices.ficDocumentId, invoices.direction);
const paymentsOf = (org: string) =>
  bench.db.select().from(invoicePayments).where(eq(invoicePayments.organizationId, org)).orderBy(invoicePayments.ficPaymentId);
const deadlinesOf = (org: string) =>
  bench.db.select().from(deadlines).where(eq(deadlines.organizationId, org)).orderBy(deadlines.createdAt, deadlines.dueOn);

beforeEach(() => {
  bench.clock.set('2026-11-13T08:00:00.000Z');
});

describe('prima importazione e ripetizione', () => {
  it('fatture emesse, note di credito, documenti ricevuti con rate e scadenze; letture via Gateway senza ledger', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put(
      'issued',
      issuedDocument({ id: 1, payments: [{ amount: 61, due_date: '2026-12-15' }, { amount: 61, due_date: '2027-01-15' }] }),
      issuedDocument({ id: 2, type: 'credit_note', amount_net: 10, amount_vat: 2.2, amount_gross: 12.2, payments: [{ amount: 12.2 }] }),
    );
    setup.service.put('received', receivedDocument({ id: 1 }));

    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({
      status: 'completed',
      outcomeCode: null,
      windowFrom: '2025-01-01',
      windowTo: '2026-11-13',
      documentsRead: 3,
      documentsCreated: 3,
      documentsUnchanged: 0,
      entitiesCreated: 2,
      deadlinesCreated: 3,
    });

    const rows = await invoicesOf(org);
    expect(rows.map((r) => [r.direction, r.ficDocumentId, r.documentType, r.number, r.totalAmount])).toEqual([
      ['issued', '1', 'invoice', '1/A', '122.00'],
      ['received', '1', 'invoice', 'R-1', '61.00'],
      ['issued', '2', 'credit_note', '2/A', '12.20'],
    ]);
    // Lo stesso identificativo remoto tra emesse e ricevute: due fatture distinte.
    const payments = await paymentsOf(org);
    expect(payments).toHaveLength(4);

    const open = await deadlinesOf(org);
    expect(open.map((d) => [d.kind, d.dueOn, d.noticeDays, d.status, d.originTable])).toEqual([
      ['supplier_payment', '2026-11-30', 7, 'open', 'invoice_payments'],
      ['invoice_collection', '2026-12-15', 7, 'open', 'invoice_payments'],
      ['invoice_collection', '2027-01-15', 7, 'open', 'invoice_payments'],
    ]);
    expect(open.map((d) => d.title)).toEqual([
      'Pagamento fattura R-1 · Hosting Spa',
      'Incasso fattura 1/A · Rossi Srl',
      'Incasso fattura 1/A · Rossi Srl',
    ]);
    expect(open.every((d) => d.ownerUserId === user)).toBe(true);

    // Controparti create e segnate con l'esecuzione
    const [client] = await bench.db.select().from(clients).where(eq(clients.organizationId, org));
    expect(client).toMatchObject({ ficClientId: '1001', vatNumber: '12345678903', status: 'active', importRunId: run.id });
    const [supplier] = await bench.db.select().from(suppliers).where(eq(suppliers.organizationId, org));
    expect(supplier).toMatchObject({ ficSupplierId: '2001', kind: 'supplier', importRunId: run.id });
    expect((run.warnings as { code: string }[]).map((w) => w.code).sort()).toEqual(['ENTITY_CREATED', 'ENTITY_CREATED']);

    // Letture: decisione del Governor e risultato nell'audit, nessuna riga di ledger
    const audit = await bench.db.select().from(auditEvents).where(eq(auditEvents.organizationId, org));
    const decisions = audit.filter((a) => a.kind === 'governor_decision');
    // quattro pagine di documenti, la lettura dei conti di pagamento (puntata 58), quella delle categorie (59) e le
    // due pagine dell'anagrafica (102)
    expect(decisions.length).toBe(8);
    expect(decisions.every((a) => a.outcome === 'ALLOW' && a.agentKey === 'cfo' && a.riskLevel === 'L0')).toBe(true);
    expect(audit.filter((a) => a.kind === 'action_result').map((a) => (a.details as { status: string }).status)).toEqual(
      Array(8).fill('READ_COMPLETED'),
    );
    expect(await bench.db.select().from(externalActionLedger).where(eq(externalActionLedger.organizationId, org))).toEqual([]);
    const documentRequests = setup.service.requests.filter((r) => !r.url.pathname.includes('/info/') && !r.url.pathname.includes('/entities/'));
    expect(documentRequests.every((r) => r.url.searchParams.get('per_page') === '100')).toBe(true);
  });

  it('seconda importazione identica: nessuna scrittura su fatture, rate, scadenze, anagrafiche', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }), issuedDocument({ id: 2 }));
    setup.service.put('received', receivedDocument({ id: 5 }));
    await importOnce(org, user, setup);
    const snapshot = async () =>
      JSON.stringify([
        await invoicesOf(org),
        await paymentsOf(org),
        await deadlinesOf(org),
        await bench.db.select().from(clients).where(eq(clients.organizationId, org)),
        await bench.db.select().from(suppliers).where(eq(suppliers.organizationId, org)),
      ]);
    const before = await snapshot();
    bench.clock.advance(3600_000);
    const second = await importOnce(org, user, setup);
    expect(second).toMatchObject({ status: 'completed', documentsRead: 3, documentsUnchanged: 3, documentsCreated: 0, documentsUpdated: 0 });
    expect(second.deadlinesCreated + second.deadlinesClosed + second.deadlinesCancelled + second.entitiesCreated).toBe(0);
    expect(await snapshot()).toBe(before);
  });
});

describe('documenti che cambiano', () => {
  it('documento modificato: fattura e rata aggiornate, scadenza spostata senza doppioni', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }));
    await importOnce(org, user, setup);
    setup.service.put(
      'issued',
      issuedDocument({ id: 1, amount_net: 200, amount_vat: 44, amount_gross: 244, payments: [{ amount: 244, due_date: '2027-02-28' }] }),
    );
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ documentsUpdated: 1, deadlinesCreated: 1, deadlinesCancelled: 1 });
    const [invoice] = await invoicesOf(org);
    expect(invoice).toMatchObject({ totalAmount: '244.00', dueDate: '2027-02-28' });
    const [payment] = await paymentsOf(org);
    expect(payment).toMatchObject({ amount: '244.00', dueDate: '2027-02-28', removedAt: null });
    const rows = await deadlinesOf(org);
    expect(rows.map((d) => [d.dueOn, d.status])).toEqual([
      ['2026-12-31', 'cancelled'],
      ['2027-02-28', 'open'],
    ]);
    // Ripetuta: nessun doppione
    await importOnce(org, user, setup);
    expect(await deadlinesOf(org)).toHaveLength(2);
  });

  it('rata pagata tra due importazioni: scadenza chiusa con evidenza, senza closed_by', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('received', receivedDocument({ id: 9 }));
    await importOnce(org, user, setup);
    setup.service.put('received', receivedDocument({ id: 9, payments: [{ amount: 61, due_date: '2026-11-30', status: 'paid', paid_date: '2026-11-20' }] }));
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ documentsUpdated: 1, deadlinesClosed: 1 });
    const [deadline] = await deadlinesOf(org);
    expect(deadline).toMatchObject({
      status: 'closed',
      closedBy: null,
      closureEvidence: 'Pagata in Fatture in Cloud il 2026-11-20',
    });
    const [payment] = await paymentsOf(org);
    expect(payment).toMatchObject({ status: 'paid', paidOn: '2026-11-20' });
    // Torna da pagare: avviso, la chiusa resta chiusa
    setup.service.put('received', receivedDocument({ id: 9 }));
    const reopened = await importOnce(org, user, setup);
    expect((reopened.warnings as { code: string }[]).map((w) => w.code)).toContain('PAYMENT_REOPENED');
    expect((await deadlinesOf(org)).map((d) => d.status)).toEqual(['closed']);
  });

  it('titolo cambiato dalla regola: l’aperta lo riprende senza doppioni, la chiusa resta chiusa e non si tocca', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }));
    setup.service.put('received', receivedDocument({ id: 9 }));
    await importOnce(org, user, setup);
    setup.service.put('received', receivedDocument({ id: 9, payments: [{ amount: 61, due_date: '2026-11-30', status: 'paid', paid_date: '2026-11-20' }] }));
    await importOnce(org, user, setup);
    // Come se i titoli fossero stati scritti da una regola precedente
    await bench.db.update(deadlines).set({ title: 'Titolo di una regola precedente' }).where(eq(deadlines.organizationId, org));
    const byKind = async () => (await deadlinesOf(org)).sort((a, b) => a.kind.localeCompare(b.kind));
    const before = await byKind();
    expect(before.map((d) => [d.kind, d.status])).toEqual([
      ['invoice_collection', 'open'],
      ['supplier_payment', 'closed'],
    ]);
    // Documenti cambiati (non le rate): l'importazione rigenera le scadenze
    setup.service.put('issued', issuedDocument({ id: 1, amount_net: 99, amount_vat: 23 }));
    setup.service.put(
      'received',
      receivedDocument({ id: 9, amount_net: 49, amount_vat: 12, payments: [{ amount: 61, due_date: '2026-11-30', status: 'paid', paid_date: '2026-11-20' }] }),
    );
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ documentsUpdated: 2, deadlinesCreated: 0, deadlinesClosed: 0, deadlinesCancelled: 0 });
    const after = await byKind();
    expect(after.map((d) => d.id)).toEqual(before.map((d) => d.id));
    expect(after.map((d) => [d.status, d.title])).toEqual([
      ['open', 'Incasso fattura 1/A · Rossi Srl'],
      ['closed', 'Titolo di una regola precedente'],
    ]);
    // Ripetuta identica: nulla cambia
    await importOnce(org, user, setup);
    expect(JSON.stringify(await byKind())).toBe(JSON.stringify(after));
  });

  it('rata che sparisce (removed_at, scadenza annullata) e ricompare (di nuovo valida, scadenza aperta)', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    const two = [{ amount: 61, due_date: '2026-12-15' }, { amount: 61, due_date: '2027-01-15' }];
    setup.service.put('issued', issuedDocument({ id: 4, payments: two }));
    await importOnce(org, user, setup);
    setup.service.put('issued', issuedDocument({ id: 4, payments: [{ amount: 122, due_date: '2026-12-15' }] }));
    const removed = await importOnce(org, user, setup);
    expect(removed).toMatchObject({ paymentsRemoved: 1, deadlinesCancelled: 1 });
    const afterRemoval = await paymentsOf(org);
    expect(afterRemoval).toHaveLength(2);
    expect(afterRemoval.find((p) => p.ficPaymentId === '41')?.removedAt).not.toBeNull();
    expect((await deadlinesOf(org)).map((d) => [d.dueOn, d.status])).toEqual([
      ['2026-12-15', 'open'],
      ['2027-01-15', 'cancelled'],
    ]);
    // La vista dei saldi ignora la rata rimossa
    setup.service.put('issued', issuedDocument({ id: 4, payments: two }));
    const back = await importOnce(org, user, setup);
    expect(back).toMatchObject({ paymentsRemoved: 0, deadlinesCreated: 1 });
    expect((await paymentsOf(org)).every((p) => p.removedAt === null)).toBe(true);
    expect((await deadlinesOf(org)).filter((d) => d.status === 'open').map((d) => d.dueOn)).toEqual(['2026-12-15', '2027-01-15']);
  });

  it('rata stornata: scadenza annullata', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 6 }));
    await importOnce(org, user, setup);
    setup.service.put('issued', issuedDocument({ id: 6, payments: [{ status: 'reversed' }] }));
    await importOnce(org, user, setup);
    expect((await deadlinesOf(org)).map((d) => d.status)).toEqual(['cancelled']);
  });

  it('documento non più restituito: segnato come non più presente, non cancellato; se ricompare, torna normale', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }), issuedDocument({ id: 2 }));
    await importOnce(org, user, setup);
    setup.service.remove('issued', 2);
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ status: 'completed', documentsMissing: 1 });
    expect((run.warnings as { code: string; documentRef: string }[]).filter((w) => w.code === 'DOCUMENT_MISSING')).toEqual([
      expect.objectContaining({ documentRef: 'issued:2' }),
    ]);
    const missing = (await invoicesOf(org)).find((i) => i.ficDocumentId === '2');
    expect(missing?.missingSince).not.toBeNull();
    expect((await deadlinesOf(org)).map((d) => d.status)).toEqual(['open', 'open']);
    setup.service.put('issued', issuedDocument({ id: 2 }));
    const again = await importOnce(org, user, setup);
    expect(again).toMatchObject({ documentsUpdated: 1, documentsMissing: 0 });
    expect((await invoicesOf(org)).every((i) => i.missingSince === null)).toBe(true);
  });

  it('elenco cambiato durante la lettura: nessun documento segnato come mancante', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench, { pageSize: 1 });
    setup.service.put('issued', issuedDocument({ id: 1 }), issuedDocument({ id: 2 }), issuedDocument({ id: 3 }));
    await importOnce(org, user, setup);
    // Tra la prima e la seconda pagina il primo documento sparisce: la pagina 2 salta il documento 2
    setup.service.script({ kind: 'before', before: () => undefined }, {
      kind: 'before',
      before: () => setup.service.remove('issued', 1),
    });
    const run = await importOnce(org, user, setup);
    expect(run.documentsMissing).toBe(0);
    expect((run.warnings as { code: string }[]).map((w) => w.code)).toContain('LIST_CHANGED');
    expect((await invoicesOf(org)).every((i) => i.missingSince === null)).toBe(true);
  });
});

describe('importi e note di credito', () => {
  it('centesimi difficili: 1234567.89 esatto, 0.1+0.2 non importato con avviso', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put(
      'issued',
      issuedDocument({ id: 1, amount_net: 1011940.89, amount_vat: 222627, amount_gross: 1234567.89, payments: [{ amount: 1234567.89 }] }),
      issuedDocument({ id: 2, amount_gross: 0.30000000000000004, payments: [{ amount: 0.30000000000000004 }] }),
    );
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ documentsCreated: 1, documentsSkipped: 1 });
    const [invoice] = await invoicesOf(org);
    expect(invoice?.totalAmount).toBe('1234567.89');
    expect((await paymentsOf(org))[0]?.amount).toBe('1234567.89');
    expect(run.warnings).toContainEqual(expect.objectContaining({ code: 'DOCUMENT_SKIPPED', documentRef: 'issued:2' }));
  });

  it('rate che non tornano con il totale: avviso, importato comunque', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1, payments: [{ amount: 100 }] }));
    const run = await importOnce(org, user, setup);
    expect(run.documentsCreated).toBe(1);
    expect(run.warnings).toContainEqual(expect.objectContaining({ code: 'PAYMENTS_TOTAL_MISMATCH', documentRef: 'issued:1' }));
  });

  it('nota di credito emessa: nessuna scadenza di incasso; nota di credito ricevuta: nessun pagamento', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1, type: 'credit_note' }));
    setup.service.put('received', receivedDocument({ id: 1, type: 'passive_credit_note' }));
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ documentsCreated: 2, deadlinesCreated: 0 });
    expect((await invoicesOf(org)).map((i) => i.documentType)).toEqual(['credit_note', 'credit_note']);
    expect(await deadlinesOf(org)).toEqual([]);
    expect(await paymentsOf(org)).toHaveLength(2);
  });
});

describe('clienti e fornitori', () => {
  it('per identificativo, per partita IVA (collegando l’identificativo), creazione; mai per solo nome', async () => {
    const { org, user } = await company();
    const [byId] = await bench.db
      .insert(clients)
      .values({ organizationId: org, kind: 'company', name: 'Nome diverso', ficClientId: '501' })
      .returning();
    const [byVat] = await bench.db
      .insert(clients)
      .values({ organizationId: org, kind: 'company', name: 'Bianchi', vatNumber: 'IT 0123456789 7' })
      .returning();
    const [sameName] = await bench.db
      .insert(clients)
      .values({ organizationId: org, kind: 'company', name: 'Verdi Srl' })
      .returning();
    const setup = importerFor(bench);
    setup.service.put(
      'issued',
      issuedDocument({ id: 1, entity: { id: 501, name: 'Altro nome', vat_number: 'IT99999999999' } }),
      issuedDocument({ id: 2, entity: { id: 502, name: 'Bianchi Srl', vat_number: '01234567897' } }),
      issuedDocument({ id: 3, entity: { id: 503, name: 'Verdi Srl', vat_number: '11111111111' } }),
    );
    const run = await importOnce(org, user, setup);
    const byDoc = new Map((await invoicesOf(org)).map((i) => [i.ficDocumentId, i.clientId]));
    expect(byDoc.get('1')).toBe(byId?.id);
    expect(byDoc.get('2')).toBe(byVat?.id);
    expect(byDoc.get('3')).not.toBe(sameName?.id);
    expect(run.entitiesCreated).toBe(1);
    const all = await bench.db.select().from(clients).where(eq(clients.organizationId, org));
    // L'anagrafica trovata per partita IVA riceve solo l'identificativo; nome e partita IVA restano quelli inseriti a mano
    expect(all.find((c) => c.id === byVat?.id)).toMatchObject({ ficClientId: '502', name: 'Bianchi', vatNumber: 'IT 0123456789 7' });
    expect(all.find((c) => c.id === byId?.id)).toMatchObject({ name: 'Nome diverso', vatNumber: null });
    expect(all.find((c) => c.ficClientId === '503')).toMatchObject({ name: 'Verdi Srl', importRunId: run.id });
  });

  it('partita IVA con un altro identificativo: avviso, si usa quella esistente', async () => {
    const { org, user } = await company();
    const [existing] = await bench.db
      .insert(suppliers)
      .values({ organizationId: org, kind: 'supplier', name: 'Hosting', vatNumber: '01234567897', ficSupplierId: '777' })
      .returning();
    const setup = importerFor(bench);
    setup.service.put('received', receivedDocument({ id: 1 }));
    const run = await importOnce(org, user, setup);
    expect((await invoicesOf(org))[0]?.supplierId).toBe(existing?.id);
    expect(run.warnings).toContainEqual(expect.objectContaining({ code: 'ENTITY_VAT_CONFLICT' }));
  });

  it('fornitore reso agente di vendita dal proprietario: resta agente alle importazioni successive', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('received', receivedDocument({ id: 1 }));
    await importOnce(org, user, setup);
    const [created] = await bench.db.select().from(suppliers).where(eq(suppliers.organizationId, org));
    expect(created).toMatchObject({ kind: 'supplier', ficSupplierId: '2001' });
    // il proprietario lo rende agente (come fa PATCH /suppliers/{id}); un altro agente esiste già con la sola partita IVA
    await bench.db.update(suppliers).set({ kind: 'sales_agent' }).where(eq(suppliers.id, created?.id ?? ''));
    const [byVat] = await bench.db
      .insert(suppliers)
      .values({ organizationId: org, kind: 'sales_agent', name: 'Agente a mano', vatNumber: '11111111111' })
      .returning();
    setup.service.put(
      'received',
      receivedDocument({ id: 1, amount_net: 60, amount_vat: 13.2, amount_gross: 73.2, payments: [{ amount: 73.2, due_date: '2026-11-30' }] }),
      receivedDocument({ id: 2, entity: { id: 2002, name: 'Nome da Fatture in Cloud', vat_number: '11111111111' } }),
    );
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ documentsUpdated: 1, documentsCreated: 1, entitiesCreated: 0 });
    const after = await bench.db.select().from(suppliers).where(eq(suppliers.organizationId, org)).orderBy(suppliers.createdAt);
    expect(after).toHaveLength(2);
    expect(after.find((s) => s.id === created?.id)).toMatchObject({ kind: 'sales_agent', name: created?.name });
    expect(after.find((s) => s.id === byVat?.id)).toMatchObject({ kind: 'sales_agent', name: 'Agente a mano', ficSupplierId: '2002' });
    const bySupplier = new Map((await invoicesOf(org)).map((i) => [i.ficDocumentId, i.supplierId]));
    expect(bySupplier.get('1')).toBe(created?.id);
    expect(bySupplier.get('2')).toBe(byVat?.id);
  });

  it('senza identificativo né partita IVA: anagrafica dedicata, riusata alle importazioni successive', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    const anonymous = { id: null, name: 'Mario Rossi', vat_number: null, tax_code: null, type: 'person' as const };
    setup.service.put('issued', issuedDocument({ id: 1, entity: anonymous }), issuedDocument({ id: 2, entity: anonymous }));
    const first = await importOnce(org, user, setup);
    expect(first.entitiesCreated).toBe(2);
    expect((first.warnings as { code: string }[]).filter((w) => w.code === 'ENTITY_WITHOUT_IDENTIFIER')).toHaveLength(2);
    setup.service.put('issued', issuedDocument({ id: 1, entity: anonymous, amount_net: 101, amount_gross: 123, payments: [{ amount: 123 }] }));
    const second = await importOnce(org, user, setup);
    expect(second).toMatchObject({ documentsUpdated: 1, entitiesCreated: 0 });
    expect(await bench.db.select().from(clients).where(eq(clients.organizationId, org))).toHaveLength(2);
  });
});

describe('Governor, configurazione e limiti del servizio', () => {
  it('permesso mancante: nessuna richiesta al servizio, rifiuto nell’audit, esito «permesso mancante»', async () => {
    const { org, user } = await company(false);
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }));
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ status: 'failed', outcomeCode: 'DENIED', ruleCode: 'CAPABILITY_MISSING' });
    expect(run.message).toMatch(/Permesso mancante/);
    expect(setup.service.requests).toHaveLength(0);
    const [decision] = await bench.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, org), eq(auditEvents.kind, 'governor_decision')));
    expect(decision).toMatchObject({ outcome: 'DENY', ruleCode: 'CAPABILITY_MISSING', agentKey: 'cfo' });
    expect(await invoicesOf(org)).toEqual([]);
  });

  it('arresto di emergenza: nessuna richiesta, esito negato', async () => {
    const { org, user } = await company();
    await setEmergencyStop(bench.db, { organizationId: org, userId: user, active: true, reason: 'Prova', now: bench.clock.now() });
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }));
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ status: 'failed', outcomeCode: 'DENIED', ruleCode: 'EMERGENCY_STOP' });
    expect(setup.service.requests).toHaveLength(0);
  });

  it('non configurato: esito «collegamento non configurato», nessuna richiesta, risultato nell’audit', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench, { configured: false });
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ status: 'failed', outcomeCode: 'NOT_CONFIGURED' });
    expect(run.message).toMatch(/non configurato/);
    expect(setup.service.requests).toHaveLength(0);
    const results = await bench.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, org), eq(auditEvents.kind, 'action_result')));
    expect(results.map((r) => (r.details as { errorCode: string }).errorCode)).toEqual(['NOT_CONFIGURED']);
  });

  it('429 con Retry-After: attesa rispettata, nuova azione valutata, poi completata', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }));
    setup.service.script({ kind: 'status', status: 429, retryAfter: '7' }, { kind: 'status', status: 403, retryAfter: '3' });
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ status: 'completed', documentsCreated: 1 });
    expect(setup.sleeps).toEqual([7000, 3000]);
    const decisions = await bench.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, org), eq(auditEvents.kind, 'governor_decision')));
    // sei per le pagine (con i due tentativi), uno per i conti di pagamento, uno per le categorie delle spese e due per l'anagrafica
    expect(decisions).toHaveLength(10);
  });

  it('attesa oltre il tetto o tentativi finiti: non completata, nessuna attesa oltre il tetto', async () => {
    const { org, user } = await company();
    const long = importerFor(bench);
    long.service.script({ kind: 'status', status: 429, retryAfter: '3600' });
    const run = await importOnce(org, user, long);
    expect(run).toMatchObject({ status: 'failed', outcomeCode: 'RATE_LIMITED' });
    expect(run.message).toMatch(/oltre il tetto/);
    expect(long.sleeps).toEqual([]);
    const many = importerFor(bench, { maxAttempts: 2 });
    many.service.script({ kind: 'status', status: 429, retryAfter: '1' }, { kind: 'status', status: 429, retryAfter: '1' });
    const exhausted = await importOnce(org, user, many);
    expect(exhausted).toMatchObject({ status: 'failed', outcomeCode: 'RATE_LIMITED' });
    expect(many.sleeps).toEqual([1000]);
  });

  it('401 e 403 senza attesa: messaggi che spiegano', async () => {
    const { org, user } = await company();
    const unauthorized = importerFor(bench);
    unauthorized.service.script({ kind: 'status', status: 401 });
    expect(await importOnce(org, user, unauthorized)).toMatchObject({ outcomeCode: 'UNAUTHORIZED', message: expect.stringMatching(/FIC_ACCESS_TOKEN/) });
    const forbidden = importerFor(bench);
    forbidden.service.script({ kind: 'status', status: 403 });
    expect(await importOnce(org, user, forbidden)).toMatchObject({ outcomeCode: 'FORBIDDEN', message: expect.stringMatching(/permessi/) });
  });

  it('timeout di una richiesta: non completata', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.script({ kind: 'hang' });
    expect(await importOnce(org, user, setup)).toMatchObject({ status: 'failed', outcomeCode: 'TIMEOUT' });
  });

  it('errore a metà (5xx): i documenti già scritti restano; la successiva riprende senza doppioni', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench, { pageSize: 2 });
    for (let id = 1; id <= 5; id++) setup.service.put('issued', issuedDocument({ id, date: `2026-10-0${id}` }));
    setup.service.script({ kind: 'before', before: () => undefined }, { kind: 'status', status: 502 });
    const failed = await importOnce(org, user, setup);
    expect(failed).toMatchObject({ status: 'failed', outcomeCode: 'SERVER_ERROR', documentsCreated: 2 });
    expect(await invoicesOf(org)).toHaveLength(2);
    const resumed = await importOnce(org, user, setup);
    expect(resumed).toMatchObject({ status: 'completed', documentsCreated: 3, documentsUnchanged: 2 });
    expect(await invoicesOf(org)).toHaveLength(5);
    expect(await deadlinesOf(org)).toHaveLength(5);
  });
});

describe('esecuzioni concorrenti e consegne ripetute', () => {
  it('due importazioni sovrapposte: la seconda chiude «già in corso»', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }));
    const first = await queueRun(bench, org, user);
    await bench.db
      .update(importRuns)
      .set({ status: 'running', startedAt: bench.clock.now().toISOString(), heartbeatAt: bench.clock.now().toISOString(), windowFrom: '2025-01-01', windowTo: '2026-11-13', executor: 'altro' })
      .where(eq(importRuns.id, first));
    // L'API non ne accoda una seconda mentre la prima è attiva: qui la si inserisce a mano (pianificazione e richiesta insieme)
    const [second] = await bench.db
      .insert(importRuns)
      .values({ organizationId: org, source: 'fatture_in_cloud', trigger: 'schedule', requestedBy: null })
      .returning();
    const row = await setup.importer.run({ organizationId: org, runId: second?.id ?? '' });
    expect(row).toMatchObject({ status: 'skipped', outcomeCode: 'ALREADY_RUNNING' });
    expect(setup.service.requests).toHaveLength(0);
    await bench.db.update(importRuns).set({ status: 'completed', finishedAt: bench.clock.now().toISOString() }).where(eq(importRuns.id, first));
  });

  it('lavoro consegnato due volte (anche insieme): una sola esecuzione, nessun doppione', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }));
    const runId = await queueRun(bench, org, user);
    const [a, b] = await Promise.all([
      setup.importer.run({ organizationId: org, runId }),
      setup.importer.run({ organizationId: org, runId }),
    ]);
    expect([a?.status, b?.status]).toContain('completed');
    const requests = setup.service.requests.length;
    // quattro pagine, i conti di pagamento, le categorie delle spese e le due pagine dell'anagrafica
    expect(requests).toBe(8);
    const again = await setup.importer.run({ organizationId: org, runId });
    expect(again?.status).toBe('completed');
    expect(setup.service.requests).toHaveLength(requests);
    expect(await invoicesOf(org)).toHaveLength(1);
  });

  it('esecuzione abbandonata (worker fermato): il nuovo tentativo dello stesso lavoro la riprende', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }));
    const runId = await queueRun(bench, org, user);
    await bench.db
      .update(importRuns)
      .set({ status: 'running', startedAt: bench.clock.now().toISOString(), heartbeatAt: bench.clock.now().toISOString(), windowFrom: '2025-01-01', windowTo: '2026-11-13', executor: 'morto', documentsRead: 9 })
      .where(eq(importRuns.id, runId));
    expect((await setup.importer.run({ organizationId: org, runId }))?.status).toBe('running');
    bench.clock.advance(5 * 60_000);
    const row = await setup.importer.run({ organizationId: org, runId });
    expect(row).toMatchObject({ status: 'completed', documentsRead: 1, executor: 'worker-prova' });
  });

  it('un’importazione nuova chiude quelle abbandonate della stessa azienda', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    const stuck = await queueRun(bench, org, user);
    await bench.db
      .update(importRuns)
      .set({ status: 'running', startedAt: bench.clock.now().toISOString(), heartbeatAt: bench.clock.now().toISOString(), windowFrom: '2025-01-01', executor: 'morto' })
      .where(eq(importRuns.id, stuck));
    bench.clock.advance(10 * 60_000);
    const run = await importOnce(org, user, setup);
    expect(run.status).toBe('completed');
    const [old] = await bench.db.select().from(importRuns).where(eq(importRuns.id, stuck));
    expect(old).toMatchObject({ status: 'failed', outcomeCode: 'INTERNAL' });
  });
});

describe('conti di pagamento (puntata 58)', () => {
  it('letti a ogni importazione e salvati; quelli che non tornano segnati, mai cancellati; nessun IBAN nel log', async () => {
    const { org, user } = await company();
    const logs: string[] = [];
    const setup = importerFor(bench, { logger: { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) } });
    setup.service.put('issued', issuedDocument({ id: 1 }));
    setup.service.paymentAccounts = [
      { id: 7, name: 'Banca principale', type: 'standard', iban: 'it07 x054 2811 1010 0000 0654 321' },
      { id: 8, name: '', type: 'Strano!', iban: 'IT00 non valido' },
    ];
    const run = await importOnce(org, user, setup);
    expect(run.status).toBe('completed');
    const accounts = await bench.db.execute<{ fic_account_id: string; name: string; type: string | null; iban: string | null; missing_since: string | null }>(sql`
      select fic_account_id, name, type, iban, missing_since from fic_payment_accounts where organization_id = ${org} order by fic_account_id`);
    expect(accounts.map((a) => [a.fic_account_id, a.name, a.type, a.iban, a.missing_since])).toEqual([
      ["7", "Banca principale", "standard", "IT07X0542811101000000654321", null],
      ['8', 'Conto 8', null, null, null],
    ]);
    setup.service.paymentAccounts = [{ id: 8, name: 'Cassa', type: 'cash', iban: null }];
    bench.clock.advance(3600_000);
    await importOnce(org, user, setup);
    const after = await bench.db.execute<{ fic_account_id: string; missing: boolean }>(sql`
      select fic_account_id, (missing_since is not null) as missing from fic_payment_accounts where organization_id = ${org} order by fic_account_id`);
    expect(after.map((a) => [a.fic_account_id, a.missing])).toEqual([
      ['7', true],
      ['8', false],
    ]);
    expect(logs.some((line) => line.includes('Conti di pagamento'))).toBe(true);
    expect(JSON.stringify(logs)).not.toContain("IT07");
  });

  it('permesso dei conti mancante: avviso, l’importazione dei documenti si completa', async () => {
    const suffix = Math.random().toString(36).slice(2, 8);
    const seeded = await seedOwner(bench.db, { organizationName: `Prova ${suffix}`, email: `${suffix}@example.test`, fullName: 'P' });
    // solo le due letture dei documenti, come prima della puntata 58
    await grantFicReads(bench, seeded.organizationId, seeded.userId, { paymentAccounts: false });
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }));
    const run = await importOnce(seeded.organizationId, seeded.userId, setup);
    expect(run).toMatchObject({ status: 'completed', documentsCreated: 1 });
    const warning = (run.warnings as { code: string; message: string }[]).find((w) => w.code === 'PAYMENT_ACCOUNTS_NOT_READ');
    expect(warning?.message).toContain('fic.payment_accounts.list');
    expect(setup.service.requests.some((r) => r.url.pathname.endsWith('/info/payment_accounts'))).toBe(false);
  });

  it('errore del servizio sui conti: avviso, i conti di prima restano', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.paymentAccounts = [{ id: 9, name: 'Banca', type: 'standard', iban: null }];
    await importOnce(org, user, setup);
    // le quattro letture dei documenti (pagine vuote) rispondono normalmente, poi il 500 sui conti
    const ok = { kind: 'before', before: () => undefined } as const;
    setup.service.script(ok, ok, ok, ok, { kind: 'status', status: 500 });
    bench.clock.advance(3600_000);
    const run = await importOnce(org, user, setup);
    expect(run.status).toBe('completed');
    expect((run.warnings as { code: string }[]).map((w) => w.code)).toContain('PAYMENT_ACCOUNTS_NOT_READ');
    const rows = await bench.db.execute<{ missing: boolean }>(sql`
      select (missing_since is not null) as missing from fic_payment_accounts where organization_id = ${org}`);
    expect(rows.map((r) => r.missing)).toEqual([false]);
  });
});

describe('categorie delle spese (puntata 59)', () => {
  it('lette a ogni importazione e salvate; quelle che non tornano segnate e poi riprese; categoria del documento ricevuto salvata', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.expenseCategories = ['Servizi', 'Utenze', ' Software '];
    setup.service.put('received', receivedDocument({ id: 5, category: 'Viaggi' }));
    setup.service.put('received', receivedDocument({ id: 6, category: '' }));
    setup.service.put('issued', issuedDocument({ id: 1 }));
    const run = await importOnce(org, user, setup);
    expect(run.status).toBe('completed');
    expect((run.warnings as { code: string }[]).map((w) => w.code)).not.toContain('EXPENSE_CATEGORIES_NOT_READ');
    const categories = await bench.db.execute<{ name: string; missing: boolean }>(sql`
      select name, (missing_since is not null) as missing from fic_expense_categories where organization_id = ${org} order by name`);
    expect(categories.map((c) => [c.name, c.missing])).toEqual([
      ['Servizi', false],
      ['Software', false],
      ['Utenze', false],
    ]);
    const docs = await bench.db.execute<{ direction: string; fic_document_id: string; category: string | null }>(sql`
      select direction, fic_document_id, category from invoices where organization_id = ${org} order by direction, fic_document_id`);
    // «Viaggi» non è nell'elenco di Fatture in Cloud: resta sul documento come arriva
    expect(docs.map((d) => [d.direction, d.fic_document_id, d.category])).toEqual([
      ['issued', '1', null],
      ['received', '5', 'Viaggi'],
      ['received', '6', null],
    ]);
    setup.service.expenseCategories = ['Servizi'];
    bench.clock.advance(3600_000);
    await importOnce(org, user, setup);
    setup.service.expenseCategories = ['Servizi', 'Utenze'];
    bench.clock.advance(3600_000);
    await importOnce(org, user, setup);
    const after = await bench.db.execute<{ name: string; missing: boolean }>(sql`
      select name, (missing_since is not null) as missing from fic_expense_categories where organization_id = ${org} order by name`);
    expect(after.map((c) => [c.name, c.missing])).toEqual([
      ['Servizi', false],
      ['Software', true],
      ['Utenze', false],
    ]);
    // mai una scrittura verso Fatture in Cloud
    expect(setup.service.requests.every((r) => r.method === 'GET')).toBe(true);
  });

  it('permesso delle categorie mancante: avviso con l’operazione, i documenti si importano', async () => {
    const suffix = Math.random().toString(36).slice(2, 8);
    const seeded = await seedOwner(bench.db, { organizationName: `Prova ${suffix}`, email: `${suffix}@example.test`, fullName: 'P' });
    await grantFicReads(bench, seeded.organizationId, seeded.userId, { expenseCategories: false });
    const setup = importerFor(bench);
    setup.service.expenseCategories = ['Servizi'];
    setup.service.put('received', receivedDocument({ id: 7 }));
    const run = await importOnce(seeded.organizationId, seeded.userId, setup);
    expect(run).toMatchObject({ status: 'completed', documentsCreated: 1 });
    const warning = (run.warnings as { code: string; message: string }[]).find((w) => w.code === 'EXPENSE_CATEGORIES_NOT_READ');
    expect(warning?.message).toContain('fic.received_document_categories.list');
    expect(setup.service.requests.some((r) => r.url.pathname.endsWith('/info/received_document_categories'))).toBe(false);
    const rows = await bench.db.execute<{ n: number }>(sql`
      select count(*)::int as n from fic_expense_categories where organization_id = ${seeded.organizationId}`);
    expect(rows[0]?.n).toBe(0);
  });
});

describe('indirizzi di clienti e fornitori (puntata 102)', () => {
  type Warning = { code: string; message: string };
  const warningsOf = (run: { warnings: unknown }) => run.warnings as Warning[];
  const NOT_READ = ['CLIENT_EMAILS_NOT_READ', 'SUPPLIER_EMAILS_NOT_READ'];
  const documents = (setup: ReturnType<typeof importerFor>) => {
    setup.service.put('issued', issuedDocument({ id: 1 }));
    setup.service.put('received', receivedDocument({ id: 1 }));
  };
  const clientOf = async (org: string) => (await bench.db.select().from(clients).where(eq(clients.organizationId, org)))[0]!;
  const supplierOf = async (org: string) => (await bench.db.select().from(suppliers).where(eq(suppliers.organizationId, org)))[0]!;

  it('riempie le anagrafiche create nella stessa importazione; ripetuta non riscrive; quella del proprietario resta', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    documents(setup);
    setup.service.entities.clients.push({ id: 1001, email: 'Amministrazione@Rossi.example' }, { id: 7777, email: 'mai-visto@x.example' });
    setup.service.entities.suppliers.push({ id: 2001, email: 'conti@hosting.example' });
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ status: 'completed', emailsFilled: 2, clientEmailsRead: true, entitiesCreated: 2 });
    expect(warningsOf(run).map((w) => w.code)).toEqual(['ENTITY_CREATED', 'ENTITY_CREATED']);
    expect(await clientOf(org)).toMatchObject({ email: 'amministrazione@rossi.example', ficEmail: 'amministrazione@rossi.example' });
    expect(await supplierOf(org)).toMatchObject({ email: 'conti@hosting.example', ficEmail: 'conti@hosting.example' });

    const before = await clientOf(org);
    bench.clock.advance(3600_000);
    expect(await importOnce(org, user, setup)).toMatchObject({ status: 'completed', emailsFilled: 0 });
    expect(await clientOf(org)).toEqual(before);

    // Il proprietario ne scrive una sua, poi la toglie: l'importazione non rimette quella già letta.
    await bench.db.update(clients).set({ email: 'mia@rossi.example' }).where(eq(clients.id, before.id));
    await bench.db.update(suppliers).set({ email: null }).where(eq(suppliers.organizationId, org));
    bench.clock.advance(3600_000);
    expect(await importOnce(org, user, setup)).toMatchObject({ emailsFilled: 0 });
    expect((await clientOf(org)).email).toBe('mia@rossi.example');
    expect(await supplierOf(org)).toMatchObject({ email: null, ficEmail: 'conti@hosting.example' });
    expect(setup.service.requests.every((r) => r.method === 'GET')).toBe(true);
  });

  it('puntata 103: motivo e indirizzi trovati salvati; ripetuta non scrive; da più indirizzi a uno solo si riempie', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    documents(setup);
    setup.service.entities.clients.push({ id: 1001, email: 'Uno@rossi.example; due@rossi.example' });
    setup.service.entities.suppliers.push({ id: 2001, email: '', certified_email: 'pec@pec.example' });
    expect(await importOnce(org, user, setup)).toMatchObject({ status: 'completed', emailsFilled: 0 });
    const before = await clientOf(org);
    expect(before).toMatchObject({ email: null, ficEmail: null, ficEmailState: 'multiple', ficEmailOptions: ['uno@rossi.example', 'due@rossi.example'] });
    const supplier = await supplierOf(org);
    expect(supplier).toMatchObject({ email: null, ficEmailState: 'only_certified', ficEmailOptions: null });
    bench.clock.advance(3600_000);
    await importOnce(org, user, setup);
    expect([await clientOf(org), await supplierOf(org)]).toEqual([before, supplier]);
    setup.service.entities.clients[0] = { id: 1001, email: 'due@rossi.example, DUE@rossi.example' };
    bench.clock.advance(3600_000);
    expect(await importOnce(org, user, setup)).toMatchObject({ emailsFilled: 1 });
    expect(await clientOf(org)).toMatchObject({ email: 'due@rossi.example', ficEmail: 'due@rossi.example', ficEmailState: 'valid', ficEmailOptions: null });
  });

  it('più pagine, un’altra azienda intatta, limite del servizio atteso', async () => {
    const other = await company();
    await bench.db.insert(clients).values({ organizationId: other.org, kind: 'company', name: 'Altrui', ficClientId: '1001' });
    const { org, user } = await company();
    const setup = importerFor(bench, { pageSize: 2 });
    documents(setup);
    setup.service.entities.clients.push({ id: 1, email: 'x@x.example' }, { id: 2, email: null }, { id: 1001, email: 'info@rossi.example' });
    let limited = false;
    setup.service.entityResponse = (kind, page) => {
      if (kind !== 'clients' || page !== 2 || limited) return null;
      limited = true;
      return { status: 429, retryAfter: '3' };
    };
    expect(await importOnce(org, user, setup)).toMatchObject({ status: 'completed', emailsFilled: 1, clientEmailsRead: true });
    expect(setup.sleeps).toContain(3000);
    expect((await clientOf(org)).email).toBe('info@rossi.example');
    expect(await clientOf(other.org)).toMatchObject({ email: null, ficEmail: null });
  });

  it('capability mancante: un avviso per elenco con che cosa concedere, nessuna richiesta, importazione completata', async () => {
    const { org, user } = await company(false);
    await grantFicReads(bench, org, user, { contacts: false });
    const setup = importerFor(bench);
    documents(setup);
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ status: 'completed', documentsCreated: 2, emailsFilled: 0, clientEmailsRead: false });
    const missed = warningsOf(run).filter((w) => NOT_READ.includes(w.code));
    expect(missed.map((w) => w.code)).toEqual(NOT_READ);
    expect(missed[0]!.message).toContain('fic.clients.list');
    expect(missed[1]!.message).toContain('fic.suppliers.list');
    expect(missed.every((w) => w.message.includes('fic:azienda-configurata') && w.message.includes('L0'))).toBe(true);
    expect(setup.service.requests.some((r) => r.url.pathname.includes('/entities/'))).toBe(false);
  });

  it('403 sulla sola anagrafica: avviso col permesso del token, collegamento funzionante, nessun nuovo tentativo dovuto', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    documents(setup);
    setup.service.missingEntityScopes.add('clients').add('suppliers');
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ status: 'completed', outcomeCode: null, documentsCreated: 2, clientEmailsRead: false });
    const missed = warningsOf(run).filter((w) => NOT_READ.includes(w.code));
    expect(missed.map((w) => w.message.match(/entity\.\w+:r/)?.[0])).toEqual(['entity.clients:r', 'entity.suppliers:r']);
    const health = await readConnectionHealth(bench.db, org);
    expect(health.find((c) => c.connection === 'fatture_in_cloud')).toMatchObject({ health: { state: 'working' } });
  });

  it('errore a metà o risposta fuori forma: resta ciò che è già applicato, l’importazione è completata', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench, { pageSize: 1 });
    documents(setup);
    setup.service.entities.clients.push({ id: 1001, email: 'info@rossi.example' }, { id: 2 });
    setup.service.entities.suppliers.push({ id: 2001, email: ['a'] });
    setup.service.entityResponse = (kind, page) => (kind === 'clients' && page === 2 ? { status: 500 } : null);
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ status: 'completed', emailsFilled: 1, clientEmailsRead: false });
    expect(warningsOf(run).filter((w) => NOT_READ.includes(w.code)).map((w) => w.message.match(/\((\w+)\)/)?.[1])).toEqual(['SERVER_ERROR', 'RESPONSE_INVALID']);
    expect((await clientOf(org)).email).toBe('info@rossi.example');
  });

  it('gli indirizzi non finiscono in avvisi, log, audit, registro o eventi; quelli tra cui scegliere solo nella loro anagrafica, scartati e PEC in nessuna tabella', async () => {
    const { org, user } = await company();
    const logs: string[] = [];
    const setup = importerFor(bench, { logger: { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) } });
    setup.service.put(
      'issued',
      ...[1, 2, 3, 4].map((id) =>
        issuedDocument({ id, entity: { id: 1000 + id, name: `Cliente ${id}`, vat_number: null, tax_code: null, type: 'company' } }),
      ),
    );
    setup.service.entities.clients.push(
      { id: 1001, email: 'buona-SENTINELLA@x.example' },
      { id: 1002, email: 'opzione-SENTINELLA@x.example; altra@x.example, scartata-SENTINELLA@x' },
      { id: 1003, email: 'scartata-SENTINELLA non valida' },
      { id: 1004, email: '', certified_email: 'pec-SENTINELLA@pec.example' },
    );
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ status: 'completed', emailsFilled: 1 });
    const aggregated = warningsOf(run).filter((w) => w.code.startsWith('CONTACT_EMAIL_'));
    expect(aggregated.map((w) => [w.code, w.message.startsWith('Un cliente o fornitore resta senza email')])).toEqual([
      ['CONTACT_EMAIL_INVALID', true],
      ['CONTACT_EMAIL_MULTIPLE', true],
      ['CONTACT_EMAIL_ONLY_CERTIFIED', true],
    ]);
    const traces = await bench.db.execute<{ t: string }>(sql`
      select coalesce(string_agg(t, ' '), '') as t from (
        select a::text as t from audit_events a where organization_id = ${org}
        union all select l::text from external_action_ledger l where organization_id = ${org}
        union all select e::text from domain_events e where organization_id = ${org}
        union all select r::text from import_runs r where organization_id = ${org}) x`);
    expect(logs.length).toBeGreaterThan(0);
    expect(`${traces[0]!.t} ${logs.join(' ')}`.toLowerCase()).not.toContain('sentinella');
    const everything = (await databaseText(bench.db)).toLowerCase();
    expect(everything).toContain('buona-sentinella@x.example');
    expect(everything.split('opzione-sentinella').length - 1).toBe(1);
    expect(everything).not.toContain('scartata-sentinella');
    expect(everything).not.toContain('pec-sentinella');
  });

  it('testi ostili della batteria nel campo email: nessuno diventa un indirizzo e l’importazione è completata', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    const entity = (id: number) => ({ id: 3000 + id, name: `Cliente ${id}`, vat_number: null, tax_code: null, type: 'company' as const });
    setup.service.put('issued', ...HOSTILE_TEXTS.map((_, i) => issuedDocument({ id: i + 1, entity: entity(i) })));
    setup.service.entities.clients.push(...HOSTILE_TEXTS.map((hostile, i) => ({ id: 3000 + i, email: hostile.text })));
    expect(await importOnce(org, user, setup)).toMatchObject({ status: 'completed', emailsFilled: 0, clientEmailsRead: true });
    const rows = await bench.db.select().from(clients).where(eq(clients.organizationId, org));
    expect(rows).toHaveLength(HOSTILE_TEXTS.length);
    expect(rows.every((r) => r.email === null && r.ficEmail === null)).toBe(true);
    // Tra cui scegliere arrivano solo indirizzi ben formati, mai il testo intorno.
    for (const option of rows.flatMap((r) => r.ficEmailOptions ?? [])) expect(option).toMatch(/^[a-z0-9._+-]+@[a-z0-9.-]+$/);
  });

  it('un cliente riempito così è un mittente noto: la sua posta non diventa più un candidato lead', async () => {
    const { org, user } = await company();
    await grantMailReads(bench, org, user, ['leads']);
    const setup = importerFor(bench);
    documents(setup);
    setup.service.entities.clients.push({ id: 1001, email: 'info@rossi.example' });
    await importOnce(org, user, setup);
    const mail = mailImporterFor(bench);
    const message = { receivedAt: '2026-11-10T09:00:00.000Z', subject: 'Preventivo', snippet: 'Buongiorno' };
    mail.service.put(
      { ...message, id: '18f0000000000a01', from: 'Rossi <Info@Rossi.example>' },
      { ...message, id: '18f0000000000a02', from: 'nuovo@sconosciuto.example' },
    );
    await mail.importer.run({ organizationId: org, runId: await queueMailRun(bench, org, 'leads', user) });
    const candidates = await bench.db.select().from(schema.mailLeadCandidates).where(eq(schema.mailLeadCandidates.organizationId, org));
    expect(candidates.map((c) => c.senderAddress)).toEqual(['nuovo@sconosciuto.example']);
  });
});

describe('collegamenti manuali e isolamento', () => {
  it('il collegamento a contratto e abbonamento sopravvive alla reimportazione', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', issuedDocument({ id: 1 }));
    await importOnce(org, user, setup);
    const [invoice] = await invoicesOf(org);
    const [contract] = await bench.db
      .insert(schema.contracts)
      .values({ organizationId: org, clientId: invoice?.clientId ?? '', code: 'C-1', title: 'Contratto', kind: 'one_off' })
      .returning();
    await bench.db.update(invoices).set({ contractId: contract?.id }).where(eq(invoices.id, invoice?.id ?? ''));
    setup.service.put('issued', issuedDocument({ id: 1, amount_net: 150, amount_vat: 33, amount_gross: 183, payments: [{ amount: 183 }] }));
    const run = await importOnce(org, user, setup);
    expect(run.documentsUpdated).toBe(1);
    const [after] = await invoicesOf(org);
    expect(after).toMatchObject({ contractId: contract?.id, totalAmount: '183.00' });
  });

  it('due aziende: documenti, anagrafiche e scadenze separati', async () => {
    const one = await company();
    const two = await company();
    const service = fake().put('issued', issuedDocument({ id: 1 }));
    await importOnce(one.org, one.user, importerFor(bench, { service }));
    await importOnce(two.org, two.user, importerFor(bench, { service }));
    const [a] = await invoicesOf(one.org);
    const [b] = await invoicesOf(two.org);
    expect(a?.id).not.toBe(b?.id);
    expect(a?.clientId).not.toBe(b?.clientId);
    expect(await bench.db.select().from(clients).where(eq(clients.organizationId, two.org))).toHaveLength(1);
    expect((await deadlinesOf(one.org)).every((d) => d.organizationId === one.org)).toBe(true);
    // Un lavoro con l'azienda sbagliata non trova l'esecuzione
    const runId = await queueRun(bench, one.org, one.user);
    expect(await importerFor(bench, { service }).importer.run({ organizationId: two.org, runId })).toBeNull();
  });
});

describe('segreti', () => {
  it('token e ID azienda finti e riconoscibili non compaiono in audit, registro, avvisi, fatture né altrove', async () => {
    const { org, user } = await company();
    const scenarios: Parameters<FakeFattureInCloud['script']>[] = [
      [],
      [{ kind: 'status', status: 401 }],
      [{ kind: 'status', status: 403 }],
      [{ kind: 'status', status: 500 }],
      [{ kind: 'network' }],
      [{ kind: 'hang' }],
      [{ kind: 'status', status: 200, body: { data: 'x' } }],
    ];
    for (const script of scenarios) {
      const setup = importerFor(bench);
      setup.service.put('issued', issuedDocument({ id: 1 }));
      setup.service.script(...script);
      const run = await importOnce(org, user, setup);
      expect(JSON.stringify(run)).not.toContain(FAKE_TOKEN);
    }
    const unconfigured = importerFor(bench, { configured: false });
    await importOnce(org, user, unconfigured);
    const text = await databaseText(bench.db);
    expect(text).toContain('import_runs');
    expect(text).not.toContain(FAKE_TOKEN);
    expect(text).not.toContain(FAKE_COMPANY);
    expect(text).not.toContain('api-v2.fattureincloud.it');
    // E l'IBAN del documento non si salva
    expect(text).not.toContain('IT60X0542811101000000123456');
    const count = await bench.db.execute<{ n: number }>(sql`select count(*)::int as n from audit_events`);
    expect(count[0]?.n).toBeGreaterThan(0);
  });
});
