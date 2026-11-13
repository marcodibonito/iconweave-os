import { and, eq, schema, seedOwner } from '@iconweave/database';
import { issuedDocument } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type FicBench, grantFicReads, importerFor, queueRun, startFicBench } from '../testing/fic-bench.js';

// Provvigioni ricalcolate a fine importazione, su PostgreSQL reale e contro Fatture in Cloud finto (nessuna rete).
// Si sostituiscono solo i confini esterni: servizio, orologio, log; il ricalcolo che fallisce è un guasto iniettato.

const { commissions, commissionAgreements, clients, suppliers } = schema;

let bench: FicBench;

beforeAll(async () => {
  bench = await startFicBench();
});

afterAll(async () => {
  await bench?.close();
});

beforeEach(() => {
  bench.clock.set('2026-11-13T08:00:00.000Z');
});

async function company(): Promise<{ org: string; user: string }> {
  const suffix = Math.random().toString(36).slice(2, 8);
  const seeded = await seedOwner(bench.db, { organizationName: `Prova ${suffix}`, email: `${suffix}@example.test`, fullName: 'P' });
  await grantFicReads(bench, seeded.organizationId, seeded.userId);
  return { org: seeded.organizationId, user: seeded.userId };
}

async function importOnce(org: string, user: string, setup: ReturnType<typeof importerFor>) {
  const runId = await queueRun(bench, org, user);
  const row = await setup.importer.run({ organizationId: org, runId });
  if (!row) throw new Error('Esecuzione non trovata');
  return row;
}

/** Accordo «sull'incassato» al 10% per tutte le fatture del cliente creato dall'importazione. */
async function agreementOnImportedClient(org: string): Promise<string> {
  const [client] = await bench.db.select().from(clients).where(eq(clients.organizationId, org));
  const [agent] = await bench.db.insert(suppliers).values({ organizationId: org, kind: 'sales_agent', name: 'Agente' }).returning();
  const [agreement] = await bench.db
    .insert(commissionAgreements)
    .values({
      organizationId: org,
      supplierId: agent?.id ?? '',
      scope: 'client_invoices',
      clientId: client?.id ?? '',
      base: 'collected',
      ratePercent: '10',
      validFrom: '2026-01-01',
    })
    .returning();
  return agreement?.id ?? '';
}

const rowsOf = (org: string) =>
  bench.db.select().from(commissions).where(eq(commissions.organizationId, org)).orderBy(commissions.accruedOn);

const twoInstallments = (firstPaid: boolean, secondPaid = false) =>
  issuedDocument({
    id: 1,
    payments: [
      firstPaid
        ? { amount: 61, due_date: '2026-11-05', status: 'paid', paid_date: '2026-11-04' }
        : { amount: 61, due_date: '2026-11-05' },
      secondPaid
        ? { amount: 61, due_date: '2026-12-05', status: 'paid', paid_date: '2026-11-12' }
        : { amount: 61, due_date: '2026-12-05' },
    ],
  });

describe('provvigioni a fine importazione', () => {
  it('una seconda importazione che segna pagata una rata fa maturare la riga; ripetuta non crea doppioni', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', twoInstallments(false));
    await importOnce(org, user, setup);
    const agreement = await agreementOnImportedClient(org);

    expect((await importOnce(org, user, setup)).status).toBe('completed');
    expect(await rowsOf(org)).toEqual([]);

    setup.service.put('issued', twoInstallments(true));
    expect((await importOnce(org, user, setup)).status).toBe('completed');
    expect((await rowsOf(org)).map((row) => [row.agreementId, row.baseAmount, row.amount, row.status, row.accruedOn])).toEqual([
      [agreement, '50.00', '5.00', 'payable', '2026-11-04'],
    ]);

    await importOnce(org, user, setup);
    expect(await rowsOf(org)).toHaveLength(1);

    setup.service.put('issued', twoInstallments(true, true));
    await importOnce(org, user, setup);
    expect((await rowsOf(org)).map((row) => [row.baseAmount, row.amount])).toEqual([
      ['50.00', '5.00'],
      ['50.00', '5.00'],
    ]);
  });

  it('rata pagata tornata da pagare in Fatture in Cloud ⇒ anomalia sulla riga, nessuno storno', async () => {
    const { org, user } = await company();
    const setup = importerFor(bench);
    setup.service.put('issued', twoInstallments(true));
    await importOnce(org, user, setup);
    await agreementOnImportedClient(org);
    await importOnce(org, user, setup);
    expect(await rowsOf(org)).toHaveLength(1);
    setup.service.put('issued', twoInstallments(false));
    await importOnce(org, user, setup);
    const rows = await rowsOf(org);
    expect(rows.map((row) => [row.kind, row.amount, row.status, row.anomalyCode])).toEqual([['accrual', '5.00', 'payable', 'PAYMENT_NOT_VALID']]);
  });

  it('un ricalcolo che fallisce non fa fallire né ripetere l\'importazione: resta un avviso nel log', async () => {
    const { org, user } = await company();
    const warnings: string[] = [];
    const setup = importerFor(bench, {
      recalculateCommissions: async () => {
        throw new TypeError('guasto iniettato');
      },
      logger: { log: () => undefined, warn: (message: string) => warnings.push(message) },
    });
    setup.service.put('issued', twoInstallments(true));
    const run = await importOnce(org, user, setup);
    expect(run).toMatchObject({ status: 'completed', outcomeCode: null, documentsCreated: 1 });
    expect(warnings).toEqual([expect.stringMatching(/provvigioni non ricalcolate.*TypeError/)]);
    expect(warnings[0]).not.toMatch(/guasto iniettato/);
    // l'altra azienda del banco non è toccata
    expect(await bench.db.select().from(commissions).where(and(eq(commissions.organizationId, bench.orgB)))).toEqual([]);
  });
});
