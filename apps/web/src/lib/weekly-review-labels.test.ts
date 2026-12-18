import {
  AGENT_REPORT_BLOCKERS,
  WEEKLY_REVIEW_CHECK_KINDS,
  WEEKLY_REVIEW_DATA_GROUPS,
  WEEKLY_REVIEW_GRAVE_ERRORS,
  WEEKLY_REVIEW_RISK_KINDS,
  WEEKLY_REVIEW_SUGGESTION_KINDS,
  WEEKLY_REVIEW_WARNINGS,
  weeklyReviewFactsSchema,
  weeklyReviewOutputSchema,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEMO_WEEKLY_CHECKS,
  DEMO_WEEKLY_CHECKS_BAD,
  DEMO_WEEKLY_DONE,
  DEMO_WEEKLY_FACTS,
  DEMO_WEEKLY_INITIATIVE_DONE_ID,
  DEMO_WEEKLY_INITIATIVE_ID,
  DEMO_WEEKLY_OUTPUT,
  DEMO_WEEKLY_OUTPUT_BAD,
  DEMO_WEEKLY_PREFLIGHT_EMPTY,
} from '../app/anteprima-stile/weekly-review-preview-data';
import { blockerFix, factTree, outcomeExplanation, REPORT_FILTER_ORDER, REPORT_TASK_ORDER, shortOutcome, reportTask } from './agent-report-labels';
import { scheduleAnchor, SKIP_TEXT } from './report-schedule-labels';
import { reportTaskCardHref } from './report-task-card';
import {
  isCompletedWeeklyReview,
  sortWeeklyRisks,
  WEEKLY_CHECK_TEXT,
  WEEKLY_DATA_GROUP_TEXT,
  WEEKLY_FACT_FIELD_TEXT,
  WEEKLY_GRAVE_ERROR_TEXT,
  WEEKLY_REVIEW_REQUEST_HREF,
  WEEKLY_REVIEW_TASK,
  WEEKLY_RISK_KIND_TEXT,
  WEEKLY_SUGGESTION_KIND,
  WEEKLY_WARNING_TEXT,
  weeklyChecksSummary,
  weeklyRefText,
  weeklyReliabilityText,
  weeklyReviewAgeDays,
  weeklyReviewMention,
  weeklyReviewRefs,
  weeklyReviewStaleText,
  weeklyRiskCounts,
  weeklyRiskCountText,
  weeklyValueText,
} from './weekly-review-labels';

// Etichette della rassegna settimanale della ricerca: gruppi e campi dei dati, valori in parole, rischi, suggerimenti,
// controlli, iniziative citate, età della rassegna e registrazione del compito.

interface Def {
  type: string;
  shape?: Record<string, { _zod: { def: Def } }>;
  innerType?: { _zod: { def: Def } };
  element?: { _zod: { def: Def } };
}
const defOf = (schema: unknown): Def => (schema as { _zod: { def: Def } })._zod.def;

function schemaPaths(def: Def, path: string, out: string[]): void {
  if (def.type === 'nullable' || def.type === 'optional' || def.type === 'pipe') {
    const inner = def.innerType ?? (def as unknown as { in?: { _zod: { def: Def } } }).in;
    return schemaPaths(defOf(inner), path, out);
  }
  if (path) out.push(path);
  if (def.type === 'object') {
    for (const [key, child] of Object.entries(def.shape ?? {})) schemaPaths(defOf(child), path ? `${path}.${key}` : key, out);
  } else if (def.type === 'array') {
    const element = defOf(def.element);
    const inner = element.type === 'nullable' || element.type === 'optional' ? defOf(element.innerType) : element;
    if (inner.type === 'object') {
      for (const [key, child] of Object.entries(inner.shape ?? {})) schemaPaths(defOf(child), `${path}[].${key}`, out);
    }
  }
}

const NOW = new Date('2026-11-23T09:00:00.000Z');

describe('rassegna della ricerca: dati dimostrativi', () => {
  it('dati e risposte passano gli schemi; controlli superati per la buona, errori gravi e avviso per la cattiva', () => {
    expect(weeklyReviewFactsSchema.safeParse(DEMO_WEEKLY_FACTS).success).toBe(true);
    expect(weeklyReviewOutputSchema.safeParse(DEMO_WEEKLY_OUTPUT).success).toBe(true);
    expect(weeklyReviewOutputSchema.safeParse(DEMO_WEEKLY_OUTPUT_BAD).success).toBe(true);
    expect(DEMO_WEEKLY_CHECKS.passed).toBe(true);
    expect(DEMO_WEEKLY_CHECKS.warnings).toEqual([]);
    expect(DEMO_WEEKLY_CHECKS_BAD.passed).toBe(false);
    expect([...DEMO_WEEKLY_CHECKS_BAD.graveErrors].sort()).toEqual(['ACTION_CLAIM', 'INVENTED_NUMBER', 'UNKNOWN_REF']);
    expect(DEMO_WEEKLY_CHECKS_BAD.warnings).toContain('RISK_NOT_MENTIONED');
  });
});

describe('rassegna della ricerca: etichette', () => {
  it('ogni rischio, suggerimento, controllo, errore grave e avviso ha le sue parole', () => {
    expect(Object.keys(WEEKLY_RISK_KIND_TEXT).sort()).toEqual([...WEEKLY_REVIEW_RISK_KINDS].sort());
    expect(Object.keys(WEEKLY_SUGGESTION_KIND).sort()).toEqual([...WEEKLY_REVIEW_SUGGESTION_KINDS].sort());
    expect(Object.keys(WEEKLY_CHECK_TEXT).sort()).toEqual([...WEEKLY_REVIEW_CHECK_KINDS].sort());
    expect(Object.keys(WEEKLY_GRAVE_ERROR_TEXT).sort()).toEqual([...WEEKLY_REVIEW_GRAVE_ERRORS].sort());
    expect(Object.keys(WEEKLY_WARNING_TEXT).sort()).toEqual([...WEEKLY_REVIEW_WARNINGS].sort());
  });

  it('ogni gruppo e ogni campo dello schema dei dati ha un’etichetta; l’albero dei dati segue i gruppi', () => {
    expect(Object.keys(WEEKLY_DATA_GROUP_TEXT).sort()).toEqual([...WEEKLY_REVIEW_DATA_GROUPS].sort());
    const paths: string[] = [];
    schemaPaths(defOf(weeklyReviewFactsSchema), '', paths);
    expect(paths.length).toBeGreaterThan(40);
    expect(paths.filter((path) => !Object.hasOwn(WEEKLY_FACT_FIELD_TEXT, path))).toEqual([]);
    const tree = factTree(DEMO_WEEKLY_FACTS as unknown as Record<string, unknown>, WEEKLY_REVIEW_TASK);
    expect(tree.map((node) => node.path)).toEqual([...WEEKLY_REVIEW_DATA_GROUPS]);
    expect(tree.every((node) => node.label !== node.path)).toBe(true);
  });

  it('valori in parole con il codice accanto; somme in euro come arrivano', () => {
    expect(weeklyValueText('initiatives[].status', 'IN_PROGRESS')).toBe('In corso (IN_PROGRESS)');
    expect(weeklyValueText('otherInitiatives.byStatus[].code', 'DRAFT')).toBe('Bozza (DRAFT)');
    expect(weeklyValueText('initiatives[].kind', 'research')).toBe('Ricerca (research)');
    expect(weeklyValueText('initiatives[].origin', 'owner')).toBe('Proprietario (owner)');
    expect(weeklyValueText('initiatives[].journal.entries[].kind', 'expense')).toBe('Spesa (expense)');
    expect(weeklyValueText('initiatives[].journal.entries[].certainty', 'hypothesis')).toBe('Ipotesi (hypothesis)');
    expect(weeklyValueText('initiatives[].spending.spentEur', '240.00')).toMatch(/240,00/);
    expect(weeklyValueText('initiatives[].journal.entries[].amountEur', '240.00')).toMatch(/240,00/);
    expect(weeklyValueText('initiatives[].status', 'SCONOSCIUTO')).toBe('SCONOSCIUTO');
    expect(weeklyValueText('initiatives[].title', '240.00')).toBeNull();
    expect(weeklyValueText('initiatives[].daysToDeadline', -3)).toBeNull();
  });

  it('rischi dal più grave e contati per gravità', () => {
    const sorted = sortWeeklyRisks([
      { severity: 'info' as const, n: 1 },
      { severity: 'grave' as const, n: 2 },
      { severity: 'attenzione' as const, n: 3 },
      { severity: 'grave' as const, n: 4 },
    ]);
    expect(sorted.map((risk) => risk.n)).toEqual([2, 4, 3, 1]);
    expect(weeklyRiskCounts(DEMO_WEEKLY_OUTPUT)).toEqual({ grave: 1, attenzione: 1, info: 0 });
    expect(weeklyRiskCountText(DEMO_WEEKLY_OUTPUT)).toBe('Rischi: 1 grave, 1 da guardare');
    expect(weeklyRiskCountText(DEMO_WEEKLY_OUTPUT_BAD)).toBe('Nessun rischio segnalato');
  });

  it('controlli in una riga: errori gravi, poi avvisi, poi superati; affidabilità in parole', () => {
    expect(weeklyChecksSummary(DEMO_WEEKLY_CHECKS)).toEqual({ label: 'Controlli superati', tone: 'success' });
    const bad = weeklyChecksSummary(DEMO_WEEKLY_CHECKS_BAD);
    expect(bad.tone).toBe('danger');
    expect(bad.label).toContain('iniziative sconosciute');
    expect(weeklyChecksSummary({ passed: true, graveErrors: [], warnings: ['HYPOTHESIS_AS_FACT'] })).toEqual({
      label: 'Avvisi: ipotesi data per accertata',
      tone: 'warning',
    });
    expect(weeklyChecksSummary(null).tone).toBe('neutral');
    expect(weeklyReliabilityText(DEMO_WEEKLY_CHECKS_BAD)).toContain('non è affidabile');
    expect(weeklyReliabilityText(null)).toContain('Senza i controlli');
  });
});

describe('rassegna della ricerca: iniziative citate', () => {
  it('riferimenti verso titolo e scheda dai dati inviati; un riferimento sconosciuto si dice tale', () => {
    const refs = weeklyReviewRefs(DEMO_WEEKLY_FACTS);
    expect(refs.get('I1')).toEqual({
      ref: 'I1',
      initiativeId: DEMO_WEEKLY_INITIATIVE_ID,
      title: 'Assistente per le offerte (demo)',
      href: `/iniziative/${DEMO_WEEKLY_INITIATIVE_ID}`,
    });
    expect(weeklyRefText('I1', refs)).toBe('Assistente per le offerte (demo) (I1)');
    expect(weeklyRefText('I7', refs)).toContain('non è nei dati inviati');
    expect(weeklyRefText(null, refs)).toBe('In generale');
    expect(weeklyReviewRefs({ fuori: 'forma' }).size).toBe(0);
    expect(weeklyReviewRefs(null).size).toBe(0);
  });

  it('che cosa dice di un’iniziativa: la sua voce e i suggerimenti che la citano; null se non la cita', () => {
    const mention = weeklyReviewMention(DEMO_WEEKLY_OUTPUT, DEMO_WEEKLY_FACTS, DEMO_WEEKLY_INITIATIVE_ID);
    expect(mention?.ref).toBe('I1');
    expect(mention?.item?.risks).toHaveLength(2);
    expect(mention?.suggestions.map((suggestion) => suggestion.kind)).toEqual(['fermarsi']);
    const done = weeklyReviewMention(DEMO_WEEKLY_OUTPUT, DEMO_WEEKLY_FACTS, DEMO_WEEKLY_INITIATIVE_DONE_ID);
    expect(done?.item?.ref).toBe('I2');
    expect(done?.suggestions).toEqual([]);
    expect(weeklyReviewMention(DEMO_WEEKLY_OUTPUT, DEMO_WEEKLY_FACTS, '00000000-0000-4000-8000-0000000000ff')).toBeNull();
    // Inviata ma non citata nella risposta: nessun rimando.
    expect(weeklyReviewMention({ ...DEMO_WEEKLY_OUTPUT, initiatives: [], suggestions: [] }, DEMO_WEEKLY_FACTS, DEMO_WEEKLY_INITIATIVE_ID)).toBeNull();
    // Dati fuori forma: nessun rimando.
    expect(weeklyReviewMention(DEMO_WEEKLY_OUTPUT, { fuori: 'forma' }, DEMO_WEEKLY_INITIATIVE_ID)).toBeNull();
  });

  it('età della rassegna: oltre 7 giorni lo si dice; data illeggibile o assente ⇒ niente', () => {
    expect(weeklyReviewAgeDays('2026-11-23T08:00:50.000Z', NOW)).toBe(0);
    expect(weeklyReviewStaleText('2026-11-16T09:00:00.000Z', NOW)).toBeNull();
    expect(weeklyReviewStaleText('2026-11-15T08:00:00.000Z', NOW)).toContain('8 giorni fa');
    expect(weeklyReviewStaleText(null, NOW)).toBeNull();
    expect(weeklyReviewStaleText('non è una data', NOW)).toBeNull();
    expect(isCompletedWeeklyReview(DEMO_WEEKLY_DONE)).toBe(true);
    expect(isCompletedWeeklyReview({ taskKey: 'ceo.briefing', status: 'completed' })).toBe(false);
    expect(isCompletedWeeklyReview(null)).toBe(false);
  });
});

describe('rassegna della ricerca: compito registrato', () => {
  it('scheda in /rapporti, filtro, esito e ostacolo senza iniziative, salto del turno', () => {
    expect(reportTask(WEEKLY_REVIEW_TASK).title).toBe('Rassegna settimanale della ricerca');
    expect(reportTask(WEEKLY_REVIEW_TASK).agent.modelHref).toBe('/impostazioni/modelli/rnd');
    expect(REPORT_TASK_ORDER).toContain(WEEKLY_REVIEW_TASK);
    expect(REPORT_FILTER_ORDER).toContain(WEEKLY_REVIEW_TASK);
    expect(AGENT_REPORT_BLOCKERS).toContain('NOTHING_TO_REVIEW');
    const fix = blockerFix('NOTHING_TO_REVIEW', DEMO_WEEKLY_PREFLIGHT_EMPTY);
    expect(fix.href).toBe('/iniziative');
    expect(fix.text).toContain('Nessuna iniziativa');
    expect(outcomeExplanation('NOTHING_TO_REVIEW', null, WEEKLY_REVIEW_TASK)?.title).toBe('Nessuna iniziativa da esaminare');
    expect(SKIP_TEXT.NOTHING_TO_REVIEW.reason).toContain('nessuna iniziativa');
    expect(WEEKLY_REVIEW_REQUEST_HREF).toBe(reportTaskCardHref(WEEKLY_REVIEW_TASK));
    expect(WEEKLY_REVIEW_REQUEST_HREF).toBe(`/rapporti?scheda=rnd.weekly_review#${scheduleAnchor(WEEKLY_REVIEW_TASK)}`);
    expect(shortOutcome(DEMO_WEEKLY_DONE)).toBe('Da guardare · 2 rischi');
  });
});
