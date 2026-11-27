import {
  AGENT_REPORT_BLOCKERS,
  AGENT_REPORT_OUTCOME_CODES,
  AGENT_REPORT_ROUTE_STATES,
  AGENT_REPORT_STATUSES,
  type AgentReportListItem,
  AGENT_REPORT_TASK_KEYS,
  BRIEFING_AREAS,
  BRIEFING_DATA_GROUPS,
  briefingFactsSchema,
  briefingReportSchema,
  SYSTEM_REPORT_AREAS,
  SYSTEM_REPORT_DATA_GROUPS,
  SYSTEM_REPORT_LEVELS,
  SYSTEM_REPORT_SEVERITIES,
  systemReportFactsSchema,
  systemReportOutputSchema,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEMO_BRIEFING_DONE,
  DEMO_BRIEFING_FACTS,
  DEMO_BRIEFING_OUTPUT,
  DEMO_BRIEFING_PREFLIGHT_DENIED,
  DEMO_REPORT_DENIED,
  DEMO_REPORT_DONE,
  DEMO_REPORT_FACTS,
  DEMO_REPORT_OUTPUT,
  DEMO_REPORT_PREFLIGHT,
  DEMO_REPORT_PREFLIGHT_PENDING,
} from '../app/anteprima-stile/reports-preview-data';
import {
  AREA_TEXT,
  areaText,
  blockerFix,
  BRIEFING_AREA_TEXT,
  BRIEFING_DATA_GROUP_TEXT,
  BRIEFING_DATA_SCOPE_NOTE,
  BRIEFING_FACT_FIELD_TEXT,
  briefingValueText,
  CEO_MODEL_HREF,
  isTodayBriefing,
  REPORT_TASK_ORDER,
  REPORT_TASKS,
  reportAreaText,
  reportTask,
  costText,
  CTO_MODEL_HREF,
  DATA_GROUP_TEXT,
  DATA_SCOPE_NOTE,
  FACT_FIELD_TEXT,
  factTree,
  factValueText,
  outcomeExplanation,
  OUTCOME_TEXT,
  REPORT_LEVEL,
  REPORT_STATUS,
  reportHref,
  reportWatch,
  requestConfirmMessage,
  ROUTE_STATE_TEXT,
  SEVERITY,
  shortOutcome,
  sortFindings,
} from './agent-report-labels';

// Cammina lo schema Zod dei dati inviati senza importare zod: `_zod.def` porta il tipo e i figli. Ogni foglia (e ogni
// oggetto o elenco) ha un percorso; gli elementi degli elenchi si scrivono con `[]`.
interface Def {
  type: string;
  shape?: Record<string, { _zod: { def: Def } }>;
  innerType?: { _zod: { def: Def } };
  element?: { _zod: { def: Def } };
}
const defOf = (schema: unknown): Def => (schema as { _zod: { def: Def } })._zod.def;

function schemaPaths(def: Def, path: string, out: string[]): void {
  if (def.type === 'nullable' || def.type === 'optional') return schemaPaths(defOf(def.innerType), path, out);
  if (path) out.push(path);
  if (def.type === 'object') {
    for (const [key, child] of Object.entries(def.shape ?? {})) schemaPaths(defOf(child), path ? `${path}.${key}` : key, out);
  } else if (def.type === 'array') {
    const element = defOf(def.element);
    const inner = element.type === 'nullable' || element.type === 'optional' ? defOf(element.innerType) : element;
    if (inner.type === 'object') for (const [key, child] of Object.entries(inner.shape ?? {})) schemaPaths(defOf(child), `${path}[].${key}`, out);
  }
}

describe('etichette dei rapporti degli agenti', () => {
  it('ogni stato, livello, gravità, area, esito, ostacolo e stato della strada ha le sue parole', () => {
    for (const status of AGENT_REPORT_STATUSES) expect(REPORT_STATUS[status].label).not.toBe('');
    for (const level of SYSTEM_REPORT_LEVELS) expect(REPORT_LEVEL[level].label).not.toBe('');
    for (const severity of SYSTEM_REPORT_SEVERITIES) expect(SEVERITY[severity].label).not.toBe('');
    for (const area of SYSTEM_REPORT_AREAS) expect(areaText(area)).toBe(AREA_TEXT[area]);
    expect(Object.keys(AREA_TEXT).sort()).toEqual([...SYSTEM_REPORT_AREAS].sort());
    expect(Object.keys(OUTCOME_TEXT).sort()).toEqual([...AGENT_REPORT_OUTCOME_CODES].sort());
    for (const code of AGENT_REPORT_OUTCOME_CODES) {
      const text = outcomeExplanation(code);
      expect(text?.title).toBeTruthy();
      expect(text?.text).toBeTruthy();
      expect(text?.fix.text).toBeTruthy();
    }
    for (const state of AGENT_REPORT_ROUTE_STATES) expect(ROUTE_STATE_TEXT[state].label).not.toBe('');
    for (const blocker of AGENT_REPORT_BLOCKERS) expect(blockerFix(blocker, DEMO_REPORT_PREFLIGHT).text).not.toBe('');
  });

  it('un codice sconosciuto si dice per quello che è; il piano ChatGPT esaurito e la riautorizzazione in parole', () => {
    expect(outcomeExplanation(null)).toBeNull();
    expect(outcomeExplanation('NUOVO_CODICE')?.title).toContain('NUOVO_CODICE');
    expect(outcomeExplanation('RATE_LIMITED', 'openai_chatgpt')?.title).toBe('Uso del piano esaurito');
    expect(outcomeExplanation('AUTH', 'openai_chatgpt')?.fix.command).toContain('--riautorizza');
    expect(areaText('altro')).toBe('altro');
  });

  it('ogni ostacolo porta al rimando che lo risolve', () => {
    expect(blockerFix('MODEL_NOT_ASSIGNED', DEMO_REPORT_PREFLIGHT).href).toBe(CTO_MODEL_HREF);
    expect(blockerFix('EMERGENCY_STOP', DEMO_REPORT_PREFLIGHT).href).toBe('/impostazioni');
    expect(blockerFix('ROUTE_REAUTHORIZATION_REQUIRED', DEMO_REPORT_PREFLIGHT).command).toBe('pnpm chatgpt:setup --riautorizza');
    expect(blockerFix('REPORT_PENDING', DEMO_REPORT_PREFLIGHT_PENDING).href).toBe(reportHref(DEMO_REPORT_PREFLIGHT_PENDING.pending?.id ?? ''));
    const missing = {
      ...DEMO_REPORT_PREFLIGHT,
      candidates: DEMO_REPORT_PREFLIGHT.candidates.map((c) => ({ ...c, status: 'denied' as const, denyCode: 'MODEL_CAPABILITY_MISSING' as const })),
    };
    expect(blockerFix('MODEL_CAPABILITY_MISSING', missing).href).toBe(`/impostazioni/modelli/catalogo/${DEMO_REPORT_PREFLIGHT.candidates[0]?.entry?.id}`);
  });

  it('la conferma dice modello, strada, regione, dati inviati e costo', () => {
    const message = requestConfirmMessage(DEMO_REPORT_PREFLIGHT);
    expect(message).toContain('Fable su Bedrock UE (demo)');
    expect(message).toContain('eu.anthropic.fable-5-2');
    expect(message).toContain(DATA_SCOPE_NOTE);
    expect(message).toContain(DATA_GROUP_TEXT.connections);
    expect(message).toContain('3,00 USD');
    const chatgpt = { route: 'openai_chatgpt', inputPricePerMTok: '0.00', outputPricePerMTok: '0.00', priceCurrency: 'USD', pricesAsOf: '2026-11-17' } as const;
    expect(costText(chatgpt)).toContain('abbonamento ChatGPT');
  });

  it('ogni gruppo e ogni campo dello schema dei dati inviati ha un\'etichetta (un campo nuovo senza etichetta fa fallire)', () => {
    expect(Object.keys(DATA_GROUP_TEXT).sort()).toEqual([...SYSTEM_REPORT_DATA_GROUPS].sort());
    const paths: string[] = [];
    schemaPaths(defOf(systemReportFactsSchema), '', paths);
    expect(paths.length).toBeGreaterThan(40);
    const missing = paths.filter((path) => !Object.hasOwn(FACT_FIELD_TEXT, path) && !Object.hasOwn(DATA_GROUP_TEXT, path));
    expect(missing).toEqual([]);
  });

  it('valori in parole: sì/no, assente, numeri, date', () => {
    expect(factValueText(true)).toBe('Sì');
    expect(factValueText(false)).toBe('No');
    expect(factValueText(null)).toBe('—');
    expect(factValueText(1234)).toBe('1.234');
    expect(factValueText('2026-11-18')).toBe('18 nov 2026');
    expect(factValueText('NOT_CONFIGURED')).toBe('NOT_CONFIGURED');
  });

  it('la vista campo per campo segue l\'ordine dei gruppi e non perde campi', () => {
    const tree = factTree(DEMO_REPORT_FACTS as unknown as Record<string, unknown>);
    expect(tree.map((node) => node.path)).toEqual([...SYSTEM_REPORT_DATA_GROUPS].filter((key) => key in DEMO_REPORT_FACTS));
    expect(tree.every((node) => node.label !== node.path)).toBe(true);
  });

  it('osservazioni dalla più grave, a parità nell\'ordine del rapporto; esito breve', () => {
    expect(sortFindings(DEMO_REPORT_OUTPUT.findings).map((f) => f.severity)).toEqual(['warning', 'warning', 'info']);
    expect(sortFindings(DEMO_REPORT_OUTPUT.findings)[0]?.area).toBe('ledger');
    expect(shortOutcome(DEMO_REPORT_DONE)).toBe('Da guardare · 3 osservazioni');
    expect(shortOutcome(DEMO_REPORT_DENIED)).toBe(OUTCOME_TEXT.EMERGENCY_STOP.title);
  });

  it('«Da guardare» in Home: solo un rapporto completato da guardare o critico di al più 7 giorni', () => {
    const now = new Date('2026-11-18T12:00:00.000Z');
    const base: Pick<AgentReportListItem, 'id' | 'status' | 'reportStatus' | 'finishedAt' | 'findings'> = DEMO_REPORT_DONE;
    expect(reportWatch(base, now)?.tone).toBe('warning');
    expect(reportWatch({ ...base, reportStatus: 'critical' }, now)?.tone).toBe('danger');
    expect(reportWatch({ ...base, reportStatus: 'ok' }, now)).toBeNull();
    expect(reportWatch({ ...base, finishedAt: '2026-11-10T12:00:00.000Z' }, now)).toBeNull();
    expect(reportWatch({ ...base, finishedAt: '2026-11-11T12:00:00.000Z' }, now)).not.toBeNull();
    expect(reportWatch(null, now)).toBeNull();
    expect(reportWatch({ ...base, status: 'failed' }, now)).toBeNull();
  });

  it('i dati dimostrativi passano gli schemi dei contratti', () => {
    expect(systemReportFactsSchema.safeParse(DEMO_REPORT_FACTS).success).toBe(true);
    expect(systemReportOutputSchema.safeParse(DEMO_REPORT_OUTPUT).success).toBe(true);
  });
});

describe('briefing del mattino del CEO', () => {
  it('ogni compito ha le sue parole; prima il briefing, poi le proposte di compito, il rapporto della sera, il rapporto tecnico e la rassegna della ricerca; un compito sconosciuto resta leggibile', () => {
    expect(Object.keys(REPORT_TASKS).sort()).toEqual([...AGENT_REPORT_TASK_KEYS].sort());
    expect(REPORT_TASK_ORDER).toEqual(['ceo.briefing', 'ceo.task_planning', 'ceo.evening_report', 'cto.system_report', 'rnd.weekly_review']);
    expect(reportTask('ceo.task_planning').title).toBe('Proposte di compito del CEO');
    expect(reportTask('ceo.evening_report').title).toBe('Rapporto della sera del CEO');
    expect(reportTask('ceo.briefing').title).toBe('Briefing del mattino del CEO');
    expect(reportTask('cto.system_report').title).toBe('Rapporto tecnico del CTO');
    expect(reportTask('cfo.altro').agent).toEqual({ name: 'CFO', modelHref: '/impostazioni/modelli/cfo' });
    for (const area of BRIEFING_AREAS) expect(reportAreaText('ceo.briefing', area)).toBe(BRIEFING_AREA_TEXT[area]);
    expect(Object.keys(BRIEFING_AREA_TEXT).sort()).toEqual([...BRIEFING_AREAS].sort());
    expect(reportAreaText('cto.system_report', 'ledger')).toBe(AREA_TEXT.ledger);
  });

  it('ogni gruppo e ogni campo dello schema dei dati del briefing ha un\'etichetta', () => {
    expect(Object.keys(BRIEFING_DATA_GROUP_TEXT).sort()).toEqual([...BRIEFING_DATA_GROUPS].sort());
    const paths: string[] = [];
    schemaPaths(defOf(briefingFactsSchema), '', paths);
    expect(paths.length).toBeGreaterThan(100);
    expect(paths.filter((path) => !Object.hasOwn(BRIEFING_FACT_FIELD_TEXT, path))).toEqual([]);
  });

  it('valori in parole: somme in euro come arrivano, misure, tipi, fasce, segnali e motivi accanto al codice', () => {
    expect(briefingValueText('receivables.open', '12400.00')).toMatch(/^12\.400,00\s€$/);
    expect(briefingValueText('cashOutlook.windows[].balance', '-250.50')).toContain('250,50');
    expect(briefingValueText('signals.active[].measured', { unit: 'percent', value: '14.8' })).toBe('14,8%');
    expect(briefingValueText('deadlines.overdue.byKind[].kind', 'f24')).toBe('F24 (f24)');
    expect(briefingValueText('deadlines.overdue.byKind[].kind', 'OTHER')).toContain('Altro');
    expect(briefingValueText('receivables.overdueBuckets[].code', 'days_over_90')).toBe('oltre 90 giorni (days_over_90)');
    expect(briefingValueText('signals.notEvaluated[].reason', 'INSUFFICIENT_DATA')).toContain('dati insufficienti');
    expect(briefingValueText('today', '2026-11-18')).toBeNull();
    expect(briefingValueText('approvals.pending', 2)).toBeNull();
    const tree = factTree(DEMO_BRIEFING_FACTS as unknown as Record<string, unknown>, 'ceo.briefing');
    expect(tree.map((node) => node.path)).toEqual([...BRIEFING_DATA_GROUPS]);
    expect(tree.every((node) => node.label !== node.path)).toBe(true);
  });

  it('prima di partire: dati riservati, solo in Europa o in locale, con la forzatura; conferma con le parole del briefing', () => {
    const fix = blockerFix('MODEL_DATA_CLASS_DENIED', DEMO_BRIEFING_PREFLIGHT_DENIED);
    expect(fix.href).toBe(CEO_MODEL_HREF);
    expect(fix.text).toContain('riservati');
    expect(fix.text).toContain("sui nostri server o nell'Unione europea");
    expect(fix.text).toContain('negli Stati Uniti');
    expect(fix.text).toContain('forza la voce');
    const none = blockerFix('MODEL_NOT_ASSIGNED', { ...DEMO_BRIEFING_PREFLIGHT_DENIED, candidates: [] });
    expect(none.text).toContain('Il CEO non ha un modello');
    expect(none.text).toContain("nell'Unione europea");
    expect(blockerFix('MODEL_NOT_ASSIGNED', DEMO_REPORT_PREFLIGHT).text).toBe('Il CTO non ha un modello.');
    const allowed = {
      ...DEMO_BRIEFING_PREFLIGHT_DENIED,
      candidates: DEMO_REPORT_PREFLIGHT.candidates,
      willUse: 'primary' as const,
    };
    const message = requestConfirmMessage(allowed);
    expect(message).toContain(BRIEFING_DATA_SCOPE_NOTE);
    expect(message).toContain(BRIEFING_DATA_GROUP_TEXT.receivables);
    expect(message).toContain('non usa il briefing');
    expect(outcomeExplanation('MODEL_NOT_ASSIGNED', null, 'ceo.briefing')?.text).toContain('Il CEO');
    expect(outcomeExplanation('MODEL_NOT_ASSIGNED')?.text).toContain('Il CTO');
  });

  it('esito breve con «punti da guardare»; la Home mostra solo un briefing completato oggi a Roma', () => {
    expect(shortOutcome(DEMO_BRIEFING_DONE)).toBe('Da guardare · 3 punti da guardare');
    const now = new Date('2026-11-18T12:00:00.000Z');
    expect(isTodayBriefing(DEMO_BRIEFING_DONE, now)).toBe(true);
    // 23:30 UTC del 17 è già il 18 a Roma; 22:59 UTC del 17 è ancora il 17.
    expect(isTodayBriefing({ ...DEMO_BRIEFING_DONE, finishedAt: '2026-11-17T23:30:00.000Z' }, now)).toBe(true);
    expect(isTodayBriefing({ ...DEMO_BRIEFING_DONE, finishedAt: '2026-11-17T22:59:00.000Z' }, now)).toBe(false);
    expect(isTodayBriefing({ ...DEMO_BRIEFING_DONE, status: 'failed' }, now)).toBe(false);
    expect(isTodayBriefing(DEMO_REPORT_DONE, now)).toBe(false);
    expect(isTodayBriefing(null, now)).toBe(false);
  });

  it('i dati dimostrativi del briefing passano gli schemi dei contratti', () => {
    expect(briefingFactsSchema.safeParse(DEMO_BRIEFING_FACTS).success).toBe(true);
    expect(briefingReportSchema.safeParse(DEMO_BRIEFING_OUTPUT).success).toBe(true);
  });
});
