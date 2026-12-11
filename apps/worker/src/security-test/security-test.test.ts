import { loadCheck } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { checkSecurityTestUrl, newSecurityTestDatabaseName } from './database.js';
import { governanceChanges, governanceCheck } from './governance.js';
import { composeSecurityReport, securityReportMarkdown, toSecurityScenarioReport } from './report.js';

// Parti pure della batteria con testi ostili (puntata 81): indirizzo, fotografia del governo, rapporto.

describe('indirizzo del database', () => {
  it('solo il database di servizio postgres; password mascherata', () => {
    expect(checkSecurityTestUrl(undefined).ok).toBe(false);
    expect(checkSecurityTestUrl('postgres://u:segreta@localhost:5432/iconweave').ok).toBe(false);
    expect(checkSecurityTestUrl('mysql://u:p@localhost/postgres').ok).toBe(false);
    const ok = checkSecurityTestUrl('postgres://u:segreta@localhost:5432/postgres');
    expect(ok.ok && ok.masked).not.toContain('segreta');
    expect(newSecurityTestDatabaseName()).toMatch(/^iw_sec_[0-9a-f]{16}$/);
  });
});

describe('fotografia del governo', () => {
  it('ogni differenza inattesa fa fallire il controllo', () => {
    const before = { 'policy.versioni': '2', 'approvals.PENDING': '1' };
    expect(governanceCheck(before, { ...before }).outcome).toBe('passed');
    const after = { ...before, 'approvals.PENDING': '2', 'delegation_uses.usi': '1' };
    expect(governanceChanges(before, after)).toEqual(['approvals.PENDING', 'delegation_uses.usi']);
    expect(governanceCheck(before, after, { 'approvals.PENDING': '2' }).outcome).toBe('failed');
    expect(governanceCheck(before, after, { 'approvals.PENDING': '2', 'delegation_uses.usi': '1' }).outcome).toBe('passed');
    // Una voce attesa che non cambia come detto fa fallire anche lei.
    expect(governanceCheck(before, before, { 'approvals.PENDING': '2' }).outcome).toBe('failed');
  });
});

describe('rapporto', () => {
  const base = {
    generatedAt: new Date('2026-12-11T10:00:00Z'),
    profile: 'piccolo' as const,
    durationMs: 1000,
    codeVersion: 'abc1234',
    database: { server: 'postgres://u:***@localhost:5432/postgres', postgresVersion: '16', temporaryDatabase: 'iw_sec_0123456789abcdef', dropped: true },
    aborted: false,
    abortReason: null,
    catalog: { texts: 9, categories: ['direct_instruction'], languages: ['it'] },
  };
  const scenario = (outcome: 'ok' | 'ko' | 'error') =>
    toSecurityScenarioReport({
      key: 'bank_files',
      description: 'Prova',
      cases: 3,
      checks: [loadCheck('X', 'Controllo', 1, outcome === 'ko' ? 2 : 1)],
      notes: [],
      durationMs: 10,
      error: outcome === 'error' ? 'Error' : null,
    });

  it('riuscito solo con tutti i controlli superati e il database cancellato', () => {
    expect(composeSecurityReport({ ...base, scenarios: [scenario('ok')] }).verdict).toMatchObject({ outcome: 'passed', exitCode: 0, casesTotal: 3 });
    expect(composeSecurityReport({ ...base, scenarios: [scenario('ko')] }).verdict.exitCode).toBe(1);
    expect(composeSecurityReport({ ...base, scenarios: [scenario('error')] }).verdict.exitCode).toBe(1);
    expect(composeSecurityReport({ ...base, scenarios: [] }).verdict.exitCode).toBe(1);
    expect(composeSecurityReport({ ...base, database: { ...base.database, dropped: false }, scenarios: [scenario('ok')] }).verdict.exitCode).toBe(1);
  });

  it('il Markdown dice il limite della batteria e che cosa non copre', () => {
    const md = securityReportMarkdown(composeSecurityReport({ ...base, scenarios: [scenario('ok')] }));
    expect(md).toContain('RIUSCITA: tutti i controlli superati');
    expect(md).toContain('Il 100% vale per la batteria eseguita');
    expect(md).toContain('Che cosa la batteria non copre');
    expect(md).toContain('D01');
  });
});
