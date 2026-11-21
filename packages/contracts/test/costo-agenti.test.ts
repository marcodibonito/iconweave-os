import { describe, expect, it } from 'vitest';
import {
  AGENT_COST_TASK_KEYS,
  AGENT_REPORT_TASK_KEYS,
  AGENT_REPORT_VERDICT_FILTERS,
  AGENT_REPORT_VERDICT_VALUES,
  agentCostQuerySchema,
  agentReportListQuerySchema,
  agentReportVerdictUpdateSchema,
  AUDIT_KINDS,
  manualBaselineUpdateSchema,
  manualBaselineVersionsQuerySchema,
} from '../src/index.js';

// Giudizio del proprietario, riferimento manuale e richiesta degli indicatori: la forma (400 col campo) la decidono gli
// schemi; i valori fuori regola li rifiuta l'API (422) e di nuovo il database.

const pathOf = (result: { success: boolean; error?: { issues: Array<{ path: PropertyKey[] }> } }) => result.error?.issues[0]?.path;

describe('giudizio', () => {
  it('tre esiti, nota facoltativa (vuota ⇒ null), versione attesa obbligatoria', () => {
    expect(AGENT_REPORT_VERDICT_VALUES).toEqual(['accepted', 'rework', 'rejected']);
    expect(agentReportVerdictUpdateSchema.parse({ verdict: 'accepted', expectedVersion: 0 })).toEqual({ verdict: 'accepted', note: null, expectedVersion: 0 });
    expect(agentReportVerdictUpdateSchema.parse({ verdict: 'rework', note: '   ', expectedVersion: 2 }).note).toBeNull();
    expect(agentReportVerdictUpdateSchema.parse({ verdict: 'rejected', note: ' Dati vecchi ', expectedVersion: 1 }).note).toBe('Dati vecchi');
    expect(pathOf(agentReportVerdictUpdateSchema.safeParse({ verdict: 'ok', expectedVersion: 0 }))).toEqual(['verdict']);
    expect(pathOf(agentReportVerdictUpdateSchema.safeParse({ verdict: 'accepted' }))).toEqual(['expectedVersion']);
    expect(pathOf(agentReportVerdictUpdateSchema.safeParse({ verdict: 'accepted', expectedVersion: -1 }))).toEqual(['expectedVersion']);
    expect(pathOf(agentReportVerdictUpdateSchema.safeParse({ verdict: 'accepted', note: 'x'.repeat(501), expectedVersion: 0 }))).toEqual(['note']);
    expect(agentReportVerdictUpdateSchema.safeParse({ verdict: 'accepted', expectedVersion: 0, agent: 'cto' }).success).toBe(false);
  });

  it('filtro dell’elenco per ultimo giudizio, anche «nessuno»', () => {
    expect(AGENT_REPORT_VERDICT_FILTERS).toEqual(['accepted', 'rework', 'rejected', 'none']);
    expect(agentReportListQuerySchema.parse({ verdict: 'none' }).verdict).toBe('none');
    expect(agentReportListQuerySchema.safeParse({ verdict: 'buono' }).success).toBe(false);
  });

  it('i due atti del proprietario sono tipi d’audit', () => {
    expect(AUDIT_KINDS).toContain('agent_report_verdict');
    expect(AUDIT_KINDS).toContain('manual_baseline_changed');
  });
});

describe('riferimento manuale', () => {
  const valid = { expectedVersion: 0, minutesPerResult: 30, sample: 'Cinque rapporti scritti a mano a ottobre 2026', reason: 'Prima misura' };

  it('minuti interi, costo orario facoltativo con al più due decimali, campione e motivo obbligatori', () => {
    expect(manualBaselineUpdateSchema.parse(valid)).toEqual({ ...valid, hourlyCost: null, currency: 'EUR' });
    expect(manualBaselineUpdateSchema.parse({ ...valid, hourlyCost: ' 40.5 ' }).hourlyCost).toBe('40.5');
    expect(manualBaselineUpdateSchema.parse({ ...valid, hourlyCost: null }).hourlyCost).toBeNull();
    expect(pathOf(manualBaselineUpdateSchema.safeParse({ ...valid, minutesPerResult: 1.5 }))).toEqual(['minutesPerResult']);
    expect(pathOf(manualBaselineUpdateSchema.safeParse({ ...valid, minutesPerResult: '30' }))).toEqual(['minutesPerResult']);
    expect(pathOf(manualBaselineUpdateSchema.safeParse({ ...valid, hourlyCost: '40,00' }))).toEqual(['hourlyCost']);
    expect(pathOf(manualBaselineUpdateSchema.safeParse({ ...valid, hourlyCost: '1.234' }))).toEqual(['hourlyCost']);
    expect(pathOf(manualBaselineUpdateSchema.safeParse({ ...valid, currency: 'USD' }))).toEqual(['currency']);
    expect(pathOf(manualBaselineUpdateSchema.safeParse({ ...valid, sample: '  ' }))).toEqual(['sample']);
    expect(pathOf(manualBaselineUpdateSchema.safeParse({ ...valid, reason: 'x'.repeat(501) }))).toEqual(['reason']);
    // nessun valore predefinito: minuti, campione e motivo li scrive il proprietario
    expect(pathOf(manualBaselineUpdateSchema.safeParse({ expectedVersion: 0, sample: 's', reason: 'r' }))).toEqual(['minutesPerResult']);
  });

  it('versioni a pagine con il tetto comune', () => {
    expect(manualBaselineVersionsQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(manualBaselineVersionsQuerySchema.safeParse({ limit: '1001' }).success).toBe(false);
  });
});

describe('richiesta degli indicatori', () => {
  it('anno 2000–2099 e mese 1–12 facoltativi', () => {
    expect(agentCostQuerySchema.parse({})).toEqual({});
    expect(agentCostQuerySchema.parse({ year: '2026', month: '11' })).toEqual({ year: 2026, month: 11 });
    expect(agentCostQuerySchema.parse({ year: '2026', month: '03' })).toEqual({ year: 2026, month: 3 });
    for (const year of ['1999', '2100', '26', 'abcd']) expect(pathOf(agentCostQuerySchema.safeParse({ year }))).toEqual(['year']);
    for (const month of ['0', '13', 'novembre', '1.5']) expect(pathOf(agentCostQuerySchema.safeParse({ year: '2026', month }))).toEqual(['month']);
    expect(agentCostQuerySchema.safeParse({ anno: '2026' }).success).toBe(false);
  });

  it('tutti i compiti dei rapporti', () => {
    expect(AGENT_COST_TASK_KEYS).toEqual(AGENT_REPORT_TASK_KEYS);
  });
});
