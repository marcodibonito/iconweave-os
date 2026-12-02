import {
  LOAD_CHECK_OUTCOME_VALUES,
  LOAD_TEST_PROFILE_VALUES,
  LOAD_TEST_UNKNOWN_VERSION,
  LOAD_THRESHOLD_OUTCOME_VALUES,
  loadTestReportSchema,
} from '@iconweave/contracts';
import { LOAD_CHECK_OUTCOMES, LOAD_TEST_PROFILE_KEYS, LOAD_THRESHOLD_OUTCOMES, loadCheck, evaluateThreshold, OPERATIONS } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { checkLoadTestUrl, maskDatabaseUrl, newLoadTestDatabaseName } from './database.js';
import { codeVersion, composeReport, describeError, reportMarkdown, toScenarioReport } from './report.js';
import { L2_VARIANTS, l2Operations, l2Payload } from './scenarios.js';

// Parti della prova sotto carico che non chiedono il database: indirizzo, nomi, operazioni L2, rapporto.

describe('prova sotto carico: indirizzo del database', () => {
  it('accetta solo il database di servizio «postgres» e maschera la password', () => {
    const ok = checkLoadTestUrl('postgres://utente:segreto@localhost:5432/postgres');
    expect(ok).toEqual({ ok: true, url: 'postgres://utente:segreto@localhost:5432/postgres', masked: 'postgres://utente:***@localhost:5432/postgres' });
    for (const raw of [
      undefined,
      '',
      'non un indirizzo',
      'mysql://utente:segreto@localhost/postgres',
      'postgres://utente:segreto@localhost:5432/iconweave',
      'postgres://utente:segreto@localhost:5432/',
      'postgres://utente:segreto@localhost:5432/iw_load_0123456789abcdef',
    ]) {
      const checked = checkLoadTestUrl(raw);
      expect(checked.ok, String(raw)).toBe(false);
      if (!checked.ok) expect(checked.message).not.toContain('segreto');
    }
    expect(maskDatabaseUrl('postgres://utente:segreto@host/postgres?sslmode=require')).toBe('postgres://utente:***@host/postgres');
    expect(maskDatabaseUrl('postgres://host/postgres')).toBe('postgres://host/postgres');
  });

  it('nomi del database usa e getta sempre nuovi e nella forma ammessa', () => {
    const names = new Set(Array.from({ length: 50 }, newLoadTestDatabaseName));
    expect(names.size).toBe(50);
    for (const name of names) expect(name).toMatch(/^iw_load_[0-9a-f]{16}$/);
  });
});

describe('prova sotto carico: operazioni L2', () => {
  it('tutte le operazioni L2 del registro (di base o per escalation), mai le L3', () => {
    const types = l2Operations().map((op) => op.type);
    for (const op of OPERATIONS) {
      if (op.effect === 'effect' && op.baseLevel === 'L2') expect(types).toContain(op.type);
      if (op.baseLevel === 'L3') expect(types).not.toContain(op.type);
    }
    expect(types).toEqual(expect.arrayContaining(['mail.message.send', 'calendar.event.create']));
    expect(L2_VARIANTS).toHaveLength(8);
  });

  it('il payload porta l’operazione a L2: campi obbligatori e destinatari presenti', () => {
    for (const op of l2Operations()) {
      const payload = l2Payload(op, 't');
      for (const field of op.requiredFields) expect(payload[field], `${op.type}.${field}`).toBeDefined();
      if (op.baseLevel !== 'L2' && op.recipientsField) expect(payload[op.recipientsField]).toEqual(['ospite@example.test']);
    }
  });
});

describe('prova sotto carico: rapporto', () => {
  it('copie dei contratti uguali a core', () => {
    expect([...LOAD_TEST_PROFILE_VALUES]).toEqual([...LOAD_TEST_PROFILE_KEYS]);
    expect([...LOAD_CHECK_OUTCOME_VALUES]).toEqual([...LOAD_CHECK_OUTCOMES]);
    expect([...LOAD_THRESHOLD_OUTCOME_VALUES]).toEqual([...LOAD_THRESHOLD_OUTCOMES]);
  });

  it('errori descritti senza testo; versione del codice «non nota» fuori da un repository', async () => {
    const error = Object.assign(new Error('connessione a postgres://u:segreto@h/db rifiutata'), { code: 'ECONNREFUSED' });
    expect(describeError(error)).toBe('Error (ECONNREFUSED)');
    expect(describeError('testo')).toBe('Errore');
    expect(await codeVersion('/')).toBe(LOAD_TEST_UNKNOWN_VERSION);
  });

  it('una soglia oltre non fa fallire, un controllo fallito sì; il Markdown lo dice in italiano', () => {
    const base = {
      generatedAt: new Date('2026-12-02T08:00:00.000Z'),
      profile: 'piccolo' as const,
      durationMs: 1234,
      codeVersion: 'abc1234',
      machine: { cpuModel: 'CPU', cpuCount: 4, memoryTotalMb: 8192, platform: 'linux', release: '6', arch: 'x64', node: 'v26' },
      database: { server: 'postgres://u:***@h:5432/postgres', postgresVersion: '16.15', temporaryDatabase: 'iw_load_0123456789abcdef', dropped: true },
      aborted: false,
      abortReason: null,
    };
    const draft = {
      key: 'repeated_deliveries' as const,
      title: 'Consegne ripetute',
      description: 'Descrizione',
      concurrency: 8,
      latencies: [],
      measures: [],
      checks: [loadCheck('PROVIDER_CALLS', 'Chiamate', 3, 3)],
      thresholds: [evaluateThreshold('delivery_ms_p95', 9999)],
    };
    const slow = composeReport({ ...base, scenarios: [toScenarioReport({ key: draft.key, title: draft.title, draft, durationMs: 10, error: null })] });
    expect(slow.verdict).toMatchObject({ outcome: 'passed', thresholds: 'over', exitCode: 0 });
    expect(slow.sustainableConcurrency).toBeNull();
    expect(loadTestReportSchema.parse(slow)).toEqual(slow);
    const text = reportMarkdown(slow);
    expect(text).toContain('RIUSCITA');
    expect(text).toContain('proposte, non approvate');
    expect(text).toContain('## Concorrenza sostenibile osservata');
    expect(text).toContain('## Quando ripetere la prova');

    const broken = composeReport({
      ...base,
      scenarios: [toScenarioReport({ key: draft.key, title: draft.title, draft: { ...draft, checks: [loadCheck('PROVIDER_CALLS', 'Chiamate', 3, 4)] }, durationMs: 10, error: null })],
    });
    expect(broken.verdict).toMatchObject({ outcome: 'failed', exitCode: 1, checksFailed: 1 });
    expect(reportMarkdown(broken)).toContain('NON superato');
    const interrupted = composeReport({ ...base, scenarios: [toScenarioReport({ key: draft.key, title: draft.title, draft: null, durationMs: 10, error: 'Error' })] });
    expect(interrupted.verdict).toMatchObject({ outcome: 'failed', exitCode: 1 });
    expect(interrupted.scenarios[0]).toMatchObject({ interrupted: true, checkOutcome: 'failed' });
  });
});
