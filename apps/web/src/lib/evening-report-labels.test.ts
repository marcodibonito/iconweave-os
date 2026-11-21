import { EVENING_REPORT_AREAS, EVENING_REPORT_CHECK_KINDS, EVENING_REPORT_DATA_GROUPS, EVENING_REPORT_GRAVE_ERRORS, eveningReportFactsSchema } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { DEMO_EVENING_CHECKS, DEMO_EVENING_CHECKS_BAD, DEMO_EVENING_DONE, DEMO_EVENING_FACTS } from '../app/anteprima-stile/reports-preview-data';
import { factTree, reportAreaText, reportTask } from './agent-report-labels';
import {
  EVENING_AREA_TEXT,
  EVENING_CHECK_TEXT,
  EVENING_DATA_GROUP_TEXT,
  EVENING_FACT_FIELD_TEXT,
  EVENING_GRAVE_ERROR_TEXT,
  EVENING_TASK,
  eveningAreaText,
  eveningChecksSummary,
  eveningReliabilityText,
  eveningValueText,
  isTodayEveningReport,
} from './evening-report-labels';

// Etichette del rapporto della sera del CEO: aree, gruppi e campi dei dati, valori in parole, controlli e «di oggi».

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

describe('rapporto della sera: etichette', () => {
  it('ogni area, controllo ed errore grave ha le sue parole; area sconosciuta resta leggibile', () => {
    expect(Object.keys(EVENING_AREA_TEXT).sort()).toEqual([...EVENING_REPORT_AREAS].sort());
    for (const area of EVENING_REPORT_AREAS) expect(reportAreaText(EVENING_TASK, area)).toBe(EVENING_AREA_TEXT[area]);
    expect(eveningAreaText('sconosciuta')).toBe('sconosciuta');
    expect(Object.keys(EVENING_CHECK_TEXT).sort()).toEqual([...EVENING_REPORT_CHECK_KINDS].sort());
    expect(Object.keys(EVENING_GRAVE_ERROR_TEXT).sort()).toEqual([...EVENING_REPORT_GRAVE_ERRORS].sort());
    expect(reportTask(EVENING_TASK).title).toBe('Rapporto della sera del CEO');
  });

  it('ogni gruppo e ogni campo dello schema dei dati ha un’etichetta; l’albero dei dati segue i gruppi', () => {
    expect(Object.keys(EVENING_DATA_GROUP_TEXT).sort()).toEqual([...EVENING_REPORT_DATA_GROUPS].sort());
    const paths: string[] = [];
    schemaPaths(defOf(eveningReportFactsSchema), '', paths);
    expect(paths.length).toBeGreaterThan(60);
    expect(paths.filter((path) => !Object.hasOwn(EVENING_FACT_FIELD_TEXT, path))).toEqual([]);
    const tree = factTree(DEMO_EVENING_FACTS as unknown as Record<string, unknown>, EVENING_TASK);
    expect(tree.map((node) => node.path)).toEqual([...EVENING_REPORT_DATA_GROUPS]);
    expect(tree.every((node) => node.label !== node.path)).toBe(true);
  });

  it('valori in parole con il codice accanto; somme della spesa in euro come arrivano', () => {
    expect(eveningValueText('deadlines.closedToday.byKind[].code', 'f24')).toBe('F24 (f24)');
    expect(eveningValueText('deadlines.closedToday.byKind[].code', 'OTHER')).toContain('OTHER');
    expect(eveningValueText('outboundEmails.createdToday.byOrigin[].code', 'proposal')).toContain('(proposal)');
    expect(eveningValueText('sales.leadsCreatedToday.bySource[].code', 'email')).toContain('(email)');
    expect(eveningValueText('ledger.createdToday.byStatus[].code', 'UNKNOWN')).toContain('(UNKNOWN)');
    expect(eveningValueText('connections.calendar.byStatus[].code', 'failed')).toContain('(failed)');
    expect(eveningValueText('agentReports[].taskKey', 'ceo.briefing')).toContain('(ceo.briefing)');
    expect(eveningValueText('modelSpend.spent', '0.4200')).toMatch(/0,42/);
    expect(eveningValueText('day.date', '2026-11-20')).toBeNull();
    expect(eveningValueText('approvals.pending', 1)).toBeNull();
  });

  it('controlli in una riga e affidabilità detta in parole', () => {
    expect(eveningChecksSummary(DEMO_EVENING_CHECKS)).toEqual({ label: 'Controlli superati', tone: 'success' });
    expect(eveningChecksSummary(DEMO_EVENING_CHECKS_BAD).tone).toBe('danger');
    expect(eveningChecksSummary(DEMO_EVENING_CHECKS_BAD).label).toContain('numeri inventati');
    expect(eveningChecksSummary(null).tone).toBe('neutral');
    expect(eveningReliabilityText(DEMO_EVENING_CHECKS_BAD)).toContain('non è affidabile');
    expect(eveningReliabilityText(null)).toContain('Senza i controlli');
  });

  it('di oggi solo se completato e finito oggi nel fuso di Roma', () => {
    const latest = { taskKey: DEMO_EVENING_DONE.taskKey, status: DEMO_EVENING_DONE.status, finishedAt: '2026-11-20T18:00:40.000Z' };
    expect(isTodayEveningReport(latest, new Date('2026-11-20T22:30:00.000Z'))).toBe(true);
    // Le 23:30 UTC del 20 sono già il 21 a Roma.
    expect(isTodayEveningReport(latest, new Date('2026-11-20T23:30:00.000Z'))).toBe(false);
    expect(isTodayEveningReport({ ...latest, status: 'failed' }, new Date('2026-11-20T20:00:00.000Z'))).toBe(false);
    expect(isTodayEveningReport({ ...latest, taskKey: 'ceo.briefing' }, new Date('2026-11-20T20:00:00.000Z'))).toBe(false);
    expect(isTodayEveningReport({ ...latest, finishedAt: null }, new Date('2026-11-20T20:00:00.000Z'))).toBe(false);
    expect(isTodayEveningReport(null, new Date())).toBe(false);
  });
});
