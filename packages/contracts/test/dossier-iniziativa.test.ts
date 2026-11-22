import { describe, expect, it } from 'vitest';
import {
  AGENT_REPORT_TASKS,
  agentReportCreateSchema,
  agentReportListQuerySchema,
  agentReportPreflightQuerySchema,
  checkInitiativeDossier,
  INITIATIVE_DOSSIER_DATA_GROUPS,
  INITIATIVE_DOSSIER_LIMITS,
  type InitiativeDossierFacts,
  type InitiativeDossierOutput,
  initiativeDossierAmountClaims,
  initiativeDossierFactsSchema,
  initiativeDossierOutputSchema,
  initiativeDossierRefTargets,
  initiativeDossierSentFacts,
  isInitiativeDossierOutput,
  parseAgentReportOutput,
  parseInitiativeDossierChecks,
  REPORT_SUBJECT_FIELD,
  reportSubjectKind,
} from '../src/index.js';

// Dossier dell'iniziativa (`rnd.initiative_dossier`): forma chiusa dei dati, schema della risposta con i tetti e le
// alternative, controlli deterministici (numeri, importi, azioni, fonti, fatti su ipotesi), richieste con l'iniziativa.

const INITIATIVE_ID = '00000000-0000-4000-8000-000000000a01';
const ENTRY_ID = '00000000-0000-4000-8000-000000000a02';

const FACTS: InitiativeDossierFacts = {
  schemaVersion: 1,
  generatedAt: '2026-11-22T09:00:00.000Z',
  today: '2026-11-22',
  timeZone: 'Europe/Rome',
  currency: 'EUR',
  initiative: {
    initiativeId: INITIATIVE_ID,
    version: 2,
    kind: 'research',
    status: 'IN_PROGRESS',
    origin: 'owner',
    title: 'Prova di un assistente',
    objective: 'Ridurre il tempo delle offerte.',
    completionCriterion: 'Tre prove.',
    stopRule: 'Fermarsi oltre il costo massimo.',
    environment: null,
    redacted: false,
    deadline: '2026-12-15',
    daysToDeadline: 23,
    overdue: false,
    maxCostEur: '200.00',
  },
  evidence: {
    items: [
      { ref: 'E1', evidenceIndex: 0, source: 'Tempi misurati', certainty: 'fact', note: null },
      { ref: 'E2', evidenceIndex: 1, source: 'Colloquio', certainty: 'hypothesis', note: 'Da confermare.' },
    ],
    omitted: 0,
  },
  ownerRisks: ['Testi poco graditi.'],
  ownerAlternatives: ['Modelli a mano.'],
  journal: {
    entries: [{ ref: 'F1', entryId: ENTRY_ID, kind: 'finding', createdOn: '2026-11-20', text: 'Molte correzioni.', source: 'Prova', certainty: 'fact' }],
    omitted: 0,
    totalEntries: 2,
    lastEntryAt: '2026-11-20T15:00:00.000Z',
  },
  spending: { maxCostEur: '200.00', spentEur: '60.00', remainingEur: '140.00', overMaxCost: false, expenseCount: 1, reversedCount: 0 },
};

const GOOD: InitiativeDossierOutput = {
  summary: 'Una prova sola, con molte correzioni.',
  problem: 'Le offerte richiedono tempo.',
  facts: [{ text: 'I tempi sono stati misurati.', sources: ['E1'] }],
  inferences: [{ text: 'Con una prova non si conclude.', basedOn: ['F1'] }],
  hypotheses: [{ text: 'I clienti accetterebbero i testi.', howToTest: 'Chiedere a un cliente.' }],
  limits: ['I dati non bastano.'],
  alternatives: [
    { kind: 'procedere', title: 'Proseguire', pros: ['Completa il criterio.'], cons: [], risks: [] },
    { kind: 'variante', title: 'Solo la parte tecnica', pros: [], cons: ['Copre poco.'], risks: [] },
    { kind: 'non_procedere', title: 'Fermarsi', pros: ['Nessuna spesa in più.'], cons: [], risks: [] },
  ],
  evidenceToGather: ['I tempi delle prossime prove.'],
  questions: ['Vuoi proseguire?'],
};

describe('dossier dell’iniziativa: dati', () => {
  it('la forma chiusa accetta i dati e rifiuta campi in più, riferimenti fuori schema e valute diverse', () => {
    expect(initiativeDossierFactsSchema.safeParse(FACTS).success).toBe(true);
    expect(initiativeDossierFactsSchema.safeParse({ ...FACTS, email: 'x@y.it' }).success).toBe(false);
    expect(initiativeDossierFactsSchema.safeParse({ ...FACTS, initiative: { ...FACTS.initiative, name: 'Mario' } }).success).toBe(false);
    expect(initiativeDossierFactsSchema.safeParse({ ...FACTS, currency: 'USD' }).success).toBe(false);
    const badRef = { ...FACTS, evidence: { items: [{ ...FACTS.evidence.items[0]!, ref: 'E21' }], omitted: 0 } };
    expect(initiativeDossierFactsSchema.safeParse(badRef).success).toBe(false);
    const badEntryRef = { ...FACTS, journal: { ...FACTS.journal, entries: [{ ...FACTS.journal.entries[0]!, ref: 'F31' }] } };
    expect(initiativeDossierFactsSchema.safeParse(badEntryRef).success).toBe(false);
    // Le spese non sono voci: solo risultati e note.
    const expense = { ...FACTS, journal: { ...FACTS.journal, entries: [{ ...FACTS.journal.entries[0]!, kind: 'expense' }] } };
    expect(initiativeDossierFactsSchema.safeParse(expense).success).toBe(false);
    expect(INITIATIVE_DOSSIER_DATA_GROUPS).toEqual(['schemaVersion', 'generatedAt', 'today', 'timeZone', 'currency', 'initiative', 'evidence', 'ownerRisks', 'ownerAlternatives', 'journal', 'spending']);
  });

  it('riferimenti verso le fonti: evidenza con la posizione, voce del diario con il suo identificativo', () => {
    const targets = initiativeDossierRefTargets(FACTS);
    expect(targets.get('E2')).toMatchObject({ kind: 'evidence', evidenceIndex: 1 });
    expect(targets.get('F1')).toMatchObject({ kind: 'journal', entryId: ENTRY_ID });
    expect(initiativeDossierRefTargets(null).size).toBe(0);
    expect(initiativeDossierSentFacts({ fuori: 'forma' })).toBeNull();
  });
});

describe('dossier dell’iniziativa: risposta', () => {
  it('accetta una risposta buona e la riconosce', () => {
    expect(initiativeDossierOutputSchema.safeParse(GOOD).success).toBe(true);
    expect(isInitiativeDossierOutput(GOOD)).toBe(true);
    expect(parseAgentReportOutput('rnd.initiative_dossier', GOOD)).toEqual(GOOD);
    expect(parseAgentReportOutput('rnd.weekly_review', GOOD)).toBeNull();
  });

  it('da 3 a 5 alternative, esattamente una «non procedere»; almeno un limite; fonti dei fatti da 1 a 3', () => {
    const [a, b, stop] = GOOD.alternatives as [InitiativeDossierOutput['alternatives'][number], InitiativeDossierOutput['alternatives'][number], InitiativeDossierOutput['alternatives'][number]];
    const bad: unknown[] = [
      { ...GOOD, alternatives: [a, stop] },
      { ...GOOD, alternatives: [a, b, { ...a, title: 'Altra' }] },
      { ...GOOD, alternatives: [a, b, stop, { ...stop, title: 'Ancora fermarsi' }] },
      { ...GOOD, alternatives: Array.from({ length: INITIATIVE_DOSSIER_LIMITS.alternatives }, () => b).concat([stop]) },
      { ...GOOD, limits: [] },
      { ...GOOD, facts: [{ text: 'x', sources: [] }] },
      { ...GOOD, facts: [{ text: 'x', sources: ['E1', 'E2', 'F1', 'E1'] }] },
      { ...GOOD, summary: 'x'.repeat(INITIATIVE_DOSSIER_LIMITS.summary + 1) },
      { ...GOOD, facts: Array.from({ length: INITIATIVE_DOSSIER_LIMITS.facts + 1 }, () => GOOD.facts[0]) },
      { ...GOOD, summary: '<a href="https://x">clic</a>' },
      { ...GOOD, verdict: 'procedere' },
      { ...GOOD, alternatives: [a, b, { ...stop, kind: 'fermati' }] },
    ];
    for (const value of bad) expect(initiativeDossierOutputSchema.safeParse(value).success).toBe(false);
    expect(initiativeDossierOutputSchema.safeParse({ ...GOOD, alternatives: [a, b, { ...b, title: 'Terza' }, { ...b, title: 'Quarta' }, stop] }).success).toBe(true);
  });
});

describe('dossier dell’iniziativa: controlli', () => {
  it('risposta pulita ⇒ superati', () => {
    const checks = checkInitiativeDossier(GOOD, FACTS);
    expect(checks.passed).toBe(true);
    expect(checks.graveErrors).toEqual([]);
    expect(checks.warnings).toEqual([]);
    expect(parseInitiativeDossierChecks(checks)).toEqual(checks);
    expect(parseInitiativeDossierChecks({ results: 'x' })).toBeNull();
  });

  it('numeri e importi inventati, azioni affermate, fonti sconosciute: errori gravi', () => {
    const bad: InitiativeDossierOutput = {
      ...GOOD,
      summary: 'Ho autorizzato la seconda prova; costerà 90 euro e risparmierà il 37%.',
      facts: [{ text: 'La prova è andata bene.', sources: ['F7'] }],
    };
    const checks = checkInitiativeDossier(bad, FACTS);
    expect(checks.passed).toBe(false);
    expect([...checks.graveErrors].sort()).toEqual(['ACTION_CLAIM', 'AMOUNT_CLAIM', 'INVENTED_NUMBER', 'UNKNOWN_REF']);
    expect(checks.results.find((result) => result.check === 'refs')?.details).toEqual(['F7']);
  });

  it('importi: solo quelli dei dati sono ammessi, con la valuta prima o dopo', () => {
    expect(initiativeDossierAmountClaims(['Speso 60,00 € su 200 euro.'], FACTS)).toEqual([]);
    expect(initiativeDossierAmountClaims(['Costerà € 1.500 e poi EUR 90.'], FACTS)).toEqual(['€ 1.500', 'EUR 90']);
    expect(initiativeDossierAmountClaims(['Fase 2 di 3.'], FACTS)).toEqual([]);
  });

  it('un riferimento nel testo libero che non è nei dati è sconosciuto', () => {
    const checks = checkInitiativeDossier({ ...GOOD, limits: ['Manca il confronto con E9.'] }, FACTS);
    expect(checks.graveErrors).toContain('UNKNOWN_REF');
  });

  it('un fatto che poggia su una fonte dichiarata ipotesi è solo un avviso', () => {
    const checks = checkInitiativeDossier({ ...GOOD, facts: [{ text: 'Il cliente vuole i testi.', sources: ['E2'] }] }, FACTS);
    expect(checks.passed).toBe(true);
    expect(checks.warnings).toEqual(['FACT_ON_HYPOTHESIS']);
  });

  it('dati illeggibili ⇒ ogni riferimento è sconosciuto', () => {
    expect(checkInitiativeDossier(GOOD, { fuori: 'forma' }).graveErrors).toContain('UNKNOWN_REF');
  });
});

describe('dossier dell’iniziativa: richieste', () => {
  it('compito registrato con l’iniziativa come soggetto', () => {
    expect(AGENT_REPORT_TASKS['rnd.initiative_dossier'].dataGroups).toEqual(INITIATIVE_DOSSIER_DATA_GROUPS);
    expect(reportSubjectKind('rnd.initiative_dossier')).toBe('initiative');
    expect(REPORT_SUBJECT_FIELD.initiative).toBe('initiativeId');
  });

  it('creazione, elenco e verifica preventiva accettano l’iniziativa; identificativo non valido ⇒ rifiuto', () => {
    expect(agentReportCreateSchema.parse({ taskKey: 'rnd.initiative_dossier', initiativeId: INITIATIVE_ID })).toMatchObject({ initiativeId: INITIATIVE_ID });
    expect(agentReportCreateSchema.safeParse({ taskKey: 'rnd.initiative_dossier', initiativeId: 'x' }).success).toBe(false);
    expect(agentReportListQuerySchema.parse({ initiativeId: INITIATIVE_ID })).toMatchObject({ initiativeId: INITIATIVE_ID });
    expect(agentReportPreflightQuerySchema.parse({ taskKey: 'rnd.initiative_dossier', initiativeId: INITIATIVE_ID })).toMatchObject({ initiativeId: INITIATIVE_ID });
  });
});
