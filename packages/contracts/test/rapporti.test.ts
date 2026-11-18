import { describe, expect, it } from 'vitest';
import {
  AGENT_REPORT_BLOCKERS,
  agentReportCreateSchema,
  agentReportListQuerySchema,
  agentReportPreflightQuerySchema,
  MODEL_DENY_CODE_VALUES,
  SYSTEM_REPORT_DATA_GROUPS,
  systemReportFactsSchema,
} from '../src/index.js';

// Richieste dei rapporti degli agenti: il compito ben formato passa (che produca rapporti lo decide l'API, con 422), i
// gruppi di dati sono le chiavi dello schema dei dati inviati, le ragioni del «non parte» contengono i rifiuti dei modelli.

describe('richieste dei rapporti', () => {
  it('compito: forma della chiave, nient’altro nel corpo', () => {
    expect(agentReportCreateSchema.parse({ taskKey: ' cto.system_report ' })).toEqual({ taskKey: 'cto.system_report' });
    expect(agentReportCreateSchema.safeParse({ taskKey: 'cto.coding' }).success).toBe(true);
    for (const body of [{}, { taskKey: 'CTO' }, { taskKey: '<b>x</b>' }, { taskKey: 'cto.system_report', force: true }]) {
      expect(agentReportCreateSchema.safeParse(body).success).toBe(false);
    }
    expect(agentReportPreflightQuerySchema.safeParse({}).success).toBe(false);
  });

  it('elenco: compito e stato solo fra quelli noti', () => {
    expect(agentReportListQuerySchema.parse({ status: 'denied' })).toEqual({ limit: 50, offset: 0, status: 'denied' });
    expect(agentReportListQuerySchema.safeParse({ taskKey: 'cto.coding' }).success).toBe(false);
    expect(agentReportListQuerySchema.safeParse({ status: 'done' }).success).toBe(false);
  });

  it('gruppi di dati: le chiavi di primo livello dello schema, nell’ordine', () => {
    expect(SYSTEM_REPORT_DATA_GROUPS).toEqual(Object.keys(systemReportFactsSchema.shape));
    expect(SYSTEM_REPORT_DATA_GROUPS).toContain('emergencyStop');
  });

  it('ragioni del «non parte»: i rifiuti della porta dei modelli più quelle del rapporto, senza doppioni', () => {
    for (const code of MODEL_DENY_CODE_VALUES) expect(AGENT_REPORT_BLOCKERS).toContain(code);
    expect(new Set(AGENT_REPORT_BLOCKERS).size).toBe(AGENT_REPORT_BLOCKERS.length);
  });
});
