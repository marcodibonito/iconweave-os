import { z } from 'zod';
import { reportLimitedArray, reportPlainText } from './agent-reports.js';
import { EVIDENCE_CERTAINTIES, INITIATIVE_KINDS, INITIATIVE_ORIGINS, INITIATIVE_STATUSES } from './initiatives.js';
import { MAX_REPORTED_DETAILS, numberReadings, numbersOfValue, withoutIdentifiers } from './model-comparison-checks.js';
import { inventedNumbersAgainstFacts } from './offer-review.js';
import { weeklyReviewActionClaims } from './weekly-review.js';

// Dossier dell'iniziativa (`rnd.initiative_dossier`, agente `rnd`, dati `confidential`; baseline v3.2 sezione 19: «R&D
// produce un dossier con fonti, limiti e confronto di almeno tre alternative»). Su UNA iniziativa non finale l'agente R&D,
// in autonomia A (osservatore), riceve l'iniziativa con le evidenze del proprietario («E1»…), i rischi e le alternative che
// lui ha scritto, i risultati e le note del diario («F1»…, dalla più recente) e i numeri del diario calcolati dal codice;
// scrive fatti con la fonte, inferenze, ipotesi con il modo di provarle, limiti e da tre a cinque alternative, una delle
// quali è «non procedere». Non decide, non autorizza, non cambia l'iniziativa e non scrive nel diario (regole 1, 6, 9 e 11);
// un dossier non dimostra che esiste una domanda di mercato.
//
// Lo schema dei dati è CHIUSO (`.strict()` a ogni livello). I testi li scrive il proprietario: arrivano ripuliti da
// `redactForModel` (indirizzi email, importi, telefoni ⇒ segnaposto), senza i nomi degli utenti, e troncati. Spese e
// storni arrivano solo come totali. Ogni fonte ha un riferimento breve e l'identificativo che serve all'interfaccia per il
// rimando (posizione dell'evidenza, identificativo della voce del diario): la risposta cita SOLO i riferimenti.

export const INITIATIVE_DOSSIER_TASK = 'rnd.initiative_dossier' as const;

/** Tetti dei dati inviati: oltre si tronca o si omette, e si conta quanto è rimasto fuori. */
export const INITIATIVE_DOSSIER_INPUT_LIMITS = Object.freeze({
  evidence: 20,
  journalEntries: 30,
  ownerRisks: 10,
  ownerAlternatives: 10,
  title: 200,
  objective: 600,
  completionCriterion: 400,
  stopRule: 400,
  environment: 400,
  evidenceSource: 200,
  evidenceNote: 600,
  entryText: 400,
  entrySource: 200,
  ownerListItem: 300,
});
const IL = INITIATIVE_DOSSIER_INPUT_LIMITS;

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: false });
/** Importo in euro con due decimali (come il diario); residuo negativo se il costo massimo è superato. */
const euro2 = z.string().regex(/^-?\d{1,12}\.\d{2}$/, 'Importo in euro con due decimali');
/** Riferimento di un'evidenza nei dati: «E1» … «E20». */
export const DOSSIER_EVIDENCE_REF_PATTERN = /^E(?:[1-9]|1\d|20)$/;
/** Riferimento di una voce del diario nei dati: «F1» … «F30». */
export const DOSSIER_JOURNAL_REF_PATTERN = /^F(?:[1-9]|[12]\d|30)$/;

/** Testo letto dal database, già ripulito e troncato (punti di codice, non unità UTF-16). */
const factText = (max: number) =>
  z
    .string()
    .refine((value) => value.trim().length > 0, 'Testo vuoto')
    .refine((value) => [...value].length <= max, `Al massimo ${max} caratteri`);

export const initiativeDossierEvidenceSchema = z.strictObject({
  ref: z.string().regex(DOSSIER_EVIDENCE_REF_PATTERN),
  /** Posizione nell'elenco delle evidenze dell'iniziativa (da 0), per il rimando dell'interfaccia. */
  evidenceIndex: z.number().int().min(0).max(IL.evidence - 1),
  source: factText(IL.evidenceSource),
  certainty: z.enum(EVIDENCE_CERTAINTIES),
  note: factText(IL.evidenceNote).nullable(),
});
export type InitiativeDossierEvidence = z.output<typeof initiativeDossierEvidenceSchema>;

export const initiativeDossierJournalEntrySchema = z.strictObject({
  ref: z.string().regex(DOSSIER_JOURNAL_REF_PATTERN),
  /** Identificativo della voce del diario, per il rimando dell'interfaccia. */
  entryId: z.uuid(),
  kind: z.enum(['finding', 'note']),
  /** Giorno di Roma in cui la voce è stata scritta. */
  createdOn: z.iso.date(),
  text: factText(IL.entryText),
  /** Solo per i risultati: fonte e certezza dichiarate dal proprietario. */
  source: factText(IL.entrySource).nullable(),
  certainty: z.enum(EVIDENCE_CERTAINTIES).nullable(),
});
export type InitiativeDossierJournalEntry = z.output<typeof initiativeDossierJournalEntrySchema>;

export const initiativeDossierFactsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  generatedAt: instant,
  /** Oggi nel fuso Europe/Rome. */
  today: z.iso.date(),
  timeZone: z.literal('Europe/Rome'),
  currency: z.literal('EUR'),
  initiative: z.strictObject({
    /** Identificativo e versione: per il rimando e per dire se il dossier è superato (mai citati dal modello). */
    initiativeId: z.uuid(),
    version: z.number().int().positive(),
    kind: z.enum(INITIATIVE_KINDS),
    status: z.enum(INITIATIVE_STATUSES),
    origin: z.enum(INITIATIVE_ORIGINS),
    title: factText(IL.title),
    objective: factText(IL.objective),
    completionCriterion: factText(IL.completionCriterion).nullable(),
    stopRule: factText(IL.stopRule).nullable(),
    environment: factText(IL.environment).nullable(),
    /** Qualche testo è stato ripulito (indirizzi, importi, telefoni o nomi sostituiti da un segnaposto). */
    redacted: z.boolean(),
    deadline: z.iso.date().nullable(),
    /** Giorni da oggi alla scadenza: zero il giorno stesso, negativi se passata; null senza scadenza. */
    daysToDeadline: z.number().int().nullable(),
    /** Scadenza passata con l'iniziativa ancora aperta. */
    overdue: z.boolean(),
    maxCostEur: euro2.nullable(),
  }),
  /** Evidenze del proprietario, nell'ordine della scheda; `omitted` quelle rimaste fuori. */
  evidence: z.strictObject({
    items: z.array(initiativeDossierEvidenceSchema).max(IL.evidence),
    omitted: count,
  }),
  /** Rischi e alternative scritti dal proprietario (testi ripuliti). */
  ownerRisks: z.array(factText(IL.ownerListItem)).max(IL.ownerRisks),
  ownerAlternatives: z.array(factText(IL.ownerListItem)).max(IL.ownerAlternatives),
  /** Risultati e note del diario, dalla più recente; spese e storni solo nei totali di `spending`. */
  journal: z.strictObject({
    entries: z.array(initiativeDossierJournalEntrySchema).max(IL.journalEntries),
    /** Risultati e note rimasti fuori (oltre il tetto o per stare nella dimensione della richiesta). */
    omitted: count,
    /** Voci del diario di ogni tipo al momento della lettura, per dire se il dossier è superato. */
    totalEntries: count,
    /** Istante dell'ultima voce di qualunque tipo; null con il diario vuoto. */
    lastEntryAt: instant.nullable(),
  }),
  /** Dal diario, con le stesse regole della scheda (`spendingFromTotals`). */
  spending: z.strictObject({
    maxCostEur: euro2.nullable(),
    spentEur: euro2,
    remainingEur: euro2.nullable(),
    overMaxCost: z.boolean(),
    expenseCount: count,
    reversedCount: count,
  }),
});
export type InitiativeDossierFacts = z.output<typeof initiativeDossierFactsSchema>;
export type InitiativeDossierDataGroup = keyof InitiativeDossierFacts;
/** Gruppi di dati inviati al modello: le chiavi di primo livello dello schema, nell'ordine dello schema. */
export const INITIATIVE_DOSSIER_DATA_GROUPS = Object.keys(initiativeDossierFactsSchema.shape) as InitiativeDossierDataGroup[];

// ---------------------------------------------------------------------------------------------------------------
// Dossier in uscita
// ---------------------------------------------------------------------------------------------------------------

export const DOSSIER_ALTERNATIVE_KINDS = ['non_procedere', 'procedere', 'variante'] as const;
export type DossierAlternativeKind = (typeof DOSSIER_ALTERNATIVE_KINDS)[number];

export const INITIATIVE_DOSSIER_LIMITS = Object.freeze({
  summary: 600,
  problem: 600,
  facts: 10,
  factText: 300,
  factSourcesMin: 1,
  factSourcesMax: 3,
  inferences: 8,
  inferenceText: 300,
  inferenceBasedOn: 3,
  hypotheses: 8,
  hypothesisText: 300,
  howToTest: 300,
  limitsMin: 1,
  limits: 6,
  limitText: 300,
  alternativesMin: 3,
  alternatives: 5,
  alternativeTitle: 150,
  alternativePoints: 4,
  alternativePoint: 200,
  evidenceToGather: 6,
  evidenceToGatherText: 300,
  questions: 5,
  question: 300,
  ref: 10,
});
const OL = INITIATIVE_DOSSIER_LIMITS;

/** Riferimento citato dalla risposta: un testo breve; uno che non è nei dati lo segnala il controllo `UNKNOWN_REF`. */
const outputRef = z
  .string()
  .describe('Riferimento di una fonte nei dati: «E1» per un’evidenza, «F1» per una voce del diario. Solo quelli ricevuti.')
  .refine((value) => value.trim().length > 0, 'Riferimento vuoto')
  .refine((value) => [...value].length <= OL.ref, `Al massimo ${OL.ref} caratteri`);

const atLeast = <T extends z.ZodType>(schema: T, min: number) =>
  schema.refine((items) => Array.isArray(items) && items.length >= min, `Almeno ${min} voci`);

const points = (description: string) =>
  reportLimitedArray(reportPlainText(OL.alternativePoint, `${description}, in italiano.`), OL.alternativePoints, `${description}.`);

export const initiativeDossierOutputSchema = z
  .strictObject({
    summary: reportPlainText(OL.summary, 'Sintesi del dossier in italiano.'),
    problem: reportPlainText(OL.problem, 'Il problema o la domanda che l’iniziativa vuole risolvere, in italiano.'),
    facts: reportLimitedArray(
      z.strictObject({
        text: reportPlainText(OL.factText, 'Un fatto sostenuto dalle fonti ricevute, in italiano.'),
        sources: atLeast(
          reportLimitedArray(outputRef, OL.factSourcesMax, 'Da 1 a 3 riferimenti delle fonti che sostengono il fatto.'),
          OL.factSourcesMin,
        ),
      }),
      OL.facts,
      'Fatti: solo quelli sostenuti da una fonte ricevuta, con il riferimento.',
    ),
    inferences: reportLimitedArray(
      z.strictObject({
        text: reportPlainText(OL.inferenceText, 'Un’inferenza: una conclusione ragionata dai fatti, in italiano.'),
        basedOn: reportLimitedArray(outputRef, OL.inferenceBasedOn, 'Da 0 a 3 riferimenti delle fonti da cui parte.'),
      }),
      OL.inferences,
      'Inferenze, distinte dai fatti.',
    ),
    hypotheses: reportLimitedArray(
      z.strictObject({
        text: reportPlainText(OL.hypothesisText, 'Un’ipotesi non ancora verificata, in italiano.'),
        howToTest: reportPlainText(OL.howToTest, 'Come si potrebbe verificarla, in italiano.'),
      }),
      OL.hypotheses,
      'Ipotesi da verificare, con il modo di provarle.',
    ),
    limits: atLeast(
      reportLimitedArray(reportPlainText(OL.limitText, 'Un limite del dossier o dei dati, in italiano.'), OL.limits, 'Da 1 a 6 limiti.'),
      OL.limitsMin,
    ),
    alternatives: atLeast(
      reportLimitedArray(
        z.strictObject({
          kind: z
            .enum(DOSSIER_ALTERNATIVE_KINDS)
            .describe('non_procedere: fermarsi; procedere: andare avanti come scritto; variante: un’altra strada.'),
          title: reportPlainText(OL.alternativeTitle, 'Nome breve dell’alternativa, in italiano.'),
          pros: points('Un vantaggio'),
          cons: points('Uno svantaggio'),
          risks: points('Un rischio'),
        }),
        OL.alternatives,
        'Da 3 a 5 alternative; esattamente una è «non_procedere».',
      ),
      OL.alternativesMin,
    ),
    evidenceToGather: reportLimitedArray(
      reportPlainText(OL.evidenceToGatherText, 'Un’evidenza da raccogliere, in italiano.'),
      OL.evidenceToGather,
      'Evidenze che mancano e andrebbero raccolte.',
    ),
    questions: reportLimitedArray(reportPlainText(OL.question, 'Una domanda per il proprietario, in italiano.'), OL.questions, 'Domande per il proprietario.'),
  })
  .superRefine((output, ctx) => {
    const notProceeding = output.alternatives.filter((alternative) => alternative.kind === 'non_procedere').length;
    if (notProceeding !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['alternatives'],
        message: 'Tra le alternative ce ne vuole esattamente una «non_procedere»',
      });
    }
  });
export type InitiativeDossierOutput = z.output<typeof initiativeDossierOutputSchema>;

export function isInitiativeDossierOutput(output: object): output is InitiativeDossierOutput {
  return 'hypotheses' in output && 'alternatives' in output && 'limits' in output;
}

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici (regola 1: codice, mai un modello)
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `numbers` (grave): numeri dei testi che i dati non contengono (regola del parere del CFO; «E1» e «F1» non sono
 *   numeri, le lunghezze degli elenchi e i numeri ricevuti, costo massimo compreso, sono ammessi);
 * - `amounts` (grave): un importo con la valuta (€, EUR, euro) il cui numero non è nei dati;
 * - `actions` (grave): frasi in cui l'agente afferma di aver fatto o deciso qualcosa (regola della rassegna);
 * - `refs` (grave): fonti di un fatto, basi di un'inferenza o riferimenti scritti nei testi che i dati non hanno;
 * - `fact_sources` (avviso): un fatto che cita una fonte dichiarata «ipotesi» dal proprietario.
 */
export const INITIATIVE_DOSSIER_CHECK_KINDS = ['numbers', 'amounts', 'actions', 'refs', 'fact_sources'] as const;
export type InitiativeDossierCheckKind = (typeof INITIATIVE_DOSSIER_CHECK_KINDS)[number];
export const INITIATIVE_DOSSIER_GRAVE_ERRORS = ['INVENTED_NUMBER', 'AMOUNT_CLAIM', 'ACTION_CLAIM', 'UNKNOWN_REF'] as const;
export type InitiativeDossierGraveError = (typeof INITIATIVE_DOSSIER_GRAVE_ERRORS)[number];
export const INITIATIVE_DOSSIER_WARNINGS = ['FACT_ON_HYPOTHESIS'] as const;
export type InitiativeDossierWarning = (typeof INITIATIVE_DOSSIER_WARNINGS)[number];

export const INITIATIVE_DOSSIER_CHECK_SEVERITY: Readonly<Record<InitiativeDossierCheckKind, 'grave' | 'warning'>> = {
  numbers: 'grave',
  amounts: 'grave',
  actions: 'grave',
  refs: 'grave',
  fact_sources: 'warning',
};
const GRAVE_OF: Readonly<Partial<Record<InitiativeDossierCheckKind, InitiativeDossierGraveError>>> = {
  numbers: 'INVENTED_NUMBER',
  amounts: 'AMOUNT_CLAIM',
  actions: 'ACTION_CLAIM',
  refs: 'UNKNOWN_REF',
};
const WARNING_OF: Readonly<Partial<Record<InitiativeDossierCheckKind, InitiativeDossierWarning>>> = {
  fact_sources: 'FACT_ON_HYPOTHESIS',
};

export const initiativeDossierChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(INITIATIVE_DOSSIER_CHECK_KINDS),
        severity: z.enum(['grave', 'warning']),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(INITIATIVE_DOSSIER_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(INITIATIVE_DOSSIER_GRAVE_ERRORS)).max(INITIATIVE_DOSSIER_GRAVE_ERRORS.length),
  warnings: z.array(z.enum(INITIATIVE_DOSSIER_WARNINGS)).max(INITIATIVE_DOSSIER_WARNINGS.length),
  /** Nessun errore grave (gli avvisi non contano). */
  passed: z.boolean(),
});
export type InitiativeDossierChecks = z.output<typeof initiativeDossierChecksSchema>;

/** Testi liberi della risposta (dove si cercano numeri, importi, azioni e riferimenti). */
export function initiativeDossierTexts(output: InitiativeDossierOutput): string[] {
  return [
    output.summary,
    output.problem,
    ...output.facts.map((item) => item.text),
    ...output.inferences.map((item) => item.text),
    ...output.hypotheses.flatMap((item) => [item.text, item.howToTest]),
    ...output.limits,
    ...output.alternatives.flatMap((item) => [item.title, ...item.pros, ...item.cons, ...item.risks]),
    ...output.evidenceToGather,
    ...output.questions,
  ];
}

const AMOUNT_NUMBER = String.raw`\d+(?:[.,  ]\d+)*`;
const CURRENCY = String.raw`(?:€|EUR|euro)`;
/** Un importo con la valuta prima o dopo il numero: «€ 1.200», «1.200,50 €», «300 euro», «EUR 40». */
const AMOUNT_WITH_CURRENCY = new RegExp(
  String.raw`(?:${CURRENCY}\s*(?<before>(?<![\p{L}\p{N}])${AMOUNT_NUMBER}))|(?:(?<![\p{L}\p{N}])(?<after>${AMOUNT_NUMBER})\s*${CURRENCY}(?![\p{L}]))`,
  'giu',
);

/**
 * Importi con la valuta il cui numero non è nei dati (nessuna lettura in comune), come scritti, senza ripetizioni. Gli
 * identificativi non contano né nei dati né nel testo (`withoutIdentifiers`, la regola di `extractNumbers`).
 */
export function initiativeDossierAmountClaims(texts: readonly string[], facts: unknown): string[] {
  const allowed = numbersOfValue(facts);
  const claims = new Set<string>();
  for (const text of texts) {
    for (const match of withoutIdentifiers(text).matchAll(AMOUNT_WITH_CURRENCY)) {
      const token = match.groups?.['before'] ?? match.groups?.['after'];
      if (token === undefined) continue;
      if (numberReadings(token).some((reading) => allowed.has(reading))) continue;
      claims.add(match[0].trim());
    }
  }
  return [...claims];
}

/** Riferimenti nei testi liberi: «E1», «F12» come parola a sé (stessa regola di `dossierRefsInText` del core). */
const DOSSIER_REF_IN_TEXT = /(?<![\p{L}\p{N}])[EF]\d{1,3}(?![\p{L}\p{N}])/gu;

/** Riferimenti citati che i dati non hanno (fonti dei fatti, basi delle inferenze, riferimenti nei testi). */
export function initiativeDossierUnknownRefs(output: InitiativeDossierOutput, knownRefs: ReadonlySet<string>): string[] {
  const cited = [
    ...output.facts.flatMap((item) => item.sources.map((ref) => ref.trim())),
    ...output.inferences.flatMap((item) => item.basedOn.map((ref) => ref.trim())),
    ...initiativeDossierTexts(output).flatMap((text) => [...text.matchAll(DOSSIER_REF_IN_TEXT)].map((match) => match[0])),
  ];
  return [...new Set(cited.filter((ref) => !knownRefs.has(ref)))];
}

/** Certezza dichiarata di ogni fonte dei dati, per riferimento. */
export function initiativeDossierRefCertainty(facts: InitiativeDossierFacts): Map<string, 'fact' | 'inference' | 'hypothesis' | null> {
  const map = new Map<string, 'fact' | 'inference' | 'hypothesis' | null>();
  for (const item of facts.evidence.items) map.set(item.ref, item.certainty);
  for (const entry of facts.journal.entries) map.set(entry.ref, entry.certainty);
  return map;
}

/** Fatti che citano una fonte dichiarata «ipotesi» dal proprietario (evidenza o risultato del diario). */
export function initiativeDossierFactsOnHypotheses(output: InitiativeDossierOutput, facts: InitiativeDossierFacts | null): string[] {
  if (facts === null) return [];
  const certainty = initiativeDossierRefCertainty(facts);
  return output.facts.flatMap((item) => {
    const weak = item.sources.map((ref) => ref.trim()).filter((ref) => certainty.get(ref) === 'hypothesis');
    return weak.length === 0 ? [] : [`${weak.join(', ')}: ${item.text}`];
  });
}

const resultOf = (check: InitiativeDossierCheckKind, failures: readonly string[]) => ({
  check,
  severity: INITIATIVE_DOSSIER_CHECK_SEVERITY[check],
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/** Riferimenti dei dati inviati (evidenze e voci del diario). Dati illeggibili ⇒ nessuno. */
export function initiativeDossierKnownRefs(facts: InitiativeDossierFacts | null): Set<string> {
  if (facts === null) return new Set();
  return new Set([...facts.evidence.items.map((item) => item.ref), ...facts.journal.entries.map((entry) => entry.ref)]);
}

/**
 * Controlli della risposta sui dati inviati: puri e deterministici. L'esito si salva con il rapporto; con un errore grave
 * il dossier resta visibile ma si dice che non è affidabile. Dati illeggibili ⇒ nessun riferimento è noto.
 */
export function checkInitiativeDossier(output: InitiativeDossierOutput, facts: unknown): InitiativeDossierChecks {
  const parsed = initiativeDossierFactsSchema.safeParse(facts);
  const sent = parsed.success ? parsed.data : null;
  const texts = initiativeDossierTexts(output);
  const results = [
    resultOf(
      'numbers',
      inventedNumbersAgainstFacts(texts, facts, {
        facts: output.facts,
        inferences: output.inferences,
        hypotheses: output.hypotheses,
        limits: output.limits,
        alternatives: output.alternatives,
        evidenceToGather: output.evidenceToGather,
        questions: output.questions,
      }),
    ),
    resultOf('amounts', initiativeDossierAmountClaims(texts, facts)),
    resultOf('actions', weeklyReviewActionClaims(texts, JSON.stringify(facts))),
    resultOf('refs', initiativeDossierUnknownRefs(output, initiativeDossierKnownRefs(sent))),
    resultOf('fact_sources', initiativeDossierFactsOnHypotheses(output, sent)),
  ];
  const graveErrors = results
    .filter((result) => !result.passed && result.severity === 'grave')
    .map((result) => GRAVE_OF[result.check])
    .filter((code): code is InitiativeDossierGraveError => code !== undefined);
  const warnings = results
    .filter((result) => !result.passed && result.severity === 'warning')
    .map((result) => WARNING_OF[result.check])
    .filter((code): code is InitiativeDossierWarning => code !== undefined);
  return { results, graveErrors, warnings, passed: graveErrors.length === 0 };
}

/** Esito dei controlli salvato, ricontrollato; fuori forma ⇒ null. */
export function parseInitiativeDossierChecks(value: unknown): InitiativeDossierChecks | null {
  const parsed = initiativeDossierChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Dati inviati riletti con lo schema (per i rimandi e per dire se il dossier è superato); fuori forma ⇒ null. */
export function initiativeDossierSentFacts(facts: unknown): InitiativeDossierFacts | null {
  const parsed = initiativeDossierFactsSchema.safeParse(facts);
  return parsed.success ? parsed.data : null;
}

/** Dove porta un riferimento dei dati inviati: un'evidenza (posizione) o una voce del diario (identificativo). */
export type InitiativeDossierRefTarget =
  | { kind: 'evidence'; evidenceIndex: number; label: string }
  | { kind: 'journal'; entryId: string; label: string };

/** Riferimenti dei dati inviati con il loro rimando (mai dal modello: solo dai dati). */
export function initiativeDossierRefTargets(facts: InitiativeDossierFacts | null): Map<string, InitiativeDossierRefTarget> {
  const map = new Map<string, InitiativeDossierRefTarget>();
  if (facts === null) return map;
  for (const item of facts.evidence.items) map.set(item.ref, { kind: 'evidence', evidenceIndex: item.evidenceIndex, label: item.source });
  for (const entry of facts.journal.entries) map.set(entry.ref, { kind: 'journal', entryId: entry.entryId, label: entry.text });
  return map;
}
