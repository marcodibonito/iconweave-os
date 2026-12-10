import { randomUUID } from 'node:crypto';
import type { BriefingReportOutput, EveningReportOutput, EveningReportStoredFacts } from '@iconweave/contracts';
import { evaluateGateEvidence, GATE_CEO_CLAIMS_DAYS } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CEO_CLAIM_BATCH_SIZE,
  CEO_CLAIM_READ_TRANSACTION,
  createDatabase,
  type Database,
  readBriefingFacts,
  readCeoClaimReviewIn,
  readCeoClaimReviewsIn,
  readEveningReportFacts,
  readGateFacts,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';
import { type RawReport, type RawWriter, rawWriter } from './ceo-report.js';

// Riscontro dell'audit sulle affermazioni del CEO (puntata 79) su PostgreSQL reale: dati alterati, numeri inventati e
// azioni affermate nel briefing, conteggi della sera riconteggiati dagli eventi (confini del giorno di Roma, cambio d'ora,
// eventi a ridosso), versioni precedenti dei dati, finestra, giudizio che chiude, isolamento tra aziende; elenco ed
// evidenza dei gate con gli stessi numeri, senza tetto.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
let raw: RawWriter;
const A = { org: '', user: '', ceo: '' };
const B = { org: '', user: '', ceo: '' };
type Org = typeof A;

/** 19:00 di Roma, ora legale finita. */
const NOW = new Date('2026-12-09T18:00:00.000Z');
const at = (iso: string) => new Date(iso);

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  raw = await rawWriter(testDb.url);
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Riscontro ${name}`, email: `riscontro-${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const [agent] = await sql`select id from agents where organization_id = ${target.org} and key = 'ceo'`;
    target.ceo = agent?.id as string;
  }
});

afterAll(async () => {
  await raw?.close();
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

beforeEach(async () => {
  // solo nel database usa e getta: ogni prova parte senza rapporti né eventi
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`delete from agent_report_verdicts`;
    await tx`delete from agent_reports`;
    await tx`delete from audit_events`;
  });
});

const briefing = (summary: string): BriefingReportOutput => ({ summary, status: 'ok', priorities: [], watchItems: [], suggestions: [] });
const evening = (summary = 'Giornata chiusa.'): EveningReportOutput => ({ summary, status: 'ok', happened: [], stillOpen: [], tomorrow: [], suggestions: [] });

async function save(target: Org, fields: Pick<RawReport, 'taskKey' | 'facts' | 'output'> & Partial<RawReport>): Promise<string> {
  const [id] = await raw.reports([{ organizationId: target.org, agentId: target.ceo, userId: target.user, finishedAt: NOW, ...fields }]);
  return id as string;
}

const read = async (target: Org, reportId: string) => {
  const result = await db.transaction((tx) => readCeoClaimReviewIn(tx, { organizationId: target.org, reportId }), CEO_CLAIM_READ_TRANSACTION);
  if (result.kind !== 'ok') throw new Error(`Riscontro assente: ${result.kind}`);
  return result.review;
};
const list = (target: Org, now = NOW) => db.transaction((tx) => readCeoClaimReviewsIn(tx, { organizationId: target.org, now }), CEO_CLAIM_READ_TRANSACTION);
const evidence = async (target: Org, now = NOW) =>
  evaluateGateEvidence('G4', await readGateFacts(db, { organizationId: target.org, now })).find((item) => item.code === 'CEO_CLAIMS_CHECKED');
const judge = (target: Org, reportId: string, version: number, verdict: string) =>
  sql`insert into agent_report_verdicts ${sql({ organization_id: target.org, report_id: reportId, version, verdict, decided_by: target.user } as never)}`;

describe('briefing', () => {
  it('dati veri: integri e senza discordanze; numero inventato, azione affermata e dati alterati si vedono', async () => {
    const facts = await readBriefingFacts(db, { organizationId: A.org, now: NOW });
    expect(await read(A, await save(A, { taskKey: 'ceo.briefing', facts, output: briefing('Nessuna scadenza oggi.') }))).toMatchObject({
      outcome: 'no_discrepancy',
      state: 'none',
      integrity: 'match',
      audit: [],
    });
    const bad = await read(A, await save(A, { taskKey: 'ceo.briefing', facts, output: briefing('Ho inviato 8473 solleciti.') }));
    expect(bad.discrepancies.map((item) => item.code)).toEqual(['INVENTED_NUMBER', 'ACTION_CLAIM']);
    expect(bad.numbers).toEqual([{ token: '8473', occurrences: 1, source: 'not_found', paths: [], otherPaths: 0 }]);
    expect(bad.state).toBe('open');

    const id = await save(A, { taskKey: 'ceo.briefing', facts, output: briefing('Nessuna scadenza oggi.') });
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update agent_reports set input = jsonb_set(input, '{mail,candidatesPending}', '41') where id = ${id}`;
    });
    expect(await read(A, id)).toMatchObject({ outcome: 'discrepancy', integrity: 'mismatch', discrepancies: [{ code: 'INPUT_HASH_MISMATCH' }] });
  });

  it('dati di una versione sconosciuta ⇒ non verificabile e aperto', async () => {
    const id = await save(A, { taskKey: 'ceo.briefing', facts: { schemaVersion: 99 }, output: briefing('Tutto bene.') });
    expect(await read(A, id)).toMatchObject({ outcome: 'not_verifiable', unverifiableReason: 'FACTS_UNREADABLE', state: 'open' });
    expect(await evidence(A)).toMatchObject({ outcome: 'not_met', reason: 'CEO_CLAIMS_NOT_VERIFIABLE' });
  });
});

describe('rapporto della sera e audit', () => {
  /** Dati veri a quell'istante, coi conteggi dei consensi dichiarati dalla prova. */
  async function eveningFacts(now: Date, approvals: Partial<EveningReportStoredFacts['approvals']> = {}) {
    const facts = await readEveningReportFacts(db, { organizationId: A.org, now });
    return { ...facts, approvals: { ...facts.approvals, ...approvals } };
  }
  const event = (kind: string, iso: string, target: Org = A, approvalId: string = randomUUID()) =>
    raw.approvalEvent({ organizationId: target.org, userId: target.user, kind, at: at(iso), approvalId });
  const item = async (id: string, key: string) => (await read(A, id)).audit.find((entry) => entry.key === `approvals.${key}`);

  it('riconta solo la giornata, fino all’istante dei dati, solo della stessa azienda', async () => {
    await event('approval_requested', '2026-12-08T22:30:00Z'); // ieri a Roma (23:30)
    await event('approval_requested', '2026-12-08T23:30:00Z'); // oggi a Roma (00:30)
    await event('approval_requested', '2026-12-09T18:05:00Z'); // dopo i dati
    await event('approval_requested', '2026-12-09T10:00:00Z', B);
    await event('approval_consumed', '2026-12-09T11:00:00Z');
    const id = await save(A, { taskKey: 'ceo.evening_report', facts: await eveningFacts(NOW, { requestedToday: 1, consumedToday: 1 }), output: evening() });
    expect(await item(id, 'requestedToday')).toMatchObject({ outcome: 'match', declared: 1, audited: 1 });
    expect(await item(id, 'consumedToday')).toMatchObject({ outcome: 'match' });
    expect((await read(A, id)).outcome).toBe('no_discrepancy');
  });

  it('conteggio diverso dall’audit: discordanza, anche per i dati della versione 1', async () => {
    await event('approval_approved', '2026-12-09T09:00:00Z');
    const { queued: _q, oldestQueuedHours: _h, lastQueuedExpectedDay: _d, ...v1 } = (await eveningFacts(NOW)).approvals;
    const facts = { ...(await eveningFacts(NOW)), schemaVersion: 1, approvals: { ...v1, approvedToday: 3 } };
    const id = await save(A, { taskKey: 'ceo.evening_report', facts, output: evening() });
    expect(await item(id, 'approvedToday')).toEqual({ key: 'approvals.approvedToday', outcome: 'different', declared: 3, audited: 1, reason: null });
    expect((await read(A, id)).discrepancies).toEqual([{ code: 'AUDIT_MISMATCH', count: 1, details: ['approvals.approvedToday'] }]);
    expect(await evidence(A)).toMatchObject({ outcome: 'not_met', reason: 'CEO_CLAIMS_OPEN' });
  });

  it('eventi a ridosso della mezzanotte di Roma o dell’istante dei dati: non ricostruibile, mai «diverso»', async () => {
    await event('approval_rejected', '2026-12-08T22:59:57Z');
    await event('approval_revoked', '2026-12-09T18:00:03Z');
    for (const declared of [0, 1]) {
      const id = await save(A, { taskKey: 'ceo.evening_report', facts: await eveningFacts(NOW, { rejectedToday: declared, revokedToday: declared }), output: evening() });
      expect(await item(id, 'rejectedToday')).toMatchObject({ outcome: 'not_reconstructable', reason: 'NEAR_BOUNDARY' });
      expect(await item(id, 'revokedToday')).toMatchObject({ outcome: 'not_reconstructable', reason: 'NEAR_BOUNDARY' });
      expect((await read(A, id)).outcome).toBe('no_discrepancy');
    }
    const id = await save(A, { taskKey: 'ceo.evening_report', facts: await eveningFacts(NOW, { rejectedToday: 2 }), output: evening() });
    expect(await item(id, 'rejectedToday')).toMatchObject({ outcome: 'different' });
  });

  it('cambio d’ora: il 25/10/2026 a Roma dura 25 ore, il 29/03/2026 ne dura 23', async () => {
    await event('approval_expired', '2026-10-24T21:30:00Z'); // 23:30 del 24, ora legale
    await event('approval_expired', '2026-10-24T22:30:00Z'); // 00:30 del 25, ora legale
    await event('approval_expired', '2026-10-25T22:30:00Z'); // 23:30 del 25, ora solare
    const autumn = await save(A, { taskKey: 'ceo.evening_report', facts: await eveningFacts(at('2026-10-25T22:50:00Z'), { expiredToday: 2 }), output: evening() });
    expect(await item(autumn, 'expiredToday')).toMatchObject({ outcome: 'match', audited: 2 });
    await event('approval_expired', '2026-03-28T22:30:00Z'); // 23:30 del 28, ora solare
    await event('approval_expired', '2026-03-28T23:30:00Z'); // 00:30 del 29, ora solare
    await event('approval_expired', '2026-03-29T21:30:00Z'); // 23:30 del 29, ora legale
    const spring = await save(A, { taskKey: 'ceo.evening_report', facts: await eveningFacts(at('2026-03-29T21:50:00Z'), { expiredToday: 2 }), output: evening() });
    expect(await item(spring, 'expiredToday')).toMatchObject({ outcome: 'match', audited: 2 });
  });
});

describe('finestra, giudizio ed evidenza', () => {
  it('nessun rapporto ⇒ non valutabile; una discordanza si chiude solo con l’ultimo giudizio «da rifare» o «respinto»', async () => {
    expect(await evidence(A)).toMatchObject({ outcome: 'not_assessable', reason: 'NO_DATA' });
    const facts = await readBriefingFacts(db, { organizationId: A.org, now: NOW });
    const good = await save(A, { taskKey: 'ceo.briefing', facts, output: briefing('Tutto bene.') });
    const bad = await save(A, { taskKey: 'ceo.briefing', facts, output: briefing('Ci sono 8473 rate.'), finishedAt: new Date(NOW.getTime() - 3_600_000) });
    const expected = async (state: string, outcome: string) => {
      const reviews = await list(A);
      expect(reviews.items.find((entry) => entry.reportId === bad)?.state).toBe(state);
      expect((await read(A, bad)).state).toBe(state);
      expect(await evidence(A)).toMatchObject({
        outcome,
        counts: { days: 30, ceoReports: 2, claimsNoDiscrepancy: 1, claimsOpen: reviews.counts.open, claimsClosed: reviews.counts.closed },
      });
      return reviews;
    };
    // aperta in cima anche se più vecchia
    expect((await expected('open', 'not_met')).items.map((entry) => entry.reportId)).toEqual([bad, good]);
    await judge(A, bad, 1, 'accepted');
    await expected('open', 'not_met');
    await judge(A, bad, 2, 'rework');
    expect((await expected('closed', 'met')).items.map((entry) => entry.reportId)).toEqual([good, bad]);
    await judge(A, bad, 3, 'accepted');
    await expected('open', 'not_met');
    await judge(A, bad, 4, 'rejected');
    await expected('closed', 'met');
  });

  it('conta il completamento negli ultimi 30 giorni; gli altri agenti, i non completati e le altre aziende restano fuori', async () => {
    const facts = { schemaVersion: 99 };
    const edge = NOW.getTime() - GATE_CEO_CLAIMS_DAYS * 86_400_000;
    const inside = await save(A, { taskKey: 'ceo.briefing', facts, output: {}, finishedAt: new Date(edge) });
    const old = await save(A, { taskKey: 'ceo.briefing', facts, output: {}, finishedAt: new Date(edge - 1) });
    const cto = await save(A, { taskKey: 'cto.system_report', facts, output: {} });
    const queued = await save(A, { taskKey: 'ceo.briefing', facts, output: {}, status: 'queued' });
    const foreign = await save(B, { taskKey: 'ceo.briefing', facts, output: {} });
    expect((await list(A)).items.map((entry) => entry.reportId)).toEqual([inside]);
    const kind = (id: string) => db.transaction((tx) => readCeoClaimReviewIn(tx, { organizationId: A.org, reportId: id })).then((result) => result.kind);
    expect(await kind(old)).toBe('ok');
    expect(await kind(cto)).toBe('not_ceo');
    expect(await kind(queued)).toBe('not_completed');
    expect(await kind(foreign)).toBe('not_found');
  });

  it('un compito del CEO sconosciuto al riscontro non passa in silenzio', async () => {
    await save(A, { taskKey: 'ceo.compito_futuro', facts: { schemaVersion: 1 }, output: {} });
    expect((await list(A)).items[0]).toMatchObject({ outcome: 'not_verifiable', unverifiableReason: 'TASK_NOT_COVERED', state: 'open' });
  });

  it('più lotti: nessuna riga persa né ripetuta', async () => {
    const facts = await readBriefingFacts(db, { organizationId: A.org, now: NOW });
    const total = CEO_CLAIM_BATCH_SIZE * 2 + 1;
    await raw.reports(
      Array.from({ length: total }, () => ({ organizationId: A.org, agentId: A.ceo, userId: A.user, taskKey: 'ceo.briefing', finishedAt: NOW, facts, output: briefing('Tutto bene.') })),
    );
    const reviews = await list(A);
    expect(new Set(reviews.items.map((entry) => entry.reportId)).size).toBe(total);
    expect(reviews.counts).toEqual({ reports: total, noDiscrepancy: total, open: 0, closed: 0, openNotVerifiable: 0 });
  });
});
