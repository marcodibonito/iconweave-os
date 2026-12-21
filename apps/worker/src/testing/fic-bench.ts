import { FIC_CONTACT_OPERATIONS, FIC_EXPENSE_CATEGORIES_OPERATION, FIC_IMPORT_OPERATIONS, FIC_PAYMENT_ACCOUNTS_OPERATION, FIC_QUEUED_EXPIRY_SECONDS, FIC_RESOURCE, FIC_RUN_STALE_SECONDS } from '@iconweave/contracts';
import { createDatabase, type Database, enqueueImportRun, seedOwner, sql } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { changePolicy, currentPolicy, FattureInCloudProvider, ToolGateway } from '@iconweave/integrations';
import { FakeFattureInCloud } from '@iconweave/integrations/testing';
import { FicImporter, type FicImporterOptions } from '../fic/importer.js';

// Banco di prova dell'importazione: PostgreSQL reale (database usa e getta), due aziende, Fatture in Cloud finto
// (fetch iniettato, nessuna rete). Si sostituiscono solo i confini esterni (servizio, orologio, attesa), mai il dominio.
// Escluso dalla compilazione (tsconfig.build.json): serve solo alle prove.

/** Credenziali finte e riconoscibili: non devono comparire in nessuna tabella, risposta o messaggio. */
export const FAKE_TOKEN = 'FINTO-token-fic-7f3a9c2e-NON-DEVE-USCIRE';
export const FAKE_COMPANY = 'azienda-FINTA-9137';

export interface FicBench {
  testDb: TestDatabase;
  db: Database;
  orgA: string;
  orgB: string;
  userA: string;
  userB: string;
  clock: { now(): Date; advance(ms: number): void; set(instant: string): void };
  close(): Promise<void>;
}

export const START = '2026-11-13T08:00:00.000Z';

export async function startFicBench(): Promise<FicBench> {
  const testDb = await createTestDatabase();
  const { db, close } = createDatabase(testDb.url, { max: 6 });
  const a = await seedOwner(db, { organizationName: 'Azienda A', email: 'a@example.test', fullName: 'A' });
  const b = await seedOwner(db, { organizationName: 'Azienda B', email: 'b@example.test', fullName: 'B' });
  let now = new Date(START);
  return {
    testDb,
    db,
    orgA: a.organizationId,
    orgB: b.organizationId,
    userA: a.userId,
    userB: b.userId,
    clock: {
      now: () => new Date(now),
      advance: (ms) => {
        now = new Date(now.getTime() + ms);
      },
      set: (instant) => {
        now = new Date(instant);
      },
    },
    close: async () => {
      await close();
      await testDb.drop();
    },
  };
}

/** Il proprietario concede all'agente `cfo` le due letture (come dalla pagina Impostazioni). */
export async function grantFicReads(
  bench: Pick<FicBench, 'db' | 'clock'>,
  organizationId: string,
  userId: string,
  options: { paymentAccounts?: boolean; expenseCategories?: boolean; contacts?: boolean } = {},
): Promise<void> {
  // le due letture dei documenti, quella dei conti di pagamento (puntata 58) quella delle categorie delle spese (59)
  // e quelle dell'anagrafica (102)
  const operations = [
    ...FIC_IMPORT_OPERATIONS,
    ...(options.paymentAccounts === false ? [] : [FIC_PAYMENT_ACCOUNTS_OPERATION]),
    ...(options.expenseCategories === false ? [] : [FIC_EXPENSE_CATEGORIES_OPERATION]),
    ...(options.contacts === false ? [] : Object.values(FIC_CONTACT_OPERATIONS)),
  ];
  for (const operationType of operations) {
    const { version } = await currentPolicy(bench.db, organizationId);
    await changePolicy(bench.db, {
      organizationId,
      actor: { kind: 'owner', userId },
      expectedVersion: version,
      command: {
        kind: 'grant',
        capability: {
          agentKey: 'cfo',
          operationType,
          maxLevel: 'L0',
          allowedResources: [FIC_RESOURCE],
          allowedRecipients: null,
          maxCostCentsPerAction: 0,
          expiresAt: null,
        },
      },
      reason: 'Prova',
      evidence: 'Banco di prova',
      now: bench.clock.now(),
    });
  }
}

export interface ImporterSetup {
  service: FakeFattureInCloud;
  importer: FicImporter;
  sleeps: number[];
  gateway: ToolGateway;
}

export function importerFor(
  bench: FicBench,
  options: { service?: FakeFattureInCloud; configured?: boolean; executorId?: string } & Partial<FicImporterOptions> = {},
): ImporterSetup {
  const service = options.service ?? new FakeFattureInCloud({ token: FAKE_TOKEN, companyId: FAKE_COMPANY });
  const provider = new FattureInCloudProvider({
    credentials: options.configured === false ? null : { accessToken: FAKE_TOKEN, companyId: FAKE_COMPANY },
    fetch: service.fetch,
    timeoutMs: 200,
  });
  const executorId = options.executorId ?? 'worker-prova';
  const gateway = options.gateway ?? new ToolGateway({ db: bench.db, providers: [provider], executorId, clock: bench.clock, timeoutMs: 1000 });
  const sleeps: number[] = [];
  const importer = new FicImporter({
    db: bench.db,
    gateway,
    importFrom: '2025-01-01',
    executorId,
    clock: bench.clock,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    // nelle prove il log del worker resta muto; chi vuole controllarlo passa il suo
    logger: { log: () => undefined, warn: () => undefined },
    ...options,
  });
  return { service, importer, sleeps, gateway };
}

/** Accoda un'importazione come fa l'API (senza coda: il lavoro si esegue a mano nelle prove). */
export async function queueRun(bench: FicBench, organizationId: string, requestedBy: string | null): Promise<string> {
  const { run } = await enqueueImportRun(
    bench.db,
    {
      organizationId,
      source: 'fatture_in_cloud',
      trigger: requestedBy ? 'manual' : 'schedule',
      requestedBy,
      now: bench.clock.now(),
      staleSeconds: FIC_RUN_STALE_SECONDS,
      queuedExpirySeconds: FIC_QUEUED_EXPIRY_SECONDS,
    },
    async () => undefined,
  );
  return run.id;
}

/** Tutto il contenuto del database come testo, per cercare segreti. */
export async function databaseText(db: Database): Promise<string> {
  const tables = await db.execute<{ name: string }>(
    sql`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`,
  );
  let text = '';
  for (const { name } of tables) {
    const [row] = await db.execute<{ dump: string | null }>(
      sql`select string_agg(row_to_json(t)::text, E'\n') as dump from ${sql.identifier(name)} t`,
    );
    text += `${name}\n${row?.dump ?? ''}\n`;
  }
  return text;
}
