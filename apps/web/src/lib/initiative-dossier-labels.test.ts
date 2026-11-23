import {
  AGENT_REPORT_BLOCKERS,
  DOSSIER_ALTERNATIVE_KINDS,
  INITIATIVE_DOSSIER_CHECK_KINDS,
  INITIATIVE_DOSSIER_DATA_GROUPS,
  INITIATIVE_DOSSIER_GRAVE_ERRORS,
  INITIATIVE_DOSSIER_WARNINGS,
  initiativeDossierFactsSchema,
  initiativeDossierOutputSchema,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEMO_DOSSIER_BAD,
  DEMO_DOSSIER_CHECKS,
  DEMO_DOSSIER_CHECKS_BAD,
  DEMO_DOSSIER_DONE,
  DEMO_DOSSIER_ENTRY_FINDING_ID,
  DEMO_DOSSIER_FACTS,
  DEMO_DOSSIER_INITIATIVE_ID,
  DEMO_DOSSIER_OUTPUT,
  DEMO_DOSSIER_OUTPUT_BAD,
  DEMO_DOSSIER_PREFLIGHT_CLOSED,
} from '../app/anteprima-stile/dossier-preview-data';
import { blockerFix, factTree, outcomeExplanation, REPORT_FILTER_ORDER, REPORT_TASK_ORDER, reportTask, shortOutcome } from './agent-report-labels';
import {
  DOSSIER_ALTERNATIVE_KIND,
  DOSSIER_CHECK_TEXT,
  DOSSIER_DATA_GROUP_TEXT,
  DOSSIER_FACT_FIELD_TEXT,
  DOSSIER_GRAVE_ERROR_TEXT,
  DOSSIER_WARNING_TEXT,
  dossierChecksSummary,
  dossierFactsSentence,
  dossierSource,
  dossierSourceLinks,
  dossierStaleness,
  dossierSubjectText,
  dossierValueText,
  evidenceAnchor,
  INITIATIVE_DOSSIER_TASK,
  isCompletedDossier,
  isFinalInitiativeStatus,
  journalEntryAnchor,
  sortDossierAlternatives,
} from './initiative-dossier-labels';

// Etichette del dossier dell'iniziativa: gruppi e campi dei dati, valori in parole, alternative, fonti, dossier superato,
// controlli e registrazione del compito.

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

describe('dossier dell’iniziativa: dati dimostrativi', () => {
  it('dati e risposte passano gli schemi; controlli superati per il buono, errori gravi e avviso per il cattivo', () => {
    expect(initiativeDossierFactsSchema.safeParse(DEMO_DOSSIER_FACTS).success).toBe(true);
    expect(initiativeDossierOutputSchema.safeParse(DEMO_DOSSIER_OUTPUT).success).toBe(true);
    expect(initiativeDossierOutputSchema.safeParse(DEMO_DOSSIER_OUTPUT_BAD).success).toBe(true);
    expect(DEMO_DOSSIER_CHECKS.passed).toBe(true);
    expect(DEMO_DOSSIER_CHECKS.warnings).toEqual([]);
    expect(DEMO_DOSSIER_CHECKS_BAD.passed).toBe(false);
    expect([...DEMO_DOSSIER_CHECKS_BAD.graveErrors].sort()).toEqual(['ACTION_CLAIM', 'AMOUNT_CLAIM', 'INVENTED_NUMBER', 'UNKNOWN_REF']);
    expect(DEMO_DOSSIER_CHECKS_BAD.warnings).toEqual(['FACT_ON_HYPOTHESIS']);
  });
});

describe('dossier dell’iniziativa: etichette', () => {
  it('ogni alternativa, controllo, errore grave e avviso ha le sue parole', () => {
    expect(Object.keys(DOSSIER_ALTERNATIVE_KIND).sort()).toEqual([...DOSSIER_ALTERNATIVE_KINDS].sort());
    expect(Object.keys(DOSSIER_CHECK_TEXT).sort()).toEqual([...INITIATIVE_DOSSIER_CHECK_KINDS].sort());
    expect(Object.keys(DOSSIER_GRAVE_ERROR_TEXT).sort()).toEqual([...INITIATIVE_DOSSIER_GRAVE_ERRORS].sort());
    expect(Object.keys(DOSSIER_WARNING_TEXT).sort()).toEqual([...INITIATIVE_DOSSIER_WARNINGS].sort());
  });

  it('ogni gruppo e ogni campo dello schema dei dati ha un’etichetta; l’albero dei dati segue i gruppi', () => {
    expect(Object.keys(DOSSIER_DATA_GROUP_TEXT).sort()).toEqual([...INITIATIVE_DOSSIER_DATA_GROUPS].sort());
    const paths: string[] = [];
    schemaPaths(defOf(initiativeDossierFactsSchema), '', paths);
    expect(paths.length).toBeGreaterThan(40);
    expect(paths.filter((path) => !Object.hasOwn(DOSSIER_FACT_FIELD_TEXT, path))).toEqual([]);
    const tree = factTree(DEMO_DOSSIER_FACTS as unknown as Record<string, unknown>, INITIATIVE_DOSSIER_TASK);
    expect(tree.map((node) => node.path)).toEqual([...INITIATIVE_DOSSIER_DATA_GROUPS]);
    expect(tree.every((node) => node.label !== node.path)).toBe(true);
  });

  it('valori in parole con il codice accanto; somme in euro come arrivano', () => {
    expect(dossierValueText('initiative.status', 'IN_PROGRESS')).toBe('In corso (IN_PROGRESS)');
    expect(dossierValueText('initiative.kind', 'research')).toBe('Ricerca (research)');
    expect(dossierValueText('journal.entries[].kind', 'finding')).toBe('Risultato (finding)');
    expect(dossierValueText('evidence.items[].certainty', 'hypothesis')).toBe('Ipotesi (hypothesis)');
    expect(dossierValueText('spending.spentEur', '60.00')).toMatch(/60,00/);
    expect(dossierValueText('initiative.title', '60.00')).toBeNull();
    expect(dossierValueText('initiative.status', 'SCONOSCIUTO')).toBe('SCONOSCIUTO');
  });

  it('«non procedere» per primo, le altre nell’ordine della risposta', () => {
    const sorted = sortDossierAlternatives([
      { kind: 'procedere' as const, n: 1 },
      { kind: 'variante' as const, n: 2 },
      { kind: 'non_procedere' as const, n: 3 },
    ]);
    expect(sorted.map((alternative) => alternative.n)).toEqual([3, 1, 2]);
  });

  it('fonti: evidenze e voci del diario dai dati inviati; un riferimento sconosciuto resta testo', () => {
    expect(evidenceAnchor(0)).toBe('evidenza-1');
    expect(journalEntryAnchor('x')).toBe('voce-x');
    const here = dossierSourceLinks(DEMO_DOSSIER_FACTS, true);
    expect(here.get('E1')?.href).toBe('#evidenza-1');
    expect(here.get('F1')?.href).toBe(`#voce-${DEMO_DOSSIER_ENTRY_FINDING_ID}`);
    expect(dossierSourceLinks(DEMO_DOSSIER_FACTS, false).get('E2')?.href).toBe(`/iniziative/${DEMO_DOSSIER_INITIATIVE_ID}#evidenza-2`);
    expect(dossierSource('F9', here)).toMatchObject({ kind: 'unknown', href: null });
    expect(dossierSourceLinks({ fuori: 'forma' }, true).size).toBe(0);
  });

  it('dossier superato: versione diversa o voci nuove nel diario; attuale ⇒ nessun avviso', () => {
    const same = { version: 3, journalTotal: 3, lastEntryAt: '2026-11-20T15:00:00.000Z' };
    expect(dossierStaleness(DEMO_DOSSIER_FACTS, same)).toEqual([]);
    expect(dossierStaleness(DEMO_DOSSIER_FACTS, { ...same, version: 4 })[0]).toMatch(/versione 3 allora, 4 adesso/);
    expect(dossierStaleness(DEMO_DOSSIER_FACTS, { ...same, journalTotal: 5, lastEntryAt: '2026-11-21T10:00:00.000Z' })[0]).toMatch(/2 voci nuove/);
    expect(dossierStaleness(DEMO_DOSSIER_FACTS, { ...same, journalTotal: null, lastEntryAt: '2026-11-21T10:00:00.000Z' })).toHaveLength(1);
    expect(dossierStaleness(null, same)).toEqual([]);
  });

  it('controlli in una riga; soggetto e stato finale', () => {
    expect(dossierChecksSummary(DEMO_DOSSIER_CHECKS)).toEqual({ label: 'Controlli superati', tone: 'success' });
    expect(dossierChecksSummary(DEMO_DOSSIER_CHECKS_BAD).tone).toBe('danger');
    expect(dossierChecksSummary(null).tone).toBe('neutral');
    expect(dossierSubjectText(DEMO_DOSSIER_FACTS)).toMatchObject({ initiativeId: DEMO_DOSSIER_INITIATIVE_ID, title: 'Assistente per le offerte (demo)' });
    expect(isFinalInitiativeStatus('COMPLETED')).toBe(true);
    expect(isFinalInitiativeStatus('BLOCKED')).toBe(false);
    expect(isCompletedDossier(DEMO_DOSSIER_DONE)).toBe(true);
    expect(isCompletedDossier({ ...DEMO_DOSSIER_BAD, status: 'running' })).toBe(false);
  });

  it('conferma: che cosa parte, in parole, senza i testi interi', () => {
    const sentence = dossierFactsSentence(DEMO_DOSSIER_FACTS as unknown as Record<string, unknown>);
    expect(sentence).toContain('«Assistente per le offerte (demo)»');
    expect(sentence).toContain('2 evidenze');
    expect(sentence).toContain('delle spese solo i totali');
    expect(sentence).not.toContain(DEMO_DOSSIER_FACTS.initiative.objective);
    expect(dossierFactsSentence(null)).toMatch(/^Verranno inviati l’iniziativa/);
  });
});

describe('dossier dell’iniziativa: compito registrato', () => {
  it('nel filtro di /rapporti, mai tra le schede (ha un soggetto); esito breve, esiti e ostacoli in parole', () => {
    expect(REPORT_FILTER_ORDER.at(-5)).toBe(INITIATIVE_DOSSIER_TASK);
    expect(REPORT_TASK_ORDER as readonly string[]).not.toContain(INITIATIVE_DOSSIER_TASK);
    expect(reportTask(INITIATIVE_DOSSIER_TASK)).toMatchObject({ agent: { name: 'R&D' } });
    expect(shortOutcome({ taskKey: INITIATIVE_DOSSIER_TASK, status: 'completed', outcomeCode: null, reportStatus: null, findings: null, model: null })).toBe(
      'Dossier da leggere',
    );
    const closed = outcomeExplanation('SUBJECT_CLOSED', null, INITIATIVE_DOSSIER_TASK);
    expect(`${closed?.title} ${closed?.text}`).toMatch(/conclusa|respinta|annullata/);
    const missing = outcomeExplanation('SUBJECT_MISSING', null, INITIATIVE_DOSSIER_TASK);
    expect(`${missing?.title} ${missing?.text}`).toMatch(/iniziativa/);
    expect(AGENT_REPORT_BLOCKERS).toContain('SUBJECT_CLOSED');
    expect(blockerFix('SUBJECT_CLOSED', DEMO_DOSSIER_PREFLIGHT_CLOSED).text).toMatch(/iniziativa/);
  });
});
