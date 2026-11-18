import type { AgentReportPreflightCandidate } from '@iconweave/contracts';
import type { ModelCallDecision } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { preflightBlockers, routeStateOf, storedOutput, willUseOf } from './agent-report-view.js';

// Regole pure della verifica preventiva dei rapporti: stato della strada di una voce, ragioni per cui il rapporto non
// partirebbe (in ordine), voce che verrebbe provata per prima, rapporto salvato ricontrollato con lo schema.

type Slot = Pick<AgentReportPreflightCandidate, 'role' | 'status' | 'routeState'>;
const allowed = { allowed: true } as ModelCallDecision;
const denied = (code: string) => ({ allowed: false, code }) as ModelCallDecision;
const base = { emergencyStopActive: false, agentExists: true, probe: allowed, candidates: [] as Slot[], pending: false };

describe('stato della strada', () => {
  it('da riautorizzare prima di tutto, poi non configurata (strada o endpoint), poi non nota, altrimenti pronta', () => {
    expect(routeStateOf({ route: 'yes', endpoint: null, reauthorizationRequired: true })).toBe('reauthorize');
    expect(routeStateOf({ route: 'no', endpoint: null, reauthorizationRequired: false })).toBe('not_configured');
    expect(routeStateOf({ route: 'yes', endpoint: 'no', reauthorizationRequired: false })).toBe('not_configured');
    expect(routeStateOf({ route: 'unknown', endpoint: 'unknown', reauthorizationRequired: false })).toBe('unknown');
    expect(routeStateOf({ route: 'yes', endpoint: 'unknown', reauthorizationRequired: false })).toBe('unknown');
    expect(routeStateOf({ route: 'yes', endpoint: 'yes', reauthorizationRequired: false })).toBe('ready');
    expect(routeStateOf({ route: 'yes', endpoint: null, reauthorizationRequired: false })).toBe('ready');
  });
});

describe('ragioni per cui non partirebbe', () => {
  it('nessuna ⇒ parte', () => {
    expect(preflightBlockers({ ...base, candidates: [{ role: 'primary', status: 'allowed', routeState: 'ready' }] })).toEqual([]);
  });

  it('arresto, poi il rifiuto della decisione, poi il rapporto in corso', () => {
    expect(preflightBlockers({ ...base, emergencyStopActive: true, probe: denied('MODEL_NOT_ASSIGNED'), pending: true })).toEqual([
      'EMERGENCY_STOP',
      'MODEL_NOT_ASSIGNED',
      'REPORT_PENDING',
    ]);
    expect(preflightBlockers({ ...base, agentExists: false, probe: denied('AGENT_INACTIVE') })).toEqual(['AGENT_MISSING']);
    expect(preflightBlockers({ ...base, probe: denied('MODEL_CAPABILITY_MISSING') })).toEqual(['MODEL_CAPABILITY_MISSING']);
  });

  it('strada: blocca solo se nessuna voce ammessa è utilizzabile; la riserva pronta basta', () => {
    const reauth: Slot = { role: 'primary', status: 'allowed', routeState: 'reauthorize' };
    const missing: Slot = { role: 'fallback', status: 'forced', routeState: 'not_configured' };
    expect(preflightBlockers({ ...base, candidates: [reauth] })).toEqual(['ROUTE_REAUTHORIZATION_REQUIRED']);
    expect(preflightBlockers({ ...base, candidates: [reauth, missing] })).toEqual(['ROUTE_REAUTHORIZATION_REQUIRED', 'ROUTE_NOT_CONFIGURED']);
    expect(preflightBlockers({ ...base, candidates: [reauth, { ...missing, routeState: 'ready' }] })).toEqual([]);
    expect(preflightBlockers({ ...base, candidates: [{ ...reauth, routeState: 'unknown' }] })).toEqual([]);
    // una voce scartata non conta, nemmeno se pronta
    expect(preflightBlockers({ ...base, candidates: [{ ...missing, role: 'primary', status: 'allowed' }, { role: 'fallback', status: 'denied', routeState: 'ready' }] })).toEqual([
      'ROUTE_NOT_CONFIGURED',
    ]);
  });

  it('tetto di spesa: blocca solo se nessuna voce ammessa e utilizzabile vi entra; il codice della prima', () => {
    const over = { maxCostEur: '0.2900', allowed: false, denyCode: 'BUDGET_CALL_EXCEEDED' as const };
    const notSet = { maxCostEur: null, allowed: false, denyCode: 'BUDGET_NOT_SET' as const };
    const fits = { maxCostEur: '0.0000', allowed: true, denyCode: null };
    const primary = { role: 'primary' as const, status: 'allowed' as const, routeState: 'ready' as const };
    const fallback = { role: 'fallback' as const, status: 'allowed' as const, routeState: 'ready' as const };
    expect(preflightBlockers({ ...base, candidates: [{ ...primary, budget: notSet }] })).toEqual(['BUDGET_NOT_SET']);
    expect(preflightBlockers({ ...base, candidates: [{ ...primary, budget: over }, { ...fallback, budget: notSet }] })).toEqual(['BUDGET_CALL_EXCEEDED']);
    // la riserva a prezzo zero entra: la porta la proverebbe dopo il rifiuto della principale
    expect(preflightBlockers({ ...base, candidates: [{ ...primary, budget: over }, { ...fallback, budget: fits }] })).toEqual([]);
    // una riserva scartata o con la strada non configurata non salva la principale
    expect(
      preflightBlockers({ ...base, candidates: [{ ...primary, budget: over }, { ...fallback, routeState: 'not_configured', budget: fits }] }),
    ).toEqual(['BUDGET_CALL_EXCEEDED']);
    // dopo gli altri blocchi; con la decisione negata il tetto non si valuta
    expect(preflightBlockers({ ...base, pending: true, candidates: [{ ...primary, budget: over }] })).toEqual(['REPORT_PENDING', 'BUDGET_CALL_EXCEEDED']);
    expect(preflightBlockers({ ...base, probe: denied('MODEL_NOT_ASSIGNED'), candidates: [{ ...primary, budget: over }] })).toEqual(['MODEL_NOT_ASSIGNED']);
  });

  it('voce provata per prima: la prima ammessa con la strada utilizzabile', () => {
    expect(willUseOf([])).toBeNull();
    expect(
      willUseOf([
        { role: 'primary', status: 'allowed', routeState: 'reauthorize' },
        { role: 'fallback', status: 'allowed', routeState: 'ready' },
      ]),
    ).toBe('fallback');
    expect(willUseOf([{ role: 'primary', status: 'denied', routeState: 'ready' }])).toBeNull();
  });
});

describe('rapporto salvato', () => {
  it('ricontrollato con lo schema: fuori forma (anche con HTML) ⇒ null', () => {
    const good = { summary: 'Tutto bene.', status: 'ok', findings: [], suggestions: [] };
    expect(storedOutput('cto.system_report', good)).toEqual(good);
    expect(storedOutput('cto.system_report', { ...good, summary: '<b>Tutto</b> bene.' })).toBeNull();
    expect(storedOutput('cto.system_report', { ...good, extra: 1 })).toBeNull();
    expect(storedOutput('cto.system_report', null)).toBeNull();
  });

  it('ogni rapporto con lo schema del suo compito: un briefing non vale come rapporto tecnico e viceversa', () => {
    const technical = { summary: 'Tutto bene.', status: 'ok', findings: [], suggestions: [] };
    const briefing = {
      summary: 'Giornata tranquilla.',
      status: 'attention',
      priorities: [{ area: 'deadlines', text: 'Due scadenze oggi.' }],
      watchItems: [{ severity: 'warning', area: 'receivables', text: 'Crediti scaduti.' }],
      suggestions: [],
    };
    expect(storedOutput('ceo.briefing', briefing)).toEqual(briefing);
    expect(storedOutput('ceo.briefing', technical)).toBeNull();
    expect(storedOutput('cto.system_report', briefing)).toBeNull();
    expect(storedOutput('cto.coding', technical)).toBeNull();
  });
});
