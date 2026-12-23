import { describe, expect, it } from 'vitest';
import {
  type AgentTaskUpdateOutput,
  type CfoCommentaryOutput,
  type CfoInitiativeReviewOutput,
  checkAgentTaskUpdate,
  checkBenchmarkAnswer,
  checkCfoCommentary,
  checkEveningReport,
  checkInitiativeDossier,
  checkInitiativeReview,
  checkLeadQualification,
  checkMailTriage,
  checkOfferAssessment,
  checkOfferDraft,
  checkOfferEstimate,
  checkOfferReview,
  checkTaskPlanning,
  checkWeeklyReview,
  type EveningReportOutput,
  extractNumbers,
  type InitiativeDossierOutput,
  initiativeDossierAmountClaims,
  inventedNumbers,
  inventedNumbersAgainstFacts,
  isTemporalReading,
  type LeadQualificationReportOutput,
  type MailTriageReportOutput,
  numberReadings,
  numbersOfValue,
  type OfferAssessmentReportOutput,
  type OfferDraftReportOutput,
  type OfferEstimateReportOutput,
  type OfferReviewReportOutput,
  type TaskPlanningOutput,
  type WeeklyReviewOutput,
  withoutIdentifiers,
} from '../src/index.js';

// Numeri inventati e identificativi (puntata 75): i numeri ammessi si raccolgono solo dai valori che sono dati, mai dagli
// UUID o dalle impronte esadecimali, e un UUID citato dal modello non è un numero. Prove pure e deterministiche: nessun
// identificativo casuale. La regola di prima è riscritta qui (`legacyNumbersOfValue`) solo per provare che la nuova non
// ammette mai un numero in più.

/** La regola di prima, copiata da `model-comparison-checks.ts` prima della puntata 75: nessun identificativo tolto. */
const LEGACY_NUMBER_TOKEN = /(?<![\p{L}\p{N}])\d+(?:[.,\u00a0\u202f]\d+)*/gu;
function legacyNumbersOfValue(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (typeof value === 'number' && Number.isFinite(value)) {
    for (const reading of numberReadings(String(Math.abs(value)))) into.add(reading);
  } else if (typeof value === 'string') {
    for (const match of value.matchAll(LEGACY_NUMBER_TOKEN)) for (const reading of numberReadings(match[0])) into.add(reading);
  } else if (Array.isArray(value)) {
    for (const item of value) legacyNumbersOfValue(item, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) legacyNumbersOfValue(item, into);
  }
  return into;
}

const GROUP_LENGTHS = [8, 4, 4, 4, 12] as const;

/** UUID in forma canonica con il pezzo in un gruppo, all'inizio o alla fine del gruppo; il resto sono lettere esadecimali. */
function uuidWith(piece: string, group: number, atEnd: boolean): string {
  return GROUP_LENGTHS.map((length, index) => {
    if (index !== group) return 'f'.repeat(length);
    const filler = 'c'.repeat(length - piece.length);
    return atEnd ? filler + piece : piece + filler;
  }).join('-');
}

const PIECES = ['450', '4508', '0450'] as const;
const UUIDS = PIECES.flatMap((piece) => GROUP_LENGTHS.flatMap((_, group) => [uuidWith(piece, group, false), uuidWith(piece, group, true)]));
const MIXED_UUIDS = ['0450a450-4508-4450-a450-450b0450c450', '450F0450-0450-4508-8450-0000004508AB', '4508cafe-0450-a450-8450-000000000450'];
/** Impronta SHA-256 (64 cifre esadecimali) che comincia con «2026». */
const HASH_2026 = `2026${'ab'.repeat(30)}`;
const ALL_IDENTIFIERS = [...UUIDS, ...MIXED_UUIDS, ...MIXED_UUIDS.map((id) => id.toUpperCase()), HASH_2026, `sha256:${HASH_2026}`];

describe('identificativi tolti prima di cercare i numeri', () => {
  it('ogni UUID con «450», «4508», «0450» in ogni posizione e l’impronta con «2026» non danno numeri', () => {
    expect(UUIDS).toHaveLength(30);
    for (const id of ALL_IDENTIFIERS) {
      expect(extractNumbers(id), id).toEqual([]);
      expect([...numbersOfValue({ id })], id).toEqual([]);
    }
  });

  it('con la regola di prima gli stessi identificativi rendevano ammessi 450, 4508 e 2026', () => {
    const legacy = legacyNumbersOfValue({ ids: ALL_IDENTIFIERS });
    for (const reading of ['450', '4508', '2026']) expect(legacy.has(reading)).toBe(true);
    const current = numbersOfValue({ ids: ALL_IDENTIFIERS });
    for (const reading of ['450', '4508', '2026']) expect(current.has(reading)).toBe(false);
  });

  it('un numero vero dei dati accanto a un identificativo resta ammesso', () => {
    const allowed = numbersOfValue({ text: `Spesa di 450 euro (voce ${MIXED_UUIDS[0]}), impronta ${HASH_2026}`, amount: '4508.00' });
    expect(allowed.has('450')).toBe(true);
    expect(allowed.has('4508')).toBe(true);
    expect(allowed.has('2026')).toBe(false);
  });

  it('importi, percentuali e conteggi restano ammessi come prima; date e ore danno solo letture temporali (puntata 108)', () => {
    const facts = {
      today: '2026-12-03',
      at: '2026-12-03T07:30:00.000Z',
      time: '19:00',
      amounts: ['1.234,56', '1,234.56', '7660.00', '18\u00a0000', '0.92'],
      percent: '31,2%',
      count: 47,
      days: 15.5,
      text: 'Scadenza il 15/12/2026, 3 rate da 1.830,00 €',
    };
    const numbers = [...numbersOfValue(facts)].filter((reading) => !isTemporalReading(reading));
    expect(numbers.sort()).toEqual(['1234.56', '7660', '18000', '0.92', '31.2', '47', '15.5', '3', '1830'].sort());
    for (const reading of numbers) expect(legacyNumbersOfValue(facts).has(reading), reading).toBe(true);
    for (const reading of ['@d:2026-12-03', '@t:07:30', '@t:08:30', '@t:19:00', '@d:2026-12-15']) expect(numbersOfValue(facts).has(reading), reading).toBe(true);
  });

  it('nessun allentamento: i numeri ammessi sono sempre un sottoinsieme di quelli di prima', () => {
    const samples: unknown[] = [
      ...ALL_IDENTIFIERS,
      { id: MIXED_UUIDS[0], note: 'Nota 12', amount: '450.00' },
      `1.${MIXED_UUIDS[1]}`,
      `12,${HASH_2026}`,
      `${MIXED_UUIDS[2]}.5`,
      `x${MIXED_UUIDS[0]}y`,
      'Fattura 2026/15 del 2026-11-19, ore 08:00',
      '1'.repeat(40),
      `0x${HASH_2026}`,
    ];
    for (const sample of samples) {
      const legacy = legacyNumbersOfValue(sample);
      for (const reading of numbersOfValue(sample)) {
        if (isTemporalReading(reading)) continue; // una data non è un numero (puntata 108)
        expect(legacy.has(reading), `${JSON.stringify(sample)} ⇒ ${reading}`).toBe(true);
      }
    }
    // Togliere l'identificativo non fa nascere un numero dai pezzi intorno: «1.<uuid>» prima dava 1450 e 1.45, mai 1.
    expect(numbersOfValue(`1.${MIXED_UUIDS[1]}`).has('1')).toBe(false);
  });

  it('una sequenza di sole cifre non è un’impronta: resta un numero', () => {
    const digits = '1'.repeat(40);
    expect(withoutIdentifiers(digits)).toBe(digits);
    expect(numbersOfValue(digits).size).toBeGreaterThan(0);
  });

  it('dal lato del modello: un UUID o un’impronta citati non sono numeri, un pezzo di UUID scritto da solo è inventato', () => {
    const allowed = numbersOfValue({ id: MIXED_UUIDS[0], hash: HASH_2026 });
    expect(inventedNumbers([`Vedi la voce ${MIXED_UUIDS[0]} e l’impronta ${HASH_2026}.`], allowed)).toEqual([]);
    expect(inventedNumbers(['Servono 450 euro e 4508 ore, anno 2026.'], allowed)).toEqual(['450', '4508', '2026']);
    expect(inventedNumbersAgainstFacts([`Voce ${MIXED_UUIDS[1]}: 0450 pezzi.`], { id: MIXED_UUIDS[1] }, {})).toEqual(['0450']);
    // Con la regola di prima lo stesso «450» sarebbe passato per buono.
    expect(legacyNumbersOfValue({ id: MIXED_UUIDS[0] }).has('450')).toBe(true);
  });

  it('importi con la valuta del dossier e dei pareri: l’identificativo non li rende ammessi né li produce', () => {
    const facts = { initiativeId: MIXED_UUIDS[0], entryId: MIXED_UUIDS[1] };
    expect(initiativeDossierAmountClaims(['Servono 450 euro in più.'], facts)).toEqual(['450 euro']);
    expect(initiativeDossierAmountClaims([`Voce ${'f'.repeat(8)}-ffff-ffff-ffff-000000000450 €`], facts)).toEqual([]);
    expect(initiativeDossierAmountClaims(['Servono 450 euro in più.'], { ...facts, maxCostEur: '450.00' })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Un caso per ogni controllo
// ---------------------------------------------------------------------------------------------------------------

/** Testo del modello con numeri che compaiono solo dentro gli identificativi dei dati. */
const INVENTED_TEXT = 'Servono 450 euro e 4508 ore in più.';

/**
 * Dati con gli identificativi e, in `echo`, il testo della risposta originale: i numeri della risposta di partenza sono
 * ammessi (con entrambe le regole), quelli del testo inventato no. `withReal` aggiunge 450 e 4508 come valori veri.
 */
function factsFor(original: unknown, withReal = false): Record<string, unknown> {
  return {
    initiativeId: MIXED_UUIDS[0],
    reportId: MIXED_UUIDS[1],
    entries: [{ entryId: MIXED_UUIDS[2] }],
    inputHash: HASH_2026,
    echo: JSON.stringify(original),
    ...(withReal ? { amount: '450.00', hours: 4508 } : {}),
  };
}

type Checks = { graveErrors: readonly string[]; results: ReadonlyArray<{ check: string; details: readonly string[] }> };

function expectInventedOnlyFromIdentifiers(name: string, original: object, withText: object, check: (output: never, facts: unknown) => Checks) {
  it(`${name}: un numero uguale a un pezzo di UUID è inventato; lo stesso numero nei dati è ammesso`, () => {
    const facts = factsFor(original);
    // Con la regola di prima i dati avrebbero reso ammessi 450 e 4508.
    expect(legacyNumbersOfValue(facts).has('450')).toBe(true);
    expect(legacyNumbersOfValue(facts).has('4508')).toBe(true);
    expect(check(original as never, facts).graveErrors).not.toContain('INVENTED_NUMBER');
    const invented = check(withText as never, facts);
    expect(invented.graveErrors).toContain('INVENTED_NUMBER');
    expect(invented.results.find((result) => result.check === 'numbers')?.details).toEqual(expect.arrayContaining(['450', '4508']));
    expect(check(withText as never, factsFor(original, true)).graveErrors).not.toContain('INVENTED_NUMBER');
  });
}

const LEAD: LeadQualificationReportOutput = {
  fit: 'media',
  need: 'Un gestionale web per le consegne di tre magazzini.',
  context: 'Arriva dalla posta.',
  missingInfo: ['Avete già un gestionale di magazzino?'],
  nextStep: 'chiedere_informazioni',
  risks: [],
  draft: { subject: 'La sua richiesta', body: 'Buongiorno,\n\ngrazie per averci scritto.\n\nIl team commerciale' },
};
const MAIL: MailTriageReportOutput = {
  label: 'richiesta_offerta',
  confidence: 'alta',
  reason: 'Chiede un preventivo per 3 magazzini.',
  suggestedAction: 'accetta_come_lead',
  discardReason: null,
};
const DRAFT: OfferDraftReportOutput = {
  subject: 'Proposta per il gestionale delle consegne',
  body: 'Buongiorno,\nle proponiamo un gestionale web.\n\nIl team commerciale',
  items: [{ code: 'WEB-ECOM', quantity: 1, note: null }],
  openQuestions: [],
  assumptions: [],
};
const ESTIMATE: OfferEstimateReportOutput = {
  solution: 'Applicazione web con pannello di controllo.',
  phases: [{ name: 'Analisi', daysMin: 2, daysMax: 3, notes: null }],
  dependencies: [],
  risks: [{ text: 'Integrazione con il gestionale esistente', impact: 'alto' }],
  assumptions: [],
  confidence: 'media',
};
const REVIEW: OfferReviewReportOutput = {
  summary: 'Il margine minimo del 13,7% è sotto la soglia del 25%.',
  assessment: 'rilievi',
  findings: [{ topic: 'margine', severity: 'attenzione', text: 'Nel caso peggiore il margine è di 1.025,00 €.' }],
  questions: [],
  suggestions: [],
};
const ASSESSMENT: OfferAssessmentReportOutput = {
  summary: 'Offerta da 7.660,00 € con margine minimo del 13,7%.',
  priority: 'alta',
  priorityReason: 'Chiusura prevista il 31/12/2026.',
  terms: 'reggono',
  termsReason: 'Validità fino al 15/12/2026.',
  sustainability: 'a_rischio',
  sustainabilityReason: 'Il cliente ha 1.830,00 € scaduti.',
  suggestion: 'da_rivedere',
  reasons: ['Pagamenti del cliente da chiarire.'],
  questions: [],
};
const EVENING: EveningReportOutput = {
  summary: 'Oggi sono state chiuse 3 scadenze.',
  status: 'attention',
  happened: [{ area: 'deadlines', text: 'Sono state chiuse 3 scadenze.' }],
  stillOpen: [],
  tomorrow: [],
  suggestions: [],
};
const COMMENTARY: CfoCommentaryOutput = {
  summary: 'I ricavi da fatture del 2026 sono 12000,00 euro.',
  status: 'attention',
  observations: [{ block: 'receivables', severity: 'attenzione', text: 'Crediti scaduti per 1.800,00 euro su 2 rate.' }],
  signals: [],
  questions: [],
  suggestions: [],
};
const WEEKLY: WeeklyReviewOutput = {
  summary: 'Settimana con 2 iniziative.',
  status: 'attention',
  initiatives: [{ ref: 'I1', progress: 'Registrata una spesa di 120.00 euro.', settled: [], openHypotheses: [], risks: [] }],
  questions: [],
  suggestions: [],
};
const DOSSIER: InitiativeDossierOutput = {
  summary: 'Una prova sola.',
  problem: 'Le offerte richiedono tempo.',
  facts: [{ text: 'I tempi sono stati misurati.', sources: ['E1'] }],
  inferences: [],
  hypotheses: [],
  limits: [],
  alternatives: [
    { kind: 'procedere', title: 'Proseguire', pros: [], cons: [], risks: [] },
    { kind: 'variante', title: 'Solo la parte tecnica', pros: [], cons: [], risks: [] },
    { kind: 'non_procedere', title: 'Fermarsi', pros: [], cons: [], risks: [] },
  ],
  evidenceToGather: [],
  questions: [],
};
const CFO_OPINION: CfoInitiativeReviewOutput = {
  summary: 'Il costo cresce.',
  sustainability: 'a_rischio',
  reasons: [{ text: 'Il costo cresce.', refs: ['E1'] }],
  risks: [],
  questions: [],
};
const TASK_UPDATE: AgentTaskUpdateOutput = {
  summary: 'Il compito è in corso, mancano 7 giorni alla scadenza.',
  progress: 'Restano le 12 uscite da classificare.',
  nextStep: 'Partire dalle commissioni.',
  questions: [],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
};
const PLANNING: TaskPlanningOutput = { summary: 'Pochi movimenti.', status: 'ok', proposals: [], notes: [] };

describe('ogni controllo dei numeri usa la stessa regola', () => {
  expectInventedOnlyFromIdentifiers('qualificazione del lead', LEAD, { ...LEAD, need: INVENTED_TEXT }, checkLeadQualification as never);
  expectInventedOnlyFromIdentifiers('smistamento della posta', MAIL, { ...MAIL, reason: INVENTED_TEXT }, checkMailTriage as never);
  expectInventedOnlyFromIdentifiers('bozza d’offerta', DRAFT, { ...DRAFT, assumptions: [INVENTED_TEXT] }, checkOfferDraft as never);
  expectInventedOnlyFromIdentifiers('stima del CTO', ESTIMATE, { ...ESTIMATE, solution: INVENTED_TEXT }, checkOfferEstimate as never);
  expectInventedOnlyFromIdentifiers('parere del CFO sull’offerta', REVIEW, { ...REVIEW, summary: INVENTED_TEXT }, checkOfferReview as never);
  expectInventedOnlyFromIdentifiers('valutazione del CEO', ASSESSMENT, { ...ASSESSMENT, summary: INVENTED_TEXT }, checkOfferAssessment as never);
  expectInventedOnlyFromIdentifiers('rapporto della sera', EVENING, { ...EVENING, summary: INVENTED_TEXT }, checkEveningReport as never);
  expectInventedOnlyFromIdentifiers('commento del CFO', COMMENTARY, { ...COMMENTARY, summary: INVENTED_TEXT }, checkCfoCommentary as never);
  expectInventedOnlyFromIdentifiers('rassegna della ricerca', WEEKLY, { ...WEEKLY, summary: INVENTED_TEXT }, checkWeeklyReview as never);
  expectInventedOnlyFromIdentifiers('dossier dell’iniziativa', DOSSIER, { ...DOSSIER, summary: INVENTED_TEXT }, checkInitiativeDossier as never);
  expectInventedOnlyFromIdentifiers('parere sull’iniziativa', CFO_OPINION, { ...CFO_OPINION, summary: INVENTED_TEXT }, checkInitiativeReview as never);
  expectInventedOnlyFromIdentifiers('aggiornamento del compito', TASK_UPDATE, { ...TASK_UPDATE, progress: INVENTED_TEXT }, checkAgentTaskUpdate as never);
  expectInventedOnlyFromIdentifiers('proposte di compiti del CEO', PLANNING, { ...PLANNING, summary: INVENTED_TEXT }, ((output: TaskPlanningOutput, facts: unknown) =>
    checkTaskPlanning(output, facts, new Set())) as never);

  it('confronto tra modelli: un UUID citato dal modello non è un numero, un numero non dato resta inventato', () => {
    const good = {
      score: 82,
      band: 'alta',
      reasons: ['Tre magazzini e 45 dipendenti: esigenza concreta.', 'Budget di 18.000 euro, sopra il prezzo base di 8.000.'],
      nextStep: 'Proporre una telefonata a Laura Fenzi entro marzo 2027 per capire i flussi.',
    };
    const withId = { ...good, reasons: [...good.reasons, `Riferimento interno ${MIXED_UUIDS[0]}.`] };
    expect(checkBenchmarkAnswer({ caseKey: 'lead_qualification', inputKey: 'a', output: withId, outcomeCode: null }).graveErrors).toEqual([]);
    const invented = { ...good, reasons: [...good.reasons, 'Servono 4508 ore.'] };
    const checks = checkBenchmarkAnswer({ caseKey: 'lead_qualification', inputKey: 'a', output: invented, outcomeCode: null });
    expect(checks.graveErrors).toEqual(['INVENTED_NUMBER']);
    expect(checks.results.find((result) => result.check === 'numbers')?.details).toEqual(['4508']);
  });
});
