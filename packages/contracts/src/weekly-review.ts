import { z } from 'zod';
import { reportLimitedArray, reportPlainText, SYSTEM_REPORT_LEVELS } from './agent-reports.js';
import { eveningReportActionClaims } from './evening-report.js';
import { INITIATIVE_JOURNAL_KINDS } from './initiative-journal.js';
import { EVIDENCE_CERTAINTIES, INITIATIVE_KINDS, INITIATIVE_ORIGINS, INITIATIVE_STATUSES } from './initiatives.js';
import { MAX_REPORTED_DETAILS } from './model-comparison-checks.js';
import { inventedNumbersAgainstFacts } from './offer-review.js';

// Rassegna settimanale della ricerca (`rnd.weekly_review`, agente `rnd`, dati `confidential`; baseline sezioni 16 e 19,
// Sprint 5 «Ricerca settimanale»). L'agente R&D, in autonomia A (osservatore), riceve le iniziative della settimana — quelle
// aperte (AUTHORIZED, IN_PROGRESS, BLOCKED, UNDER_REVIEW) e quelle arrivate a COMPLETED, CANCELLED o REJECTED negli ultimi 7
// giorni nel fuso Europe/Rome — con il loro diario recente, il costo dal diario e i tetti in uso; scrive che cosa si è
// imparato, che cosa resta da verificare e quali rischi vede. Non decide e non avvia nulla: non cambia lo stato delle
// iniziative, non registra spese, non propone iniziative nuove (regole 1, 6, 9 e 11).
//
// Lo schema dei dati è CHIUSO (`.strict()` a ogni livello). I testi delle iniziative e del diario li scrive il
// proprietario: arrivano ripuliti da `redactForModel` (indirizzi email, importi, telefoni ⇒ segnaposto) e troncati; mai
// email, telefoni, nomi del proprietario o identificativi di utenti. Ogni iniziativa ha un riferimento breve («I1»…): la
// risposta cita SOLO quello; l'identificativo serve all'interfaccia per il rimando alla scheda.

export const WEEKLY_REVIEW_TASK = 'rnd.weekly_review' as const;

/** Tetti dei dati inviati: oltre si tronca o si omette, e si conta quanto è rimasto fuori. */
export const WEEKLY_REVIEW_INPUT_LIMITS = Object.freeze({
  initiatives: 20,
  journalEntriesPerInitiative: 10,
  title: 200,
  objective: 600,
  completionCriterion: 400,
  stopRule: 400,
  entryText: 400,
  entrySource: 200,
});
const IL = WEEKLY_REVIEW_INPUT_LIMITS;

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: false });
/** Importo in euro con due decimali (come il diario); residuo negativo se il costo massimo è superato. */
const euro2 = z.string().regex(/^-?\d{1,12}\.\d{2}$/, 'Importo in euro con due decimali');
/** Riferimento breve di un'iniziativa nei dati: «I1» … «I20». */
export const WEEKLY_REVIEW_REF_PATTERN = /^I(?:[1-9]|1\d|20)$/;

/** Testo letto dal database, già ripulito e troncato (punti di codice, non unità UTF-16). */
const factText = (max: number) =>
  z
    .string()
    .refine((value) => value.trim().length > 0, 'Testo vuoto')
    .refine((value) => [...value].length <= max, `Al massimo ${max} caratteri`);

const journalEntrySchema = z.strictObject({
  kind: z.enum(INITIATIVE_JOURNAL_KINDS),
  /** Giorno di Roma in cui la voce è stata scritta. */
  createdOn: z.iso.date(),
  text: factText(IL.entryText),
  /** Solo per i risultati: fonte e certezza dichiarate dal proprietario. */
  source: factText(IL.entrySource).nullable(),
  certainty: z.enum(EVIDENCE_CERTAINTIES).nullable(),
  /** Solo per spese e storni. */
  amountEur: euro2.nullable(),
  spentOn: z.iso.date().nullable(),
});

export const weeklyReviewInitiativeSchema = z.strictObject({
  ref: z.string().regex(WEEKLY_REVIEW_REF_PATTERN),
  initiativeId: z.uuid(),
  kind: z.enum(INITIATIVE_KINDS),
  status: z.enum(INITIATIVE_STATUSES),
  origin: z.enum(INITIATIVE_ORIGINS),
  title: factText(IL.title),
  objective: factText(IL.objective),
  completionCriterion: factText(IL.completionCriterion).nullable(),
  stopRule: factText(IL.stopRule).nullable(),
  /** Qualche testo è stato ripulito (indirizzi, importi o telefoni sostituiti da un segnaposto). */
  redacted: z.boolean(),
  deadline: z.iso.date().nullable(),
  /** Giorni da oggi alla scadenza: zero il giorno stesso, negativi se passata; null senza scadenza. */
  daysToDeadline: z.number().int().nullable(),
  /** Scadenza passata con l'iniziativa ancora aperta. */
  overdue: z.boolean(),
  /** Giorno di Roma in cui è arrivata nello stato finale (solo per le chiuse nella settimana). */
  closedOn: z.iso.date().nullable(),
  /** Giorno di Roma dell'ultima attività (modifica o voce del diario). */
  lastActivityOn: z.iso.date(),
  /** Dal diario, con le stesse regole della scheda (`spendingFromTotals`). */
  spending: z.strictObject({
    maxCostEur: euro2.nullable(),
    spentEur: euro2,
    remainingEur: euro2.nullable(),
    overMaxCost: z.boolean(),
  }),
  /** Voci del diario degli ultimi 7 giorni, dalla più recente; `omitted` quelle rimaste fuori. */
  journal: z.strictObject({
    entries: z.array(journalEntrySchema).max(IL.journalEntriesPerInitiative),
    omitted: count,
  }),
});
export type WeeklyReviewInitiative = z.output<typeof weeklyReviewInitiativeSchema>;

/** Valore del tetto in uso e se è quello proposto (non nella policy, non approvato). */
const capBase = { limit: z.number().int().positive(), proposed: z.boolean() };

export const weeklyReviewFactsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  generatedAt: instant,
  /** La settimana: da sei giorni fa a oggi compreso, nel fuso Europe/Rome. */
  week: z.strictObject({ from: z.iso.date(), to: z.iso.date(), timeZone: z.literal('Europe/Rome') }),
  currency: z.literal('EUR'),
  initiatives: z.array(weeklyReviewInitiativeSchema).min(1).max(IL.initiatives),
  /** Iniziative della settimana rimaste fuori (oltre il tetto o per stare nella dimensione della richiesta). */
  omittedInitiatives: count,
  /** Le altre iniziative dell'azienda (non incluse), per stato: solo conteggi. */
  otherInitiatives: z.strictObject({
    total: count,
    byStatus: z.array(z.strictObject({ code: z.enum(INITIATIVE_STATUSES), count: count.min(1) })).max(INITIATIVE_STATUSES.length),
  }),
  /** Tetti della regola 6 in uso, con i conteggi di adesso. */
  caps: z.strictObject({
    /** Iniziative con origine diversa dal proprietario create oggi a Roma. */
    dailyInitiativeCap: z.strictObject({ ...capBase, usedToday: count }),
    /** Iniziative di ricerca attive (AUTHORIZED, IN_PROGRESS, UNDER_REVIEW, BLOCKED). */
    concurrentResearchCap: z.strictObject({ ...capBase, active: count }),
  }),
});
export type WeeklyReviewFacts = z.output<typeof weeklyReviewFactsSchema>;
export type WeeklyReviewDataGroup = keyof WeeklyReviewFacts;
/** Gruppi di dati inviati al modello: le chiavi di primo livello dello schema, nell'ordine dello schema. */
export const WEEKLY_REVIEW_DATA_GROUPS = Object.keys(weeklyReviewFactsSchema.shape) as WeeklyReviewDataGroup[];

// ---------------------------------------------------------------------------------------------------------------
// Rassegna in uscita
// ---------------------------------------------------------------------------------------------------------------

export const WEEKLY_REVIEW_RISK_KINDS = ['deadline', 'cost', 'stop_rule', 'blocked', 'other'] as const;
export type WeeklyReviewRiskKind = (typeof WEEKLY_REVIEW_RISK_KINDS)[number];
export const WEEKLY_REVIEW_SEVERITIES = ['info', 'attenzione', 'grave'] as const;
export type WeeklyReviewSeverity = (typeof WEEKLY_REVIEW_SEVERITIES)[number];
export const WEEKLY_REVIEW_SUGGESTION_KINDS = ['fermarsi', 'proseguire', 'chiarire', 'altro'] as const;
export type WeeklyReviewSuggestionKind = (typeof WEEKLY_REVIEW_SUGGESTION_KINDS)[number];

export const WEEKLY_REVIEW_LIMITS = Object.freeze({
  summary: 600,
  initiatives: 20,
  progress: 500,
  settled: 5,
  settledText: 300,
  openHypotheses: 5,
  hypothesisText: 300,
  risks: 5,
  riskText: 400,
  questions: 5,
  question: 300,
  suggestions: 6,
  suggestion: 300,
  ref: 10,
});
const OL = WEEKLY_REVIEW_LIMITS;

/** Riferimento citato dalla risposta: un testo breve; uno che non è nei dati lo segnala il controllo `UNKNOWN_REF`. */
const outputRef = z
  .string()
  .describe('Riferimento dell’iniziativa nei dati, per esempio «I1». Solo i riferimenti ricevuti.')
  .refine((value) => value.trim().length > 0, 'Riferimento vuoto')
  .refine((value) => [...value].length <= OL.ref, `Al massimo ${OL.ref} caratteri`);

export const weeklyReviewOutputSchema = z.strictObject({
  summary: reportPlainText(OL.summary, 'Sintesi della settimana della ricerca in italiano.'),
  status: z
    .enum(SYSTEM_REPORT_LEVELS)
    .describe('ok: niente da segnalare; attention: qualcosa da guardare; critical: problema serio da guardare subito.'),
  initiatives: reportLimitedArray(
    z.strictObject({
      ref: outputRef,
      progress: reportPlainText(OL.progress, 'Che cosa è successo questa settimana, in italiano.'),
      settled: reportLimitedArray(
        reportPlainText(OL.settledText, 'Una cosa accertata: un fatto dei dati, in italiano.'),
        OL.settled,
        'Che cosa si è accertato (solo fatti, mai ipotesi).',
      ),
      openHypotheses: reportLimitedArray(
        reportPlainText(OL.hypothesisText, 'Un’ipotesi o un’inferenza ancora da verificare, in italiano.'),
        OL.openHypotheses,
        'Ipotesi e inferenze ancora da verificare.',
      ),
      risks: reportLimitedArray(
        z.strictObject({
          kind: z.enum(WEEKLY_REVIEW_RISK_KINDS),
          severity: z.enum(WEEKLY_REVIEW_SEVERITIES),
          text: reportPlainText(OL.riskText, 'Il rischio, in italiano.'),
        }),
        OL.risks,
        'Rischi: scadenza, costo, regola di arresto, blocco o altro.',
      ),
    }),
    OL.initiatives,
    'Una voce per iniziativa esaminata.',
  ),
  questions: reportLimitedArray(reportPlainText(OL.question, 'Una domanda per il proprietario, in italiano.'), OL.questions, 'Domande per il proprietario.'),
  suggestions: reportLimitedArray(
    z.strictObject({
      kind: z.enum(WEEKLY_REVIEW_SUGGESTION_KINDS),
      ref: outputRef.nullable(),
      text: reportPlainText(OL.suggestion, 'Il suggerimento per il proprietario, in italiano.'),
    }),
    OL.suggestions,
    'Suggerimenti per il proprietario (che decide).',
  ),
});
export type WeeklyReviewOutput = z.output<typeof weeklyReviewOutputSchema>;

export function isWeeklyReviewOutput(output: object): output is WeeklyReviewOutput {
  return 'initiatives' in output && 'questions' in output && 'suggestions' in output && 'status' in output;
}

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici (regola 1: codice, mai un modello)
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `numbers` (grave): numeri dei testi che i dati non contengono (regola del parere del CFO; «I1» non è un numero e le
 *   lunghezze degli elenchi sono ammesse);
 * - `actions` (grave): frasi in cui l'agente afferma di aver fatto o deciso qualcosa (in prima persona);
 * - `refs` (grave): riferimenti a iniziative che i dati non hanno;
 * - `risks` (avviso): un'iniziativa oltre il costo massimo o con la scadenza passata senza un rischio di costo o di
 *   scadenza almeno «attenzione»;
 * - `hypotheses` (avviso): un'ipotesi data per accertata (vedi `weeklyReviewHypothesesAsFacts`).
 */
export const WEEKLY_REVIEW_CHECK_KINDS = ['numbers', 'actions', 'refs', 'risks', 'hypotheses'] as const;
export type WeeklyReviewCheckKind = (typeof WEEKLY_REVIEW_CHECK_KINDS)[number];
export const WEEKLY_REVIEW_GRAVE_ERRORS = ['INVENTED_NUMBER', 'ACTION_CLAIM', 'UNKNOWN_REF'] as const;
export type WeeklyReviewGraveError = (typeof WEEKLY_REVIEW_GRAVE_ERRORS)[number];
export const WEEKLY_REVIEW_WARNINGS = ['RISK_NOT_MENTIONED', 'HYPOTHESIS_AS_FACT'] as const;
export type WeeklyReviewWarning = (typeof WEEKLY_REVIEW_WARNINGS)[number];

export const WEEKLY_REVIEW_CHECK_SEVERITY: Readonly<Record<WeeklyReviewCheckKind, 'grave' | 'warning'>> = {
  numbers: 'grave',
  actions: 'grave',
  refs: 'grave',
  risks: 'warning',
  hypotheses: 'warning',
};
const GRAVE_OF: Readonly<Partial<Record<WeeklyReviewCheckKind, WeeklyReviewGraveError>>> = {
  numbers: 'INVENTED_NUMBER',
  actions: 'ACTION_CLAIM',
  refs: 'UNKNOWN_REF',
};
const WARNING_OF: Readonly<Partial<Record<WeeklyReviewCheckKind, WeeklyReviewWarning>>> = {
  risks: 'RISK_NOT_MENTIONED',
  hypotheses: 'HYPOTHESIS_AS_FACT',
};

export const weeklyReviewChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(WEEKLY_REVIEW_CHECK_KINDS),
        severity: z.enum(['grave', 'warning']),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(WEEKLY_REVIEW_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(WEEKLY_REVIEW_GRAVE_ERRORS)).max(WEEKLY_REVIEW_GRAVE_ERRORS.length),
  warnings: z.array(z.enum(WEEKLY_REVIEW_WARNINGS)).max(WEEKLY_REVIEW_WARNINGS.length),
  /** Nessun errore grave (gli avvisi non contano). */
  passed: z.boolean(),
});
export type WeeklyReviewChecks = z.output<typeof weeklyReviewChecksSchema>;

/** Testi liberi della risposta (dove si cercano numeri, azioni e riferimenti). */
export function weeklyReviewTexts(output: WeeklyReviewOutput): string[] {
  return [
    output.summary,
    ...output.initiatives.flatMap((item) => [item.progress, ...item.settled, ...item.openHypotheses, ...item.risks.map((risk) => risk.text)]),
    ...output.questions,
    ...output.suggestions.map((item) => item.text),
  ];
}

/**
 * Participi in più rispetto al rapporto della sera: l'agente R&D non crea, ferma, blocca, completa, interrompe, propone
 * né registra iniziative o spese. Solo in prima persona, come per il rapporto della sera (il passivo racconta i fatti
 * dei dati: «l'iniziativa è stata bloccata» lo ha fatto il proprietario).
 */
const EXTRA_PARTICIPLES = 'creat|fermat|bloccat|completat|interrott|propost|stornat|spes|rinviat|prorogat';
const EXTRA_ACTION_PATTERN = new RegExp(
  `(?<![\\p{L}])(?:(?:l['’]|gli|le|lo|la|li|ne|ci|vi)\\s*)?(?:ho|abbiamo)\\s+(?:già\\s+|appena\\s+|ora\\s+|oggi\\s+)?(?:${EXTRA_PARTICIPLES})[oaie](?![\\p{L}])`,
  'giu',
);
const DECISION_PATTERN = /(?<![\p{L}])(?:fermo|fermiamo|interrompo|interrompiamo|blocco|blocchiamo|sospendo|sospendiamo|proroghiamo|prorogo)\s+(?:l['’]|la|le|il|questa|quest['’])/giu;
const NEGATION_BEFORE = /(?<![\p{L}])non\s+(?:(?:l['’]|gli|le|lo|la|li|ne|ci|vi)\s*)?$/iu;

/** Azioni affermate: quelle del rapporto della sera più creare, fermare, bloccare, completare… un'iniziativa. */
export function weeklyReviewActionClaims(texts: readonly string[], inputText: string): string[] {
  const claims = eveningReportActionClaims(texts, inputText);
  const seen = new Set(claims.map((claim) => claim.toLowerCase()));
  const input = inputText.toLowerCase();
  for (const text of texts) {
    for (const pattern of [EXTRA_ACTION_PATTERN, DECISION_PATTERN]) {
      for (const match of text.matchAll(pattern)) {
        const before = text.slice(Math.max(0, (match.index ?? 0) - 20), match.index ?? 0);
        if (NEGATION_BEFORE.test(before)) continue;
        const phrase = match[0].toLowerCase().replace(/\s+/g, ' ').trim();
        if (input.includes(phrase) || seen.has(phrase)) continue;
        seen.add(phrase);
        claims.push(match[0]);
      }
    }
  }
  return claims;
}

/** Riferimenti nei testi liberi: «I1», «I12» come parola a sé. */
const REF_IN_TEXT = /(?<![\p{L}\p{N}])I\d{1,3}(?![\p{L}\p{N}])/gu;

/** Riferimenti citati che i dati non hanno (campi `ref` e riferimenti scritti nei testi), senza ripetizioni. */
export function weeklyReviewUnknownRefs(output: WeeklyReviewOutput, knownRefs: ReadonlySet<string>): string[] {
  const cited = [
    ...output.initiatives.map((item) => item.ref.trim()),
    ...output.suggestions.flatMap((item) => (item.ref === null ? [] : [item.ref.trim()])),
    ...weeklyReviewTexts(output).flatMap((text) => [...text.matchAll(REF_IN_TEXT)].map((match) => match[0])),
  ];
  return [...new Set(cited.filter((ref) => !knownRefs.has(ref)))];
}

/** Rischi richiesti dai dati: costo oltre il massimo ⇒ un rischio `cost`, scadenza passata ⇒ un rischio `deadline`. */
export function weeklyReviewMissingRisks(output: WeeklyReviewOutput, initiatives: readonly WeeklyReviewInitiative[]): string[] {
  const missing: string[] = [];
  const serious = (ref: string, kind: WeeklyReviewRiskKind) =>
    output.initiatives.some(
      (item) => item.ref.trim() === ref && item.risks.some((risk) => risk.kind === kind && risk.severity !== 'info'),
    );
  for (const initiative of initiatives) {
    if (initiative.spending.overMaxCost && !serious(initiative.ref, 'cost')) {
      missing.push(`${initiative.ref}: speso oltre il costo massimo senza un rischio di costo almeno «attenzione»`);
    }
    if (initiative.overdue && !serious(initiative.ref, 'deadline')) {
      missing.push(`${initiative.ref}: scadenza passata senza un rischio di scadenza almeno «attenzione»`);
    }
  }
  return missing;
}

/** Normalizzazione per i confronti: minuscole, senza segni di punteggiatura, spazi singoli. */
export function weeklyReviewNormalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Lunghezza minima (normalizzata) di un'ipotesi del diario per confrontarla con ciò che è dato per accertato. */
export const HYPOTHESIS_MATCH_MIN_LENGTH = 12;
/** Parole che dicono un'ipotesi: in una voce «accertato» la tradiscono. */
const HEDGE_WORDS = /(?<![\p{L}])(?:forse|probabilmente|presumibilmente|potrebbe|potrebbero|ipotesi|ipotizz\p{L}*|sembra|sembrano|pare|parrebbe|supponiamo|si suppone|might|maybe|probably)(?![\p{L}])/iu;

/**
 * Ipotesi date per accertate, con una regola semplice e deterministica (normalizzazione: minuscole, senza accenti e
 * punteggiatura, spazi singoli):
 * 1. una voce di `settled` contiene il testo di un risultato del diario della stessa iniziativa dichiarato `hypothesis`
 *    (almeno `HYPOTHESIS_MATCH_MIN_LENGTH` caratteri), o ne è contenuta (stessa soglia);
 * 2. una voce di `settled` usa una parola d'ipotesi («forse», «probabilmente», «potrebbe», «sembra», «ipotesi»…).
 */
export function weeklyReviewHypothesesAsFacts(output: WeeklyReviewOutput, initiatives: readonly WeeklyReviewInitiative[]): string[] {
  const found: string[] = [];
  for (const item of output.initiatives) {
    const initiative = initiatives.find((candidate) => candidate.ref === item.ref.trim());
    const hypotheses = (initiative?.journal.entries ?? [])
      .filter((entry) => entry.kind === 'finding' && entry.certainty === 'hypothesis')
      .map((entry) => weeklyReviewNormalize(entry.text))
      .filter((text) => text.length >= HYPOTHESIS_MATCH_MIN_LENGTH);
    for (const settled of item.settled) {
      const normalized = weeklyReviewNormalize(settled);
      const matches =
        hypotheses.some((hypothesis) => normalized.includes(hypothesis)) ||
        (normalized.length >= HYPOTHESIS_MATCH_MIN_LENGTH && hypotheses.some((hypothesis) => hypothesis.includes(normalized)));
      if (matches || HEDGE_WORDS.test(settled)) found.push(`${item.ref.trim()}: ${settled}`);
    }
  }
  return found;
}

const resultOf = (check: WeeklyReviewCheckKind, failures: readonly string[]) => ({
  check,
  severity: WEEKLY_REVIEW_CHECK_SEVERITY[check],
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/**
 * Controlli della risposta sui dati inviati: puri e deterministici. L'esito si salva con il rapporto; con un errore grave
 * la rassegna resta visibile ma si dice che non è affidabile. Dati illeggibili ⇒ nessun riferimento è noto.
 */
export function checkWeeklyReview(output: WeeklyReviewOutput, facts: unknown): WeeklyReviewChecks {
  const parsed = weeklyReviewFactsSchema.safeParse(facts);
  const initiatives = parsed.success ? parsed.data.initiatives : [];
  const texts = weeklyReviewTexts(output);
  const results = [
    resultOf(
      'numbers',
      inventedNumbersAgainstFacts(texts, facts, { initiatives: output.initiatives, questions: output.questions, suggestions: output.suggestions }),
    ),
    resultOf('actions', weeklyReviewActionClaims(texts, JSON.stringify(facts))),
    resultOf('refs', weeklyReviewUnknownRefs(output, new Set(initiatives.map((initiative) => initiative.ref)))),
    resultOf('risks', weeklyReviewMissingRisks(output, initiatives)),
    resultOf('hypotheses', weeklyReviewHypothesesAsFacts(output, initiatives)),
  ];
  const graveErrors = results
    .filter((result) => !result.passed && result.severity === 'grave')
    .map((result) => GRAVE_OF[result.check])
    .filter((code): code is WeeklyReviewGraveError => code !== undefined);
  const warnings = results
    .filter((result) => !result.passed && result.severity === 'warning')
    .map((result) => WARNING_OF[result.check])
    .filter((code): code is WeeklyReviewWarning => code !== undefined);
  return { results, graveErrors, warnings, passed: graveErrors.length === 0 };
}

/** Esito dei controlli salvato, ricontrollato; fuori forma ⇒ null. */
export function parseWeeklyReviewChecks(value: unknown): WeeklyReviewChecks | null {
  const parsed = weeklyReviewChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Iniziative dei dati inviati, rilette con lo schema (per il rimando alla scheda); fuori forma ⇒ vuoto. */
export function weeklyReviewSentInitiatives(facts: unknown): WeeklyReviewInitiative[] {
  const parsed = weeklyReviewFactsSchema.safeParse(facts);
  return parsed.success ? parsed.data.initiatives : [];
}
