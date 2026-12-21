import { and, createDatabase, type Database, eq, schema, seedOwner } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import type { ActionRequest, CapabilityGrant } from '@iconweave/governor';
import { changePolicy, currentPolicy, presentApprovalEarly } from '../src/index.js';
import { FakeProvider } from '../src/testing/index.js';

// Banco di prova del Gateway: PostgreSQL reale (database usa e getta), due aziende con gli attori di sistema,
// fornitori simulati. Si sostituiscono solo i confini esterni (fornitori, orologio), mai il dominio.

export interface Bench {
  testDb: TestDatabase;
  db: Database;
  /** Seconda connessione: un secondo worker, con le sue connessioni. */
  db2: Database;
  orgA: string;
  orgB: string;
  userA: string;
  userB: string;
  clock: { now(): Date; set(instant: Date): void; advance(ms: number): void };
  close(): Promise<void>;
}

export const START = new Date('2026-11-13T08:00:00.000Z');

export async function startBench(): Promise<Bench> {
  const testDb = await createTestDatabase();
  const first = createDatabase(testDb.url, { max: 10 });
  const second = createDatabase(testDb.url, { max: 10 });
  const a = await seedOwner(first.db, { organizationName: 'Azienda A', email: 'a@example.test', fullName: 'A' });
  const b = await seedOwner(first.db, { organizationName: 'Azienda B', email: 'b@example.test', fullName: 'B' });
  let now = new Date(START);
  return {
    testDb,
    db: first.db,
    db2: second.db,
    orgA: a.organizationId,
    orgB: b.organizationId,
    userA: a.userId,
    userB: b.userId,
    clock: {
      now: () => new Date(now),
      set: (instant) => {
        now = new Date(instant);
      },
      advance: (ms) => {
        now = new Date(now.getTime() + ms);
      },
    },
    close: async () => {
      await first.close();
      await second.close();
      await testDb.drop();
    },
  };
}

/** I fornitori simulati di tutte le operazioni dichiarate (anche L3: il rifiuto non dipende dalla loro assenza). */
export function fakeProviders(options: { verification?: 'supported' | 'inconclusive' | 'unsupported' } = {}) {
  return {
    calendar: new FakeProvider({ name: 'google-calendar', operations: ['calendar.events.list', 'calendar.event.create'], ...options }),
    gmail: new FakeProvider({ name: 'gmail', operations: ['mail.messages.list', 'mail.message.send'], ...options }),
    fic: new FakeProvider({
      name: 'fatture-in-cloud',
      operations: [
        'fic.issued_invoices.list',
        'fic.received_invoices.list',
        'fic.payment_accounts.list',
        'fic.received_document_categories.list',
        'fic.clients.list',
        'fic.suppliers.list',
        'fic.document.get',
        'fic.issued_invoice.payment.update',
        'fic.received_invoice.payment.update',
        'sdi.invoice.issue',
      ],
      ...options,
    }),
    telegram: new FakeProvider({ name: 'telegram', operations: ['telegram.notification.send'], ...options }),
    bank: new FakeProvider({ name: 'bank', operations: ['payment.transfer.execute'], ...options }),
  };
}

export const grant = (fields: Partial<CapabilityGrant> & Pick<CapabilityGrant, 'operationType'>): CapabilityGrant => ({
  agentKey: 'cfo',
  maxLevel: 'L2',
  allowedResources: null,
  allowedRecipients: null,
  maxCostCentsPerAction: 1000,
  expiresAt: null,
  ...fields,
});

/** Concessione del proprietario, con motivazione ed evidenze, sull'ultima versione. */
export async function ownerGrant(bench: Bench, organizationId: string, userId: string, capability: CapabilityGrant) {
  const { version: expectedVersion } = await currentPolicy(bench.db, organizationId);
  return changePolicy(bench.db, {
    organizationId,
    actor: { kind: 'owner', userId },
    expectedVersion,
    command: { kind: 'grant', capability },
    reason: 'Prova',
    evidence: 'Banco di prova',
    now: bench.clock.now(),
  });
}

/**
 * Le prove che non riguardano il tetto giornaliero creano più di cinque richieste nello stesso giorno: il proprietario
 * le «guarda adesso» (presentazione senza consumo del tetto e senza cambio di versione), così si decidono come prima.
 * Le prove del tetto sono in `approvals.db.test.ts` («tetto giornaliero»).
 */
export async function presentIfQueued(db: Database, organizationId: string, userId: string, approvalId: string, now: Date) {
  const [row] = await db
    .select({ presentedAt: schema.approvals.presentedAt, status: schema.approvals.status, version: schema.approvals.version })
    .from(schema.approvals)
    .where(and(eq(schema.approvals.organizationId, organizationId), eq(schema.approvals.id, approvalId)));
  if (!row || row.presentedAt !== null || row.status !== 'PENDING') return;
  await presentApprovalEarly(db, { organizationId, userId, approvalId, expectedVersion: row.version, now });
}

let sequence = 0;
export const uniqueId = (prefix = 'azione') => `${prefix}-${++sequence}-${Math.random().toString(36).slice(2, 8)}`;

export const calendarEvent = (organizationId: string, fields: Partial<ActionRequest> = {}): ActionRequest => ({
  organizationId,
  agentKey: 'cfo',
  logicalActionId: uniqueId('evento'),
  operationType: 'calendar.event.create',
  payload: {
    calendarId: 'scadenze@example.test',
    title: 'Scadenza F24',
    start: '2026-11-16T09:00:00Z',
    end: '2026-11-16T09:30:00Z',
  },
  maxCostCents: 0,
  ...fields,
});

export const emailAction = (organizationId: string, fields: Partial<ActionRequest> = {}): ActionRequest => ({
  organizationId,
  agentKey: 'cfo',
  logicalActionId: uniqueId('email'),
  operationType: 'mail.message.send',
  payload: { mailbox: 'info@example.test', to: ['cliente@example.test'], subject: 'Offerta', body: 'Testo' },
  maxCostCents: 0,
  ...fields,
});

export async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('Condizione non raggiunta in tempo');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
