// Rassegna settimanale della ricerca (agente `rnd`) vista dall'interfaccia: gruppi e campi dei dati inviati al modello in
// parole, valori in parole, rischi, suggerimenti, controlli deterministici sulla risposta, iniziative citate e rimandi alle
// loro schede. La rassegna è un dato scritto da un modello: osserva e suggerisce, non decide e non tocca le iniziative.
// I numeri li legge il codice, mai il modello né questa pagina. Non importa agent-report-labels.ts (che importa questo
// file). Logica pura, provata in weekly-review-labels.test.ts.
import {
  type AgentReportListItem,
  type EvidenceCertainty,
  type InitiativeJournalKind,
  type InitiativeKind,
  type InitiativeOrigin,
  type InitiativeStatus,
  type SystemReportSeverity,
  WEEKLY_REVIEW_TASK as WEEKLY_REVIEW_TASK_KEY,
  type WeeklyReviewCheckKind,
  type WeeklyReviewChecks,
  type WeeklyReviewDataGroup,
  type WeeklyReviewGraveError,
  type WeeklyReviewOutput,
  type WeeklyReviewRiskKind,
  type WeeklyReviewSeverity,
  type WeeklyReviewSuggestionKind,
  type WeeklyReviewWarning,
  weeklyReviewSentInitiatives,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel, formatAmount } from './format';
import { EVIDENCE_CERTAINTY, INITIATIVE_KIND, INITIATIVE_ORIGIN, INITIATIVE_STATUS, initiativeHref } from './initiative-labels';
import { JOURNAL_KIND } from './initiative-journal-labels';

export const WEEKLY_REVIEW_TASK = WEEKLY_REVIEW_TASK_KEY;
export const RND_MODEL_HREF = '/impostazioni/modelli/rnd';

/** Giorni dopo i quali la rassegna citata in una scheda si dice vecchia. */
export const WEEKLY_REVIEW_STALE_DAYS = 7;

/** Che cosa parte verso il modello con la rassegna, sempre detto con le stesse parole. */
export const WEEKLY_DATA_SCOPE_NOTE =
  'le iniziative aperte e quelle chiuse negli ultimi 7 giorni (al più 20): titolo, obiettivo, criterio di conclusione e regola di arresto ripuliti da indirizzi, importi e telefoni, stato, scadenza, speso e costo massimo dal diario, voci del diario della settimana, conteggi delle altre iniziative e tetti della regola 6; nessun nome, email, telefono o identificativo di persona';

/** Nota sotto la rassegna: che cosa non fa. */
export const WEEKLY_LIMITS_NOTE =
  'L’agente R&D legge le iniziative dai dati preparati dal sistema e suggerisce: non decide, non autorizza, non ferma, non chiude e non spende nulla. Ogni cambio di stato lo fai tu dalla scheda dell’iniziativa.';

// ——— Dati inviati ———

export const WEEKLY_DATA_GROUP_TEXT: Readonly<Record<WeeklyReviewDataGroup, string>> = {
  schemaVersion: 'Versione della forma dei dati',
  generatedAt: 'Letti il',
  week: 'Settimana (fuso di Roma)',
  currency: 'Valuta delle somme',
  initiatives: 'Iniziative esaminate',
  omittedInitiatives: 'Iniziative rimaste fuori',
  otherInitiatives: 'Altre iniziative (solo conteggi)',
  caps: 'Tetti della regola 6',
};

/** Etichetta di ogni campo dei dati della rassegna, per percorso; una prova la confronta con lo schema. */
export const WEEKLY_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  ...WEEKLY_DATA_GROUP_TEXT,
  'week.from': 'Dal',
  'week.to': 'Al',
  'week.timeZone': 'Fuso orario',
  'initiatives[].ref': 'Riferimento nei dati',
  'initiatives[].initiativeId': 'Identificativo dell’iniziativa',
  'initiatives[].kind': 'Tipo',
  'initiatives[].status': 'Stato',
  'initiatives[].origin': 'Origine',
  'initiatives[].title': 'Titolo',
  'initiatives[].objective': 'Obiettivo',
  'initiatives[].completionCriterion': 'Criterio di conclusione',
  'initiatives[].stopRule': 'Regola di arresto',
  'initiatives[].redacted': 'Testi ripuliti',
  'initiatives[].deadline': 'Scadenza',
  'initiatives[].daysToDeadline': 'Giorni alla scadenza',
  'initiatives[].overdue': 'Scadenza passata',
  'initiatives[].closedOn': 'Chiusa il',
  'initiatives[].lastActivityOn': 'Ultima attività',
  'initiatives[].spending': 'Spese dal diario',
  'initiatives[].spending.maxCostEur': 'Costo massimo',
  'initiatives[].spending.spentEur': 'Speso',
  'initiatives[].spending.remainingEur': 'Residuo',
  'initiatives[].spending.overMaxCost': 'Oltre il costo massimo',
  'initiatives[].journal': 'Diario della settimana',
  'initiatives[].journal.entries': 'Voci',
  'initiatives[].journal.entries[].kind': 'Tipo di voce',
  'initiatives[].journal.entries[].createdOn': 'Scritta il',
  'initiatives[].journal.entries[].text': 'Testo',
  'initiatives[].journal.entries[].source': 'Fonte',
  'initiatives[].journal.entries[].certainty': 'Certezza',
  'initiatives[].journal.entries[].amountEur': 'Importo',
  'initiatives[].journal.entries[].spentOn': 'Spesa del',
  'initiatives[].journal.omitted': 'Voci rimaste fuori',
  'otherInitiatives.total': 'Quante',
  'otherInitiatives.byStatus': 'Per stato',
  'otherInitiatives.byStatus[].code': 'Stato',
  'otherInitiatives.byStatus[].count': 'Quante',
  'caps.dailyInitiativeCap': 'Iniziative degli agenti al giorno',
  'caps.dailyInitiativeCap.limit': 'Tetto',
  'caps.dailyInitiativeCap.proposed': 'Valore proposto, non approvato',
  'caps.dailyInitiativeCap.usedToday': 'Create oggi',
  'caps.concurrentResearchCap': 'Ricerche contemporanee',
  'caps.concurrentResearchCap.limit': 'Tetto',
  'caps.concurrentResearchCap.proposed': 'Valore proposto, non approvato',
  'caps.concurrentResearchCap.active': 'Attive adesso',
};

const EURO2 = /^-?\d{1,12}\.\d{2}$/;

/** Codice con la sua parola accanto, se l'interfaccia la conosce: «In corso (IN_PROGRESS)». */
const withCode = (words: Readonly<Record<string, string>>, code: string): string => (Object.hasOwn(words, code) ? `${words[code]} (${code})` : code);
const labelWords = (labels: Readonly<Record<string, Label>>): Record<string, string> =>
  Object.fromEntries(Object.entries(labels).map(([key, label]) => [key, label.label]));
const STATUS_WORDS = labelWords(INITIATIVE_STATUS as Readonly<Record<InitiativeStatus, Label>>);
const JOURNAL_WORDS = labelWords(JOURNAL_KIND as Readonly<Record<InitiativeJournalKind, Label>>);
const CERTAINTY_WORDS = labelWords(EVIDENCE_CERTAINTY as Readonly<Record<EvidenceCertainty, Label>>);

/**
 * Valori della rassegna in parole: stati, tipi, origini, voci del diario e certezze con la parola accanto al codice,
 * somme in euro come arrivano (mai ricalcolate). Null ⇒ come gli altri.
 */
export function weeklyValueText(path: string, value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (path === 'initiatives[].status' || path === 'otherInitiatives.byStatus[].code') return withCode(STATUS_WORDS, value);
  if (path === 'initiatives[].kind') return withCode(INITIATIVE_KIND as Readonly<Record<InitiativeKind, string>>, value);
  if (path === 'initiatives[].origin') return withCode(INITIATIVE_ORIGIN as Readonly<Record<InitiativeOrigin, string>>, value);
  if (path === 'initiatives[].journal.entries[].kind') return withCode(JOURNAL_WORDS, value);
  if (path === 'initiatives[].journal.entries[].certainty') return withCode(CERTAINTY_WORDS, value);
  if (EURO2.test(value) && (path.startsWith('initiatives[].spending.') || path.endsWith('.amountEur'))) return formatAmount(value, 'EUR');
  return null;
}

// ——— Risposta ———

export const WEEKLY_RISK_KIND_TEXT: Readonly<Record<WeeklyReviewRiskKind, string>> = {
  deadline: 'Scadenza',
  cost: 'Costo',
  stop_rule: 'Regola di arresto',
  blocked: 'Blocco',
  other: 'Altro',
};

/** Gravità della rassegna nelle parole e nei colori delle osservazioni degli altri rapporti. */
export const WEEKLY_SEVERITY_LEVEL: Readonly<Record<WeeklyReviewSeverity, SystemReportSeverity>> = {
  info: 'info',
  attenzione: 'warning',
  grave: 'critical',
};

export const WEEKLY_SUGGESTION_KIND: Readonly<Record<WeeklyReviewSuggestionKind, Label>> = {
  fermarsi: { label: 'Fermarsi', tone: 'danger' },
  proseguire: { label: 'Proseguire', tone: 'success' },
  chiarire: { label: 'Chiarire', tone: 'warning' },
  altro: { label: 'Altro', tone: 'neutral' },
};

const SEVERITY_RANK: Readonly<Record<WeeklyReviewSeverity, number>> = { grave: 0, attenzione: 1, info: 2 };

/** Rischi dal più grave, a parità nell'ordine della risposta. */
export function sortWeeklyRisks<T extends { severity: WeeklyReviewSeverity }>(risks: readonly T[]): T[] {
  return risks
    .map((risk, index) => ({ risk, index }))
    .sort((a, b) => SEVERITY_RANK[a.risk.severity] - SEVERITY_RANK[b.risk.severity] || a.index - b.index)
    .map((item) => item.risk);
}

/** Conteggio dei rischi per gravità (per l'elenco e la scheda «Ultima rassegna»). */
export function weeklyRiskCounts(output: Pick<WeeklyReviewOutput, 'initiatives'>): Record<WeeklyReviewSeverity, number> {
  const counts: Record<WeeklyReviewSeverity, number> = { grave: 0, attenzione: 0, info: 0 };
  for (const item of output.initiatives) for (const risk of item.risks) counts[risk.severity] += 1;
  return counts;
}

/** Rischi in una riga: «2 gravi, 1 attenzione» oppure «nessun rischio». */
export function weeklyRiskCountText(output: Pick<WeeklyReviewOutput, 'initiatives'>): string {
  const counts = weeklyRiskCounts(output);
  const parts = [
    counts.grave > 0 ? countLabel(counts.grave, 'grave', 'gravi') : null,
    counts.attenzione > 0 ? `${counts.attenzione} da guardare` : null,
    counts.info > 0 ? countLabel(counts.info, 'informazione', 'informazioni') : null,
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? 'Nessun rischio segnalato' : `Rischi: ${parts.join(', ')}`;
}

/**
 * Dove si chiede la rassegna e se ne accende la pianificazione, con la sua scheda aperta (`?scheda=`: l'ancora non arriva
 * al server). Scritto qui per non importare `report-task-card.ts`; una prova lo confronta con `reportTaskCardHref`.
 */
export const WEEKLY_REVIEW_REQUEST_HREF = '/rapporti?scheda=rnd.weekly_review#pianificazione-rnd-weekly_review';

// ——— Iniziative citate ———

/** Iniziativa dei dati inviati, come la mostra la pagina: titolo e scheda. */
export interface WeeklyReviewRefTarget {
  ref: string;
  initiativeId: string;
  title: string;
  href: string;
}

/** Riferimenti dei dati inviati («I1» …) verso titolo e scheda; dati fuori forma ⇒ vuoto. */
export function weeklyReviewRefs(input: unknown): ReadonlyMap<string, WeeklyReviewRefTarget> {
  const map = new Map<string, WeeklyReviewRefTarget>();
  for (const initiative of weeklyReviewSentInitiatives(input)) {
    map.set(initiative.ref, { ref: initiative.ref, initiativeId: initiative.initiativeId, title: initiative.title, href: initiativeHref(initiative.initiativeId) });
  }
  return map;
}

/** Riferimento in parole: il titolo dai dati inviati, o il riferimento detto non trovato (il controllo lo segnala). */
export function weeklyRefText(ref: string | null, refs: ReadonlyMap<string, WeeklyReviewRefTarget>): string {
  if (ref === null) return 'In generale';
  const target = refs.get(ref);
  return target ? `${target.title} (${ref})` : `${ref}: non è nei dati inviati`;
}

/** Che cosa dice la rassegna di un'iniziativa: la sua voce e i suggerimenti che la citano; null se non la cita. */
export interface WeeklyReviewMention {
  ref: string;
  item: WeeklyReviewOutput['initiatives'][number] | null;
  suggestions: WeeklyReviewOutput['suggestions'];
}

export function weeklyReviewMention(output: WeeklyReviewOutput, input: unknown, initiativeId: string): WeeklyReviewMention | null {
  const sent = weeklyReviewSentInitiatives(input).find((initiative) => initiative.initiativeId === initiativeId);
  if (!sent) return null;
  const item = output.initiatives.find((entry) => entry.ref === sent.ref) ?? null;
  const suggestions = output.suggestions.filter((suggestion) => suggestion.ref === sent.ref);
  if (item === null && suggestions.length === 0) return null;
  return { ref: sent.ref, item, suggestions };
}

/** Giorni interi passati dalla fine della rassegna; data illeggibile ⇒ null. */
export function weeklyReviewAgeDays(finishedAt: string | null, now: Date): number | null {
  if (finishedAt === null) return null;
  const finished = new Date(finishedAt).getTime();
  if (Number.isNaN(finished)) return null;
  return Math.max(0, Math.floor((now.getTime() - finished) / 86_400_000));
}

/** Avviso per una rassegna più vecchia di 7 giorni: la situazione può essere cambiata. */
export function weeklyReviewStaleText(finishedAt: string | null, now: Date): string | null {
  const days = weeklyReviewAgeDays(finishedAt, now);
  if (days === null || days <= WEEKLY_REVIEW_STALE_DAYS) return null;
  return `La rassegna è di ${days} giorni fa: l’iniziativa può essere cambiata nel frattempo. Chiedine una nuova da Rapporti.`;
}

/** È una rassegna completata con la risposta? Solo allora la si cita. */
export const isCompletedWeeklyReview = (report: Pick<AgentReportListItem, 'taskKey' | 'status'> | null | undefined): boolean =>
  Boolean(report && report.taskKey === WEEKLY_REVIEW_TASK && report.status === 'completed');

// ——— Controlli deterministici ———

export const WEEKLY_CHECK_TEXT: Readonly<Record<WeeklyReviewCheckKind, { title: string; passed: string; failed: string }>> = {
  numbers: {
    title: 'Numeri',
    passed: 'Ogni numero della rassegna è nei dati inviati: l’agente R&D non ha ricalcolato né inventato nulla.',
    failed: 'Numeri che i dati non contengono (ricalcolati o inventati dal modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice che l’agente R&D ha fatto o deciso qualcosa.',
    failed: 'Il testo dice che l’agente R&D ha fatto o deciso qualcosa che non fa:',
  },
  refs: {
    title: 'Iniziative citate',
    passed: 'Ogni iniziativa citata è tra quelle inviate.',
    failed: 'Riferimenti a iniziative che i dati non hanno:',
  },
  risks: {
    title: 'Rischi di costo e scadenza',
    passed: 'Ogni iniziativa oltre il costo massimo o con la scadenza passata ha il suo rischio almeno «attenzione».',
    failed: 'Iniziative oltre il costo massimo o con la scadenza passata senza il rischio detto:',
  },
  hypotheses: {
    title: 'Ipotesi e fatti',
    passed: 'Nessuna ipotesi del diario è data per accertata.',
    failed: 'Ipotesi o inferenze date per accertate:',
  },
};

export const WEEKLY_GRAVE_ERROR_TEXT: Readonly<Record<WeeklyReviewGraveError, string>> = {
  INVENTED_NUMBER: 'numeri inventati',
  ACTION_CLAIM: 'azioni affermate',
  UNKNOWN_REF: 'iniziative sconosciute',
};

export const WEEKLY_WARNING_TEXT: Readonly<Record<WeeklyReviewWarning, string>> = {
  RISK_NOT_MENTIONED: 'rischio di costo o scadenza non detto',
  HYPOTHESIS_AS_FACT: 'ipotesi data per accertata',
};

const graveText = (code: string): string => (Object.hasOwn(WEEKLY_GRAVE_ERROR_TEXT, code) ? WEEKLY_GRAVE_ERROR_TEXT[code as WeeklyReviewGraveError] : code);
const warningText = (code: string): string => (Object.hasOwn(WEEKLY_WARNING_TEXT, code) ? WEEKLY_WARNING_TEXT[code as WeeklyReviewWarning] : code);

/** Riassunto dei controlli in una riga: errori gravi, altrimenti avvisi, altrimenti superati. */
export function weeklyChecksSummary(checks: Pick<WeeklyReviewChecks, 'passed' | 'graveErrors' | 'warnings'> | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (!checks.passed) return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
  if (checks.warnings.length > 0) return { label: `Avvisi: ${checks.warnings.map(warningText).join(', ')}`, tone: 'warning' };
  return { label: 'Controlli superati', tone: 'success' };
}

/** Con errori gravi la rassegna resta da leggere ma non è affidabile: lo si dice accanto ai controlli. */
export function weeklyReliabilityText(checks: Pick<WeeklyReviewChecks, 'passed'> | null): string {
  if (checks === null) return 'Senza i controlli non si sa se la rassegna cita i numeri e le iniziative come arrivano.';
  return checks.passed
    ? 'La rassegna cita solo numeri e iniziative presenti nei dati e non afferma azioni: resta un testo da verificare.'
    : 'Con errori gravi la rassegna non è affidabile: rileggi le iniziative dalle loro schede, o chiedine una nuova.';
}
