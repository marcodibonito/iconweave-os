import { expect } from 'vitest';
import { type CeoAuditCounts, CEO_AUDIT_COUNT_KEYS, ceoClaimNumbers, type CeoReportTaskKey, reviewCeoClaims } from '../src/index.js';

// Aiuto delle prove del riscontro dell'audit: lo usano anche le prove dei singoli compiti, coi loro dati.

/** Conteggi dell'audit esatti (nessun evento a ridosso dei confini). */
export const exactAudit = (counts: Partial<Record<keyof CeoAuditCounts, number>>): CeoAuditCounts =>
  Object.fromEntries(
    CEO_AUDIT_COUNT_KEYS.map((key) => [key, { inWindow: counts[key] ?? 0, certain: counts[key] ?? 0, possible: counts[key] ?? 0 }]),
  ) as unknown as CeoAuditCounts;

interface Checks {
  results: ReadonlyArray<{ check: string; severity: string; passed: boolean; details: readonly string[]; count: number }>;
}

const CODES: Readonly<Record<string, string>> = { numbers: 'INVENTED_NUMBER', actions: 'ACTION_CLAIM', amounts: 'AMOUNT_CLAIM', refs: 'UNKNOWN_REF' };

/** Il riscontro dice esattamente gli errori gravi del controllo del compito, e i numeri non trovati sono quelli inventati. */
export function expectSameAsCheck(taskKey: CeoReportTaskKey, output: unknown, facts: unknown, checks: Checks): void {
  const audit = taskKey === 'ceo.evening_report' ? exactAudit((facts as { approvals: Record<string, number> }).approvals) : null;
  const review = reviewCeoClaims({ taskKey, facts, inputHash: 'a', recomputedHash: 'a', output, audit });
  const grave = checks.results.filter((result) => result.severity === 'grave' && !result.passed);
  expect(review.unverifiableReason).toBeNull();
  expect(review.discrepancies).toEqual(grave.map((result) => ({ code: CODES[result.check], count: result.count, details: result.details })));
  expect(review.outcome).toBe(grave.length > 0 ? 'discrepancy' : 'no_discrepancy');
  const missing = ceoClaimNumbers({ taskKey, facts, output }).filter((item) => item.source === 'not_found');
  const numbers = checks.results.find((result) => result.check === 'numbers');
  expect(missing).toHaveLength(numbers?.count ?? -1);
  expect(missing.slice(0, 10).map((item) => item.token)).toEqual(numbers?.details);
}
