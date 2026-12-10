import { CEO_AUDIT_APPROVAL_KINDS, CEO_AUDIT_BOUNDARY_SECONDS, CEO_AUDIT_COUNT_KEYS, type CeoAuditCounts, type EveningReportOutput, reviewCeoClaims } from '@iconweave/contracts';
import { romeDayWindow } from '@iconweave/core';
import { eq, readEveningReportFacts, schema } from '@iconweave/database';
import { APPROVAL_TTL_MS } from '@iconweave/governor';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { approvedActionRequest, decideApproval, expireApprovals, revokeApproval, ToolGateway } from '../src/index.js';
import { type Bench, emailAction, fakeProviders, grant, ownerGrant, presentIfQueued, startBench } from './setup.js';

// Riscontro dell'audit (puntata 79): i conteggi dei consensi nei dati della sera e gli eventi dell'audit scritti dal
// motore vero (Tool Gateway e approvazioni) dicono lo stesso numero per ogni passaggio. Su PostgreSQL reale, fornitori finti.

let bench: Bench;
beforeAll(async () => {
  bench = await startBench();
  await ownerGrant(bench, bench.orgA, bench.userA, grant({ operationType: 'mail.message.send' }));
});
afterAll(async () => {
  await bench?.close();
});

const OUTPUT: EveningReportOutput = { summary: 'Giornata chiusa.', status: 'ok', happened: [], stillOpen: [], tomorrow: [], suggestions: [] };

it('chiesti, approvati, rifiutati, revocati, scaduti e usati: ogni passaggio ha un evento, una volta sola', async () => {
  // Orologio dell'applicazione allineato a quello del database, che data gli eventi.
  bench.clock.set(new Date());
  const gw = new ToolGateway({ db: bench.db, providers: Object.values(fakeProviders()), executorId: 'worker-1', clock: bench.clock, leaseMs: 60_000, timeoutMs: 5_000 });
  const request = async () => {
    const action = emailAction(bench.orgA);
    const result = await gw.execute(bench.orgA, action);
    if (result.status !== 'APPROVAL_REQUIRED') throw new Error(`Atteso un consenso: ${result.status}`);
    // una seconda consegna ritrova la stessa richiesta e non scrive un altro evento
    await gw.execute(bench.orgA, action);
    await presentIfQueued(bench.db, bench.orgA, bench.userA, result.approvalId, bench.clock.now());
    return result.approvalId;
  };
  const decide = async (approvalId: string, decision: 'approve' | 'reject') => {
    const [row] = await bench.db.select().from(schema.approvals).where(eq(schema.approvals.id, approvalId));
    if (!row) throw new Error('Consenso assente');
    await decideApproval(
      bench.db,
      { organizationId: bench.orgA, userId: bench.userA, approvalId, decision, expectedPayloadHash: row.payloadHash, expectedVersion: row.version, reason: 'Prova', now: bench.clock.now() },
      async () => undefined,
    );
    return row.version + 1;
  };
  const [used, rejected, revoked] = [await request(), await request(), await request()];
  await request();
  await decide(used, 'approve');
  await decide(rejected, 'reject');
  const version = await decide(revoked, 'approve');
  await gw.execute(bench.orgA, await approvedActionRequest(bench.db, bench.orgA, used));
  await revokeApproval(bench.db, { organizationId: bench.orgA, userId: bench.userA, approvalId: revoked, expectedVersion: version, reason: 'Prova', now: bench.clock.now() });

  const generatedAt = new Date(Date.now() + 60_000);
  const facts = await readEveningReportFacts(bench.db, { organizationId: bench.orgA, now: generatedAt });
  const events = await bench.db.select({ kind: schema.auditEvents.kind, at: schema.auditEvents.createdAt, approvalId: schema.auditEvents.approvalId }).from(schema.auditEvents).where(eq(schema.auditEvents.organizationId, bench.orgA));
  const of = (kind: string) => events.filter((event) => event.kind === kind);
  const audit = Object.fromEntries(
    CEO_AUDIT_COUNT_KEYS.map((key) => {
      const own = of(CEO_AUDIT_APPROVAL_KINDS[key]);
      expect(new Set(own.map((event) => event.approvalId)).size).toBe(own.length);
      return [key, { inWindow: own.length, certain: own.length, possible: own.length }];
    }),
  ) as unknown as CeoAuditCounts;
  expect(CEO_AUDIT_COUNT_KEYS.map((key) => audit[key].inWindow)).toEqual([4, 2, 1, 1, 0, 1]);
  // A cavallo della mezzanotte di Roma i dati contano solo una parte dei passaggi: lì il confronto non si può fare qui.
  const dayStart = romeDayWindow(generatedAt).start.getTime();
  if (events.every((event) => new Date(event.at).getTime() > dayStart + CEO_AUDIT_BOUNDARY_SECONDS * 1000)) {
    const review = reviewCeoClaims({ taskKey: 'ceo.evening_report', facts, inputHash: 'h', recomputedHash: 'h', output: OUTPUT, audit });
    expect(review.audit.slice(0, CEO_AUDIT_COUNT_KEYS.length).map((item) => item.outcome)).toEqual(CEO_AUDIT_COUNT_KEYS.map(() => 'match'));
  }

  // Scadenza: un evento per consenso scaduto, anche se il giro ripassa.
  const late = await request();
  await decide(late, 'approve');
  const after = new Date(bench.clock.now().getTime() + APPROVAL_TTL_MS + 1000);
  await expireApprovals(bench.db, { now: after });
  await expireApprovals(bench.db, { now: after });
  const expired = await bench.db.select().from(schema.auditEvents).where(eq(schema.auditEvents.approvalId, late));
  expect(expired.filter((event) => event.kind === 'approval_expired')).toHaveLength(1);
});
