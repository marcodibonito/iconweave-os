import {
  CFO_COMMENTARY_BLOCKS,
  CFO_COMMENTARY_CHECK_KINDS,
  CFO_COMMENTARY_DATA_GROUPS,
  CFO_COMMENTARY_GRAVE_ERRORS,
  CFO_COMMENTARY_KEY_FIGURES,
  CFO_COMMENTARY_SEVERITIES,
  CFO_COMMENTARY_WARNINGS,
  cfoCommentaryFactsFromDashboard,
  cfoCommentaryFactsSchema,
  cfoCommentaryStaleness,
  FINANCE_BASIS_CODES,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEMO_COMMENTARY_BAD,
  DEMO_COMMENTARY_DASHBOARD,
  DEMO_COMMENTARY_DASHBOARD_LATER,
  DEMO_COMMENTARY_DONE,
  DEMO_COMMENTARY_FACTS,
  DEMO_COMMENTARY_PREFLIGHT,
} from '../app/anteprima-stile/cfo-commentary-preview-data';
import { factTree, REPORT_FILTER_ORDER, REPORT_TASK_ORDER, reportTask, requestConfirmMessage, shortOutcome } from './agent-report-labels';
import {
  BASIS_CODE_TEXT,
  BLOCK_TEXT,
  blockText,
  COMMENTARY_CHECK_TEXT,
  COMMENTARY_DATA_GROUP_TEXT,
  COMMENTARY_FACT_FIELD_TEXT,
  COMMENTARY_GRAVE_ERROR_TEXT,
  COMMENTARY_SEVERITY_TEXT,
  COMMENTARY_TASK,
  COMMENTARY_WARNING_TEXT,
  commentaryChecksSummary,
  commentaryFactsSentence,
  commentaryHref,
  commentaryStalenessText,
  commentaryValueText,
  KEY_FIGURE_TEXT,
  keyFigureValueText,
  sortCommentaryObservations,
} from './cfo-commentary-labels';
import { EVENING_TASK_NAME } from './evening-report-labels';

// Etichette del commento del CFO ai numeri del cruscotto: blocchi, gravità, controlli, gruppi e campi dei dati, valori
// in parole e l'avviso del commento superato (dai soli numeri chiave confrontati come stringhe).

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

describe('commento del CFO: etichette', () => {
  it('ogni blocco, gravità, controllo, errore grave, avviso e numero chiave ha le sue parole', () => {
    expect(Object.keys(BLOCK_TEXT).sort()).toEqual([...CFO_COMMENTARY_BLOCKS].sort());
    expect(blockText('sconosciuto')).toBe('sconosciuto');
    expect(Object.keys(COMMENTARY_SEVERITY_TEXT).sort()).toEqual([...CFO_COMMENTARY_SEVERITIES].sort());
    expect(Object.keys(COMMENTARY_CHECK_TEXT).sort()).toEqual([...CFO_COMMENTARY_CHECK_KINDS].sort());
    expect(Object.keys(COMMENTARY_GRAVE_ERROR_TEXT).sort()).toEqual([...CFO_COMMENTARY_GRAVE_ERRORS].sort());
    expect(Object.keys(COMMENTARY_WARNING_TEXT).sort()).toEqual([...CFO_COMMENTARY_WARNINGS].sort());
    expect(Object.keys(KEY_FIGURE_TEXT)).toEqual([...CFO_COMMENTARY_KEY_FIGURES]);
    expect(Object.keys(BASIS_CODE_TEXT).sort()).toEqual([...FINANCE_BASIS_CODES].sort());
  });

  it('compito: titolo, CFO, nel filtro di /rapporti ma non tra le schede pianificabili; nome nei dati della sera', () => {
    const task = reportTask(COMMENTARY_TASK);
    expect(task.title).toBe('Commento del CFO ai numeri del cruscotto');
    expect(task.agent).toEqual({ name: 'CFO', modelHref: '/impostazioni/modelli/cfo' });
    expect(REPORT_FILTER_ORDER.at(-1)).toBe(COMMENTARY_TASK);
    expect(REPORT_TASK_ORDER as readonly string[]).not.toContain(COMMENTARY_TASK);
    expect(EVENING_TASK_NAME[COMMENTARY_TASK]).toBeDefined();
    expect(commentaryHref(2026)).toBe('/amministrazione?anno=2026#commento-cfo');
    expect(shortOutcome(DEMO_COMMENTARY_DONE)).toBe('Commento da leggere');
  });

  it('ogni gruppo e ogni campo dello schema dei dati ha un’etichetta in parole; l’albero dei dati segue i gruppi', () => {
    expect(Object.keys(COMMENTARY_DATA_GROUP_TEXT).sort()).toEqual([...CFO_COMMENTARY_DATA_GROUPS].sort());
    const paths: string[] = [];
    schemaPaths(defOf(cfoCommentaryFactsSchema), '', paths);
    expect(paths.length).toBeGreaterThan(300);
    expect(paths.filter((path) => !Object.hasOwn(COMMENTARY_FACT_FIELD_TEXT, path))).toEqual([]);
    // Nessun campo resta col suo nome inglese.
    expect(paths.filter((path) => COMMENTARY_FACT_FIELD_TEXT[path] === (path.split('.').at(-1) ?? '').replace('[]', ''))).toEqual([]);
    const tree = factTree(DEMO_COMMENTARY_FACTS as unknown as Record<string, unknown>, COMMENTARY_TASK);
    expect(tree.map((node) => node.path)).toEqual([...CFO_COMMENTARY_DATA_GROUPS]);
  });

  it('valori in parole: importi in euro, percentuali, mesi, codici con le parole; il resto come arriva', () => {
    expect(commentaryValueText('receivables.open', '3000.00')).toMatch(/3\.000,00/);
    expect(commentaryValueText('receivables.overdueShare.value', '60.0')).toBe('60,0%');
    expect(commentaryValueText('trend.comparable.change.revenue.value', '20.0')).toMatch(/20,0/);
    expect(commentaryValueText('trend.current.months[].month', 3)).toBe('marzo');
    expect(commentaryValueText('vatEstimate.quarters[].quarter', 2)).toBe('2º trimestre');
    expect(commentaryValueText('concentration.clients.top[].rank', 1)).toBe('1º');
    expect(commentaryValueText('receivables.buckets[].code', 'days_1_30')).toBe('da 1 a 30 giorni (days_1_30)');
    expect(commentaryValueText('trend.basis.codes', ['EUR_ONLY'])).toBe('solo euro (EUR_ONLY)');
    expect(commentaryValueText('signals.active[].code', 'CLIENT_CONCENTRATION')).toContain('(CLIENT_CONCENTRATION)');
    expect(commentaryValueText('signals.active[].measured', { unit: 'percent', value: '75.0' })).toMatch(/75,0/);
    expect(commentaryValueText('receivables.installments', 4)).toBeNull();
    expect(commentaryValueText('today', '2026-11-21')).toBeNull();
  });

  it('frase dei dati per la conferma: anno, segnali, mai nomi', () => {
    const sentence = commentaryFactsSentence(DEMO_COMMENTARY_FACTS as unknown as Record<string, unknown>);
    expect(sentence).toContain('cruscotto 2026');
    expect(sentence).toContain('1 segnale attivo');
    expect(sentence).toContain('Mai nomi');
    expect(commentaryFactsSentence(null)).toContain('Verranno inviati');
    const confirm = requestConfirmMessage(DEMO_COMMENTARY_PREFLIGHT);
    expect(confirm).toContain('cruscotto 2026');
    expect(confirm).toContain('Costo massimo');
    expect(JSON.stringify(DEMO_COMMENTARY_PREFLIGHT.facts)).not.toContain('dimostrativo');
  });

  it('controlli in una riga: superati, oppure gli errori gravi e gli avvisi in parole', () => {
    expect(commentaryChecksSummary(DEMO_COMMENTARY_DONE.checks as never)).toEqual({ label: 'Controlli superati', tone: 'success' });
    const bad = commentaryChecksSummary(DEMO_COMMENTARY_BAD.checks as never);
    expect(bad).toEqual({ label: 'Errori gravi: numeri inventati', tone: 'danger' });
    expect(DEMO_COMMENTARY_BAD.checks).toMatchObject({ warnings: ['CASH_AS_BANK_BALANCE'] });
    expect(commentaryChecksSummary(null).tone).toBe('neutral');
    expect(commentaryChecksSummary({ passed: true, graveErrors: [], warnings: ['REVENUE_CONFUSION'] }).label).toContain('trattative chiamate ricavi');
  });

  it('osservazioni: prima le gravi, a parità nell’ordine del commento', () => {
    const sorted = sortCommentaryObservations([
      { severity: 'info' as const, n: 1 },
      { severity: 'grave' as const, n: 2 },
      { severity: 'attenzione' as const, n: 3 },
      { severity: 'grave' as const, n: 4 },
    ]);
    expect(sorted.map((item) => item.n)).toEqual([2, 4, 3, 1]);
  });
});

describe('commento del CFO: superato', () => {
  it('stessi numeri chiave ⇒ nessun avviso, anche con il giorno cambiato', () => {
    expect(commentaryStalenessText(cfoCommentaryStaleness(DEMO_COMMENTARY_DONE.input, cfoCommentaryFactsFromDashboard(DEMO_COMMENTARY_DASHBOARD)))).toBeNull();
    const later = { ...DEMO_COMMENTARY_DASHBOARD, generatedAt: '2026-11-22T09:00:00.000Z', today: '2026-11-22' };
    expect(commentaryStalenessText(cfoCommentaryStaleness(DEMO_COMMENTARY_DONE.input, cfoCommentaryFactsFromDashboard(later)))).toBeNull();
  });

  it('numeri cambiati ⇒ quali, con il valore di allora e quello di adesso come arrivano; altro anno; dati illeggibili', () => {
    const text = commentaryStalenessText(cfoCommentaryStaleness(DEMO_COMMENTARY_DONE.input, cfoCommentaryFactsFromDashboard(DEMO_COMMENTARY_DASHBOARD_LATER)));
    expect(text).toContain('crediti scaduti (allora 1.800,00');
    expect(text).toContain('ora 600,00');
    expect(text).toContain('segnali attivi (allora');
    expect(text).toContain('ora nessuno');
    expect(text).toContain('21 nov 2026');
    expect(commentaryStalenessText({ state: 'other_year', changed: [], sentToday: '2026-11-21' })).toContain('un altro anno');
    expect(commentaryStalenessText({ state: 'unknown', changed: [], sentToday: null })).toBeNull();
    expect(keyFigureValueText('activeSignals', '')).toBe('nessuno');
    expect(keyFigureValueText('revenue', '12000.00')).toMatch(/12\.000,00/);
  });
});
