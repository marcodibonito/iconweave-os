import { randomBytes } from 'node:crypto';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runApiSecurityScenarios } from './run-api-security.js';

// Parte API della batteria ostile su PostgreSQL reale (puntata 81): i tre scenari girano su un database usa e getta e
// ogni controllo passa. Un controllo fallito qui è un difetto vero dell'API (o un catalogo da aggiornare).

let database: TestDatabase;

beforeAll(async () => {
  database = await createTestDatabase();
});

afterAll(async () => {
  await database?.drop();
});

describe('batteria ostile, parte API', () => {
  it('isolamento tra aziende, CSV del bilancio e registro: tutti i controlli passano', async () => {
    const result = await runApiSecurityScenarios({ databaseUrl: database.url, profile: 'piccolo', sentinelSeed: randomBytes(8).toString('hex') });
    expect(result.scenarios.map((scenario) => scenario.key)).toEqual(['tenant_isolation', 'management_csv', 'api_logs']);
    for (const scenario of result.scenarios) {
      const failed = scenario.checks.filter((check) => check.outcome === 'failed');
      expect({ key: scenario.key, error: scenario.error, failed, notes: failed.length || scenario.error ? scenario.notes : [] }).toEqual({
        key: scenario.key,
        error: null,
        failed: [],
        notes: [],
      });
      expect(scenario.checks.length).toBeGreaterThan(0);
      expect(scenario.cases).toBeGreaterThan(0);
    }
  }, 300_000);
});
