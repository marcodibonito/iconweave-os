import { describe, expect, it } from 'vitest';
import {
  MODEL_CALL_INTERRUPTED_ERROR_CODE,
  MODEL_ROUTE_VALUES,
  SYSTEM_REPORT_CODES,
  SYSTEM_REPORT_MODEL_ERROR_CODES,
  systemReportCode,
  systemReportErrorCode,
  systemReportFactsSchema,
  systemReportFactsV1Schema,
  systemReportStoredFactsSchema,
} from '../src/index.js';

// Puntata 110: nei dati del rapporto tecnico del CTO il codice delle chiamate chiuse come interrotte (puntata 106) ha un
// codice suo invece di `OTHER`. Aggiungere un valore all'insieme chiuso non cambia la forma: nessuna versione nuova dello
// schema, i rapporti salvati prima si rileggono com'erano.

const runConnection = { configured: 'yes', active: false, lastRun: null, failedLast7Days: 0 };
const route = (name: string, lastCall: unknown = null) => ({
  route: name,
  declared: true,
  configured: true,
  endpoints: [],
  reauthorizationRequired: false,
  declaredAt: '2026-12-18T07:00:00.000Z',
  lastCall,
  callsLast7Days: 2,
  failedLast7Days: 1,
});
const facts = (code: string, schemaVersion = 2) => ({
  schemaVersion,
  generatedAt: '2026-12-23T07:00:00.000Z',
  today: '2026-12-23',
  emergencyStop: { active: false, since: null },
  connections: {
    fattureInCloud: runConnection,
    mailLeads: runConnection,
    mailF24: runConnection,
    calendar: runConnection,
    mailSend: { configured: 'no', lastAction: null, failedLast7Days: 0, uncertain: 0 },
    telegram: {
      configured: 'no',
      linkConfigured: null,
      activeSince: null,
      reconfigureRequired: false,
      reconfigureCode: null,
      lastSentAt: null,
      lastMessage: null,
      failedLast7Days: 0,
    },
    models: MODEL_ROUTE_VALUES.map((name) =>
      name === 'lmstudio' ? route(name, { status: 'failed', code, startedAt: '2026-12-18T16:59:37.884Z' }) : route(name),
    ),
  },
  ledger: { pending: 0, executing: 0, uncertain: 0, reconciling: 0, uncertainOver24h: 0, failedLast7Days: [] },
  approvals:
    schemaVersion === 2
      ? { pending: 0, oldestPendingSince: null, queued: 0, oldestQueuedHours: null, lastQueuedExpectedDay: null, approvedUsable: 0, approvedExpiringWithin24h: 0 }
      : { pending: 0, oldestPendingSince: null, approvedUsable: 0, approvedExpiringWithin24h: 0 },
  notifications: { waiting: 0, blocked: [], uncertain: 0, failedLast7Days: 0, reconfigureRequired: false },
  modelCalls: { last7Days: [{ status: 'failed', code, count: 1 }] },
  modelOverrides: { active: 0, expired: 0 },
  deadlines: { open: 0, overdue: 0, dueToday: 0, dueNext7Days: 0 },
  runWarningsLast7Days: { fattureInCloud: [], mail: [], calendar: [] },
});

describe('codice delle chiamate interrotte nei dati del CTO', () => {
  it('`INTERRUPTED` è nell’insieme chiuso e resta tale; un codice sconosciuto resta `OTHER`', () => {
    expect(SYSTEM_REPORT_MODEL_ERROR_CODES).toContain(MODEL_CALL_INTERRUPTED_ERROR_CODE);
    expect(SYSTEM_REPORT_CODES).toContain('INTERRUPTED');
    expect(systemReportCode('INTERRUPTED')).toBe('INTERRUPTED');
    expect(systemReportErrorCode('INTERRUPTED')).toBe('INTERRUPTED');
    expect(systemReportCode('INTERROTTA')).toBe('OTHER');
    expect(systemReportCode('interrupted')).toBe('OTHER');
    expect(systemReportCode(null)).toBeNull();
    expect(systemReportErrorCode(null)).toBe('UNSPECIFIED');
  });

  it('l’insieme chiuso resta senza doppioni e in ordine', () => {
    expect(new Set(SYSTEM_REPORT_CODES).size).toBe(SYSTEM_REPORT_CODES.length);
    expect([...SYSTEM_REPORT_CODES]).toEqual([...SYSTEM_REPORT_CODES].sort());
  });

  it('i dati nuovi con `INTERRUPTED` passano la forma chiusa, alla stessa versione di prima', () => {
    expect(systemReportFactsSchema.safeParse(facts('INTERRUPTED')).success).toBe(true);
    expect(systemReportStoredFactsSchema.parse(facts('INTERRUPTED'))).toEqual(facts('INTERRUPTED'));
    // la forma resta chiusa: un codice fuori elenco non entra
    expect(systemReportFactsSchema.safeParse(facts('INTERROTTA')).success).toBe(false);
  });

  it('i rapporti salvati prima (con `OTHER`, versione 1 e 2) si rileggono identici', () => {
    expect(systemReportStoredFactsSchema.parse(facts('OTHER'))).toEqual(facts('OTHER'));
    expect(systemReportFactsV1Schema.safeParse(facts('OTHER', 1)).success).toBe(true);
    expect(systemReportStoredFactsSchema.parse(facts('OTHER', 1))).toEqual(facts('OTHER', 1));
  });
});
