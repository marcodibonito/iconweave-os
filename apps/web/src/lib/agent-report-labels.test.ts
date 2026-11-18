import {
  AGENT_REPORT_BLOCKERS,
  AGENT_REPORT_OUTCOME_CODES,
  AGENT_REPORT_ROUTE_STATES,
  AGENT_REPORT_STATUSES,
  type AgentReportListItem,
  SYSTEM_REPORT_AREAS,
  SYSTEM_REPORT_DATA_GROUPS,
  SYSTEM_REPORT_LEVELS,
  SYSTEM_REPORT_SEVERITIES,
  systemReportFactsSchema,
  systemReportOutputSchema,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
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
