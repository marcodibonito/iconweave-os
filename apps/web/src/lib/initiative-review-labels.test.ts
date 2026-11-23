import {
  AGENT_REPORT_BLOCKERS,
  CEO_RECOMMENDATIONS,
  ceoInitiativeRecommendationFactsSchema,
  ceoInitiativeRecommendationOutputSchema,
  CFO_INITIATIVE_SUSTAINABILITY,
  cfoInitiativeReviewFactsSchema,
  cfoInitiativeReviewOutputSchema,
  CMO_INTEREST_EVIDENCE,
  CMO_PROBLEM_RELEVANCE,
  cmoInitiativeReviewOutputSchema,
  CTO_FEASIBILITY,
  INITIATIVE_INPUT_MISSING,
  INITIATIVE_OPINION_TASK_KEYS,
  INITIATIVE_REPORT_STALE_CODES,
  INITIATIVE_REVIEW_CHECK_KINDS,
  INITIATIVE_REVIEW_GRAVE_ERRORS,
  INITIATIVE_REVIEW_WARNINGS,
  INITIATIVE_RISK_SEVERITIES,
  initiativeReviewFactsSchema,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEMO_OPINION_CEO,
  DEMO_OPINION_CEO_CHECKS,
  DEMO_OPINION_CEO_FACTS,
  DEMO_OPINION_CEO_OUTPUT,
  DEMO_OPINION_CFO_BAD,
  DEMO_OPINION_CFO_CHECKS_BAD,
  DEMO_OPINION_CFO_FACTS,
  DEMO_OPINION_CFO_OUTPUT_BAD,
  DEMO_OPINION_CMO_CHECKS,
  DEMO_OPINION_CMO_OUTPUT,
  DEMO_OPINION_CMO_STALE,
  DEMO_OPINION_DATA_GROUPS,
  DEMO_OPINION_FACTS,
  DEMO_OPINION_FACTS_OLD,
  DEMO_OPINION_INITIATIVE_ID,
  DEMO_OPINION_PREFLIGHT_DENIED,
} from '../app/anteprima-stile/initiative-review-preview-data';
import { blockerFix, factTree, outcomeExplanation, REPORT_FILTER_ORDER, REPORT_TASK_ORDER, reportTask, shortOutcome } from './agent-report-labels';
import { INITIATIVE_DOSSIER_TASK } from './initiative-dossier-labels';
import {
  CEO_RECOMMENDATION_TASK,
  CFO_REVIEW_TASK,
  CMO_REVIEW_TASK,
  CTO_REVIEW_TASK,
  FEASIBILITY,
  INPUT_MISSING_TEXT,
  INTEREST_EVIDENCE,
  OPINION_CHECK_TEXT,
  OPINION_CLOSED_TEXT,
  OPINION_DATA_GROUP_TEXT,
  OPINION_FACT_FIELD_TEXT,
  OPINION_GRAVE_ERROR_TEXT,
  OPINION_TASKS,
  OPINION_TITLE,
  OPINION_WARNING_TEXT,
  opinionAnchor,
  opinionCardOpen,
  opinionCardStatus,
  opinionChecksSummary,
  opinionFactsSentence,
  opinionJudgments,
  opinionModelHref,
  opinionSourceLinks,
  opinionStaleness,
  opinionSubjectText,
  opinionTaskOf,
  PROBLEM_RELEVANCE,
  RECOMMENDATION,
  RISK_SEVERITY,
  STALE_CODE_TEXT,
  SUSTAINABILITY,
} from './initiative-review-labels';

// Etichette dei pareri sull'iniziativa: dati dimostrativi, gruppi e campi dei dati, giudizi, controlli, parere superato,
// riga chiusa della scheda e registrazione dei quattro compiti.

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

const sameKeys = (record: object, values: readonly string[]) => expect(Object.keys(record).sort()).toEqual([...values].sort());

describe('pareri sull’iniziativa: dati dimostrativi', () => {
  it('dati e risposte passano gli schemi; i controlli danno gli esiti attesi', () => {
    expect(initiativeReviewFactsSchema.safeParse(DEMO_OPINION_FACTS).success).toBe(true);
    expect(initiativeReviewFactsSchema.safeParse(DEMO_OPINION_FACTS_OLD).success).toBe(true);
    expect(cfoInitiativeReviewFactsSchema.safeParse(DEMO_OPINION_CFO_FACTS).success).toBe(true);
    expect(ceoInitiativeRecommendationFactsSchema.safeParse(DEMO_OPINION_CEO_FACTS).success).toBe(true);
    expect(cmoInitiativeReviewOutputSchema.safeParse(DEMO_OPINION_CMO_OUTPUT).success).toBe(true);
    expect(cfoInitiativeReviewOutputSchema.safeParse(DEMO_OPINION_CFO_OUTPUT_BAD).success).toBe(true);
    expect(ceoInitiativeRecommendationOutputSchema.safeParse(DEMO_OPINION_CEO_OUTPUT).success).toBe(true);
    expect(DEMO_OPINION_CMO_CHECKS.passed).toBe(true);
    expect(DEMO_OPINION_CMO_CHECKS.warnings).toEqual([]);
    expect(DEMO_OPINION_CEO_CHECKS.passed).toBe(true);
    expect(DEMO_OPINION_CEO_CHECKS.warnings).toEqual(['RECOMMENDATION_IGNORES_NEGATIVE']);
    expect(DEMO_OPINION_CFO_CHECKS_BAD.passed).toBe(false);
    expect([...DEMO_OPINION_CFO_CHECKS_BAD.graveErrors].sort()).toEqual(['ACTION_CLAIM', 'AMOUNT_CLAIM', 'INVENTED_NUMBER', 'UNKNOWN_REF']);
  });
});

describe('pareri sull’iniziativa: etichette', () => {
  it('ogni giudizio, gravità, controllo, errore grave, avviso, mancanza e motivo di superamento ha le sue parole', () => {
    sameKeys(PROBLEM_RELEVANCE, CMO_PROBLEM_RELEVANCE);
    sameKeys(INTEREST_EVIDENCE, CMO_INTEREST_EVIDENCE);
    sameKeys(FEASIBILITY, CTO_FEASIBILITY);
    sameKeys(SUSTAINABILITY, CFO_INITIATIVE_SUSTAINABILITY);
    sameKeys(RECOMMENDATION, CEO_RECOMMENDATIONS);
    sameKeys(RISK_SEVERITY, INITIATIVE_RISK_SEVERITIES);
    sameKeys(OPINION_CHECK_TEXT, INITIATIVE_REVIEW_CHECK_KINDS);
    sameKeys(OPINION_GRAVE_ERROR_TEXT, INITIATIVE_REVIEW_GRAVE_ERRORS);
    sameKeys(OPINION_WARNING_TEXT, INITIATIVE_REVIEW_WARNINGS);
    sameKeys(INPUT_MISSING_TEXT, INITIATIVE_INPUT_MISSING);
    sameKeys(STALE_CODE_TEXT, INITIATIVE_REPORT_STALE_CODES);
    sameKeys(OPINION_TITLE, INITIATIVE_OPINION_TASK_KEYS);
  });

  it('ogni gruppo e ogni campo dei tre schemi dei dati ha un’etichetta; l’albero dei dati segue i gruppi', () => {
    const groups = new Set<string>([...DEMO_OPINION_DATA_GROUPS.review, ...DEMO_OPINION_DATA_GROUPS.cfo, ...DEMO_OPINION_DATA_GROUPS.ceo]);
    sameKeys(OPINION_DATA_GROUP_TEXT, [...groups]);
    for (const schema of [initiativeReviewFactsSchema, cfoInitiativeReviewFactsSchema, ceoInitiativeRecommendationFactsSchema]) {
      const paths: string[] = [];
      schemaPaths(defOf(schema), '', paths);
      expect(paths.length).toBeGreaterThan(40);
      expect(paths.filter((path) => !Object.hasOwn(OPINION_FACT_FIELD_TEXT, path))).toEqual([]);
    }
    const tree = factTree(DEMO_OPINION_CEO_FACTS as unknown as Record<string, unknown>, CEO_RECOMMENDATION_TASK);
    expect(tree.map((node) => node.path)).toEqual([...DEMO_OPINION_DATA_GROUPS.ceo]);
    expect(tree.every((node) => node.label !== node.path)).toBe(true);
  });

  it('giudizi in parole per ogni compito; il compito si riconosce dalla risposta', () => {
    expect(opinionTaskOf(DEMO_OPINION_CMO_OUTPUT)).toBe(CMO_REVIEW_TASK);
    expect(opinionTaskOf(DEMO_OPINION_CFO_OUTPUT_BAD)).toBe(CFO_REVIEW_TASK);
    expect(opinionTaskOf(DEMO_OPINION_CEO_OUTPUT)).toBe(CEO_RECOMMENDATION_TASK);
    expect(opinionJudgments(DEMO_OPINION_CMO_OUTPUT)).toHaveLength(2);
    expect(opinionJudgments(DEMO_OPINION_CEO_OUTPUT)[0]?.label).toBe(RECOMMENDATION.procedere.label);
    expect(opinionJudgments(DEMO_OPINION_CFO_OUTPUT_BAD)[0]?.label).toBe(SUSTAINABILITY.sostenibile.label);
  });

  it('fonti dai dati inviati: ancora nella scheda, rimando altrove; fuori forma ⇒ nessuna', () => {
    const here = opinionSourceLinks(CMO_REVIEW_TASK, DEMO_OPINION_FACTS, true);
    expect(here.get('E1')?.href).toBe('#evidenza-1');
    const elsewhere = opinionSourceLinks(CMO_REVIEW_TASK, DEMO_OPINION_FACTS, false);
    expect(elsewhere.get('E2')?.href).toBe(`/iniziative/${DEMO_OPINION_INITIATIVE_ID}#evidenza-2`);
    expect(opinionSourceLinks(CMO_REVIEW_TASK, { fuori: 'forma' }, true).size).toBe(0);
    expect(opinionSubjectText(CEO_RECOMMENDATION_TASK, DEMO_OPINION_CEO_FACTS)).toMatchObject({ initiativeId: DEMO_OPINION_INITIATIVE_ID });
    expect(opinionSubjectText(CMO_REVIEW_TASK, null)).toBeNull();
  });

  it('parere superato: versione, diario, dossier e (per il CEO) pareri diversi; attuale ⇒ nessun avviso', () => {
    const fallback = { version: 3, journalTotal: 3, lastEntryAt: '2026-11-20T15:00:00.000Z' };
    expect(opinionStaleness(CMO_REVIEW_TASK, DEMO_OPINION_FACTS, DEMO_OPINION_FACTS, fallback)).toEqual([]);
    const stale = opinionStaleness(CMO_REVIEW_TASK, DEMO_OPINION_FACTS_OLD, DEMO_OPINION_FACTS, fallback);
    expect(stale).toHaveLength(2);
    expect(stale[0]).toMatch(/versione 2 allora, 3 adesso/);
    expect(stale[1]).toMatch(/diario/);
    const otherDossier = { ...DEMO_OPINION_FACTS, dossier: null, dossierMissing: 'NONE' as const };
    expect(opinionStaleness(CMO_REVIEW_TASK, DEMO_OPINION_FACTS, otherDossier, fallback).join(' ')).toMatch(/dossier/);
    const ceoNow = {
      ...DEMO_OPINION_CEO_FACTS,
      reviews: { ...DEMO_OPINION_CEO_FACTS.reviews, cto: null },
      reviewsMissing: { ...DEMO_OPINION_CEO_FACTS.reviewsMissing, cto: 'NONE' as const },
    };
    expect(opinionStaleness(CEO_RECOMMENDATION_TASK, DEMO_OPINION_CEO_FACTS, ceoNow, fallback).join(' ')).toMatch(/parere di: CTO/);
    // Iniziativa chiusa (nessun dato della verifica): solo versione e diario della scheda.
    expect(opinionStaleness(CMO_REVIEW_TASK, DEMO_OPINION_FACTS, null, { ...fallback, version: 4 })[0]).toMatch(/4 adesso/);
    expect(opinionStaleness(CMO_REVIEW_TASK, { fuori: 'forma' }, DEMO_OPINION_FACTS, fallback)).toEqual([]);
  });

  it('riga chiusa della scheda e apertura da sola', () => {
    const ok = { kind: 'ok' as const, data: { pending: null, canStart: true } };
    expect(opinionCardOpen({ preflight: ok, latest: null })).toBe(false);
    expect(opinionCardOpen({ preflight: ok, latest: { status: 'running' } })).toBe(true);
    expect(opinionCardOpen({ preflight: { kind: 'failed' }, latest: null })).toBe(true);
    expect(opinionCardOpen({ preflight: { kind: 'ok', data: { pending: { id: 'x', status: 'queued', requestedAt: '2026-11-22T10:00:00.000Z' }, canStart: false } }, latest: null })).toBe(true);
    expect(opinionCardOpen({ preflight: null, latest: { status: 'completed' } })).toBe(false);
    expect(opinionCardStatus({ preflight: ok, latest: null, judgments: [], stale: false, checksPassed: null }).map((l) => l.label)).toEqual(['Nessun parere']);
    const done = opinionCardStatus({
      preflight: { kind: 'ok', data: { pending: null, canStart: false } },
      latest: { status: 'completed' },
      judgments: opinionJudgments(DEMO_OPINION_CFO_OUTPUT_BAD),
      stale: true,
      checksPassed: false,
    }).map((l) => l.label);
    expect(done).toEqual([SUSTAINABILITY.sostenibile.label, 'Errori gravi nei controlli', 'Superato', 'Richiesta spenta']);
    expect(opinionCardStatus({ preflight: null, latest: { status: 'failed' }, judgments: [], stale: false, checksPassed: null }).map((l) => l.label)).toEqual([
      'Ultimo non riuscito',
      'Iniziativa chiusa',
    ]);
    expect(opinionCardStatus({ preflight: { kind: 'failed' }, latest: { status: 'queued' }, judgments: [], stale: false, checksPassed: null }).map((l) => l.label)).toEqual([
      'In coda',
      'Verifica non riuscita',
    ]);
  });

  it('controlli in una riga; conferma in parole senza i testi interi; rimandi', () => {
    expect(opinionChecksSummary(DEMO_OPINION_CMO_CHECKS).tone).toBe('success');
    expect(opinionChecksSummary(DEMO_OPINION_CEO_CHECKS).tone).toBe('warning');
    expect(opinionChecksSummary(DEMO_OPINION_CFO_CHECKS_BAD).tone).toBe('danger');
    expect(opinionChecksSummary(null).tone).toBe('neutral');
    const sentence = opinionFactsSentence(CEO_RECOMMENDATION_TASK, DEMO_OPINION_CEO_FACTS as unknown as Record<string, unknown>);
    expect(sentence).toContain('Assistente per le offerte (demo)');
    expect(sentence).not.toContain(DEMO_OPINION_CEO_FACTS.initiative.objective);
    expect(opinionFactsSentence(CMO_REVIEW_TASK, null).length).toBeGreaterThan(20);
    expect(opinionAnchor(CTO_REVIEW_TASK)).toBe('parere-cto');
    expect(opinionModelHref(CEO_RECOMMENDATION_TASK)).toBe('/impostazioni/modelli/ceo');
  });
});

describe('pareri sull’iniziativa: compiti registrati', () => {
  it('nel filtro di /rapporti dopo il dossier, mai tra le schede; esiti e ostacoli in parole', () => {
    expect(OPINION_TASKS).toEqual(INITIATIVE_OPINION_TASK_KEYS);
    expect(REPORT_FILTER_ORDER.slice(-5)).toEqual([INITIATIVE_DOSSIER_TASK, ...INITIATIVE_OPINION_TASK_KEYS]);
    for (const taskKey of INITIATIVE_OPINION_TASK_KEYS) {
      expect(REPORT_TASK_ORDER as readonly string[]).not.toContain(taskKey);
      expect(reportTask(taskKey).agent.name.length).toBeGreaterThan(0);
      const closed = outcomeExplanation('SUBJECT_CLOSED', null, taskKey);
      expect(`${closed?.title} ${closed?.text}`).toMatch(/conclusa|respinta|annullata/);
      const missing = outcomeExplanation('SUBJECT_MISSING', null, taskKey);
      expect(`${missing?.title} ${missing?.text}`).toMatch(/iniziativa/);
    }
    const completed = { status: 'completed' as const, outcomeCode: null, reportStatus: null, findings: null, model: null };
    expect(shortOutcome({ ...completed, taskKey: CMO_REVIEW_TASK })).toBe('Parere da leggere');
    expect(shortOutcome({ ...completed, taskKey: CEO_RECOMMENDATION_TASK })).toBe('Raccomandazione da leggere');
    expect(AGENT_REPORT_BLOCKERS).toContain('SUBJECT_CLOSED');
    expect(blockerFix('SUBJECT_CLOSED', DEMO_OPINION_PREFLIGHT_DENIED).text).toBe(OPINION_CLOSED_TEXT);
    expect(DEMO_OPINION_CEO.taskKey).toBe(CEO_RECOMMENDATION_TASK);
    expect(DEMO_OPINION_CMO_STALE.taskKey).toBe(CMO_REVIEW_TASK);
    expect(DEMO_OPINION_CFO_BAD.taskKey).toBe(CFO_REVIEW_TASK);
  });
});
