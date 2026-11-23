// Pareri sull'iniziativa (CMO, CTO, CFO) e raccomandazione del CEO visti dall'interfaccia: titoli, ancore, gruppi e campi
// dei dati inviati in parole, valori in parole, giudizi, controlli deterministici sulla risposta, fonti citate con il loro
// rimando (evidenza o voce del diario, dai dati inviati), l'avviso quando il parere è superato e la riga chiusa della
// scheda. Ogni parere è un dato scritto da un modello, non una decisione: nessun agente autorizza, ferma o cambia
// l'iniziativa. I numeri li legge il codice, mai il modello né questa pagina. Non importa agent-report-labels.ts (che
// importa questo file). Logica pura, provata in initiative-review-labels.test.ts.
import {
  type AgentReportListItem,
  type AgentReportPreflightResponse,
  type CeoRecommendation,
  type CfoInitiativeSustainability,
  type CmoInterestEvidence,
  type CmoProblemRelevance,
  type CtoFeasibility,
  INITIATIVE_OPINION_TASK_KEYS,
  type InitiativeInputMissing,
  type InitiativeKind,
  type InitiativeOpinionDataGroup,
  type InitiativeOpinionOutput,
  type InitiativeOpinionTaskKey,
  type InitiativeReportStaleCode,
  type InitiativeReviewCheckKind,
  type InitiativeReviewChecks,
  type InitiativeReviewGraveError,
  type InitiativeReviewWarning,
  type InitiativeRiskSeverity,
  type InitiativeStatus,
  initiativeDossierRefTargets,
  initiativeOpinionSentFacts,
  initiativeReportBasis,
  initiativeReportStaleCodes,
  isCeoInitiativeRecommendationOutput,
  isCfoInitiativeReviewOutput,
  isCmoInitiativeReviewOutput,
  isCtoInitiativeReviewOutput,
  isInitiativeOpinionTaskKey,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel, formatDate } from './format';
import {
  DOSSIER_DATA_GROUP_TEXT,
  DOSSIER_FACT_FIELD_TEXT,
  DOSSIER_ALTERNATIVE_KIND,
  type DossierSourceLink,
  dossierValueText,
  evidenceAnchor,
  journalEntryAnchor,
} from './initiative-dossier-labels';
import { INITIATIVE_KIND, INITIATIVE_STATUS, initiativeHref } from './initiative-labels';
import { WEEKLY_FACT_FIELD_TEXT } from './weekly-review-labels';

export const OPINION_TASKS = INITIATIVE_OPINION_TASK_KEYS;
export const CMO_REVIEW_TASK = 'cmo.initiative_review' as const;
export const CTO_REVIEW_TASK = 'cto.initiative_review' as const;
export const CFO_REVIEW_TASK = 'cfo.initiative_review' as const;
export const CEO_RECOMMENDATION_TASK = 'ceo.initiative_recommendation' as const;
export const isOpinionTask = isInitiativeOpinionTaskKey;

/** Ancora della sezione nella scheda dell'iniziativa. */
export const OPINIONS_ANCHOR = 'pareri';
/** Agente del compito («cmo», «cto», «cfo», «ceo»). */
export const opinionAgentKey = (taskKey: InitiativeOpinionTaskKey): string => taskKey.split('.')[0] as string;
/** Ancora della scheda di un parere: «parere-cmo»… */
export const opinionAnchor = (taskKey: InitiativeOpinionTaskKey): string => `parere-${opinionAgentKey(taskKey)}`;
/** Modello dell'agente del compito. */
export const opinionModelHref = (taskKey: InitiativeOpinionTaskKey): string => `/impostazioni/modelli/${opinionAgentKey(taskKey)}`;
export const OVERRIDES_HREF = '/impostazioni/modelli/forzature';

/** Titolo della scheda di ogni compito, con che cosa guarda. */
export const OPINION_TITLE: Readonly<Record<InitiativeOpinionTaskKey, string>> = {
  'cmo.initiative_review': 'Parere del CMO: problema e interesse',
  'cto.initiative_review': 'Parere del CTO: fattibilità',
  'cfo.initiative_review': 'Parere del CFO: investimento e sostenibilità',
  'ceo.initiative_recommendation': 'Raccomandazione del CEO',
};

/** «il parere», «la raccomandazione». */
export const opinionThe = (taskKey: InitiativeOpinionTaskKey): string => (taskKey === CEO_RECOMMENDATION_TASK ? 'la raccomandazione' : 'il parere');

/** Avvertenza fissa sopra ogni parere. */
export const OPINION_MODEL_NOTE = 'Scritto da un modello, non è una decisione: leggilo come un parere da verificare.';

/** Che cosa non fa nessun agente con il parere. */
export const OPINION_LIMITS_NOTE =
  'Gli agenti osservano e suggeriscono: non autorizzano, non avviano, non fermano, non cambiano l’iniziativa e non scrivono nel diario. Ogni decisione resta tua, da questa scheda.';

/** Che cosa partirebbe, sempre detto con le stesse parole (base comune a tutti e quattro). */
const BASE_SCOPE =
  'l’iniziativa (testi ripuliti da indirizzi, importi, telefoni e nomi, tipo, stato, scadenza e costo massimo), le evidenze con fonte e certezza, i rischi e le alternative che hai scritto, gli ultimi risultati e note del diario, delle spese solo i totali e l’ultimo dossier dell’R&D con i controlli superati';

export const OPINION_DATA_SCOPE_NOTE: Readonly<Record<InitiativeOpinionTaskKey, string>> = {
  'cmo.initiative_review': `${BASE_SCOPE}; nessun nome, email, telefono o identificativo di persona`,
  'cto.initiative_review': `${BASE_SCOPE}; nessun nome, email, telefono o identificativo di persona`,
  'cfo.initiative_review': `${BASE_SCOPE}, più quante ricerche sono attive rispetto al tetto; nessun nome, email, telefono o identificativo di persona`,
  'ceo.initiative_recommendation': `${BASE_SCOPE}, più i pareri del CMO, del CTO e del CFO con i controlli superati, le altre iniziative aperte solo come conteggi e i tetti in uso; nessun nome, email, telefono o identificativo di persona`,
};

// ——— Dati inviati ———

export const OPINION_DATA_GROUP_TEXT: Readonly<Record<InitiativeOpinionDataGroup, string>> = {
  ...DOSSIER_DATA_GROUP_TEXT,
  dossier: 'Ultimo dossier dell’R&D',
  dossierMissing: 'Perché manca il dossier',
  research: 'Ricerche attive rispetto al tetto',
  reviews: 'Pareri del CMO, del CTO e del CFO',
  reviewsMissing: 'Perché manca un parere',
  otherInitiatives: 'Altre iniziative aperte (solo conteggi)',
  caps: 'Tetti della regola 6',
};

const reviewCommonFields = (prefix: string): Record<string, string> => ({
  [`${prefix}.reportId`]: 'Identificativo del rapporto',
  [`${prefix}.completedAt`]: 'Completato il',
  [`${prefix}.current`]: 'Riguarda i dati di adesso',
  [`${prefix}.staleBecause`]: 'Perché non è attuale',
  [`${prefix}.summary`]: 'Sintesi',
  [`${prefix}.reasons`]: 'Motivi',
  [`${prefix}.questions`]: 'Domande',
});

/** Etichetta di ogni campo dei dati dei pareri, per percorso; una prova la confronta con gli schemi. */
export const OPINION_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  ...DOSSIER_FACT_FIELD_TEXT,
  ...OPINION_DATA_GROUP_TEXT,
  ...reviewCommonFields('dossier'),
  'dossier.problem': 'Problema',
  'dossier.facts': 'Fatti',
  'dossier.facts[].text': 'Fatto',
  'dossier.facts[].sources': 'Fonti',
  'dossier.inferences': 'Inferenze',
  'dossier.inferences[].text': 'Inferenza',
  'dossier.inferences[].basedOn': 'Fonti',
  'dossier.hypotheses': 'Ipotesi',
  'dossier.hypotheses[].text': 'Ipotesi',
  'dossier.hypotheses[].howToTest': 'Come provarla',
  'dossier.limits': 'Limiti',
  'dossier.alternatives': 'Alternative',
  'dossier.alternatives[].kind': 'Tipo di alternativa',
  'dossier.alternatives[].title': 'Alternativa',
  'research.active': 'Ricerche attive',
  'research.cap': 'Tetto',
  'research.capProposed': 'Valore proposto, non approvato',
  'research.includesThis': 'Questa iniziativa è tra le attive',
  'reviews.cmo': 'Parere del CMO',
  ...reviewCommonFields('reviews.cmo'),
  'reviews.cmo.problemRelevance': 'Quanto conta il problema',
  'reviews.cmo.interestEvidence': 'Prove d’interesse',
  'reviews.cmo.missingInterestEvidence': 'Prove d’interesse che mancano',
  'reviews.cmo.risks': 'Rischi commerciali',
  'reviews.cto': 'Parere del CTO',
  ...reviewCommonFields('reviews.cto'),
  'reviews.cto.feasibility': 'Fattibilità',
  'reviews.cto.technicalRisks': 'Rischi tecnici',
  'reviews.cto.technicalRisks[].text': 'Rischio',
  'reviews.cto.technicalRisks[].severity': 'Gravità',
  'reviews.cto.dependencies': 'Dipendenze',
  'reviews.cfo': 'Parere del CFO',
  ...reviewCommonFields('reviews.cfo'),
  'reviews.cfo.sustainability': 'Sostenibilità',
  'reviews.cfo.risks': 'Rischi economici',
  'reviewsMissing.cmo': 'Parere del CMO',
  'reviewsMissing.cto': 'Parere del CTO',
  'reviewsMissing.cfo': 'Parere del CFO',
  'otherInitiatives.total': 'In tutto',
  'otherInitiatives.byStatus': 'Per stato',
  'otherInitiatives.byStatus[].code': 'Stato',
  'otherInitiatives.byStatus[].count': 'Quante',
  'otherInitiatives.byKind': 'Per tipo',
  'otherInitiatives.byKind[].code': 'Tipo',
  'otherInitiatives.byKind[].count': 'Quante',
  ...Object.fromEntries(Object.entries(WEEKLY_FACT_FIELD_TEXT).filter(([path]) => path.startsWith('caps.'))),
};

export const INPUT_MISSING_TEXT: Readonly<Record<InitiativeInputMissing, string>> = {
  NONE: 'Nessuno completato',
  NOT_PASSED: 'Solo con errori gravi nei controlli',
};

export const STALE_CODE_TEXT: Readonly<Record<InitiativeReportStaleCode, string>> = {
  INITIATIVE_CHANGED: 'Iniziativa cambiata',
  JOURNAL_CHANGED: 'Diario cambiato',
  DOSSIER_CHANGED: 'Dossier cambiato',
};

export const PROBLEM_RELEVANCE: Readonly<Record<CmoProblemRelevance, Label>> = {
  alta: { label: 'Problema rilevante', tone: 'success' },
  media: { label: 'Problema di media rilevanza', tone: 'accent' },
  bassa: { label: 'Problema poco rilevante', tone: 'warning' },
  non_chiara: { label: 'Rilevanza non chiara', tone: 'neutral' },
};
export const INTEREST_EVIDENCE: Readonly<Record<CmoInterestEvidence, Label>> = {
  presente: { label: 'Interesse provato', tone: 'success' },
  debole: { label: 'Interesse debole', tone: 'warning' },
  assente: { label: 'Nessuna prova d’interesse', tone: 'danger' },
};
export const FEASIBILITY: Readonly<Record<CtoFeasibility, Label>> = {
  fattibile: { label: 'Fattibile', tone: 'success' },
  con_riserve: { label: 'Fattibile con riserve', tone: 'warning' },
  non_fattibile: { label: 'Non fattibile', tone: 'danger' },
};
export const SUSTAINABILITY: Readonly<Record<CfoInitiativeSustainability, Label>> = {
  sostenibile: { label: 'Sostenibile', tone: 'success' },
  a_rischio: { label: 'A rischio', tone: 'warning' },
  non_sostenibile: { label: 'Non sostenibile', tone: 'danger' },
};
export const RECOMMENDATION: Readonly<Record<CeoRecommendation, Label>> = {
  procedere: { label: 'Procedere', tone: 'success' },
  procedere_con_condizioni: { label: 'Procedere con condizioni', tone: 'accent' },
  non_procedere: { label: 'Non procedere', tone: 'danger' },
  servono_informazioni: { label: 'Servono informazioni', tone: 'neutral' },
};
export const RISK_SEVERITY: Readonly<Record<InitiativeRiskSeverity, Label>> = {
  grave: { label: 'Grave', tone: 'danger' },
  attenzione: { label: 'Attenzione', tone: 'warning' },
  info: { label: 'Informazione', tone: 'neutral' },
};

const withCode = (words: Readonly<Record<string, string>>, code: string): string => (Object.hasOwn(words, code) ? `${words[code]} (${code})` : code);
const labelWords = (labels: Readonly<Record<string, Label>>): Record<string, string> =>
  Object.fromEntries(Object.entries(labels).map(([key, label]) => [key, label.label]));
const STATUS_WORDS = labelWords(INITIATIVE_STATUS as Readonly<Record<InitiativeStatus, Label>>);

/** Valori dei dati dei pareri in parole: quelli del dossier, poi giudizi, motivi delle assenze e conteggi per stato e tipo. */
export function opinionValueText(path: string, value: unknown): string | null {
  const base = dossierValueText(path, value);
  if (base !== null) return base;
  if (typeof value !== 'string') return null;
  if (path === 'dossierMissing' || path.startsWith('reviewsMissing.')) return withCode(INPUT_MISSING_TEXT, value);
  if (path === 'dossier.alternatives[].kind') return withCode(labelWords(DOSSIER_ALTERNATIVE_KIND), value);
  if (path === 'reviews.cmo.problemRelevance') return withCode(labelWords(PROBLEM_RELEVANCE), value);
  if (path === 'reviews.cmo.interestEvidence') return withCode(labelWords(INTEREST_EVIDENCE), value);
  if (path === 'reviews.cto.feasibility') return withCode(labelWords(FEASIBILITY), value);
  if (path === 'reviews.cfo.sustainability') return withCode(labelWords(SUSTAINABILITY), value);
  if (path === 'reviews.cto.technicalRisks[].severity') return withCode(labelWords(RISK_SEVERITY), value);
  if (path === 'otherInitiatives.byStatus[].code') return withCode(STATUS_WORDS, value);
  if (path === 'otherInitiatives.byKind[].code') return withCode(INITIATIVE_KIND as Readonly<Record<InitiativeKind, string>>, value);
  return null;
}

/** Che cosa partirebbe, in parole, per la conferma: dai dati della verifica preventiva, mai i testi interi. */
export function opinionFactsSentence(taskKey: InitiativeOpinionTaskKey, facts: Record<string, unknown> | null): string {
  const sent = initiativeOpinionSentFacts(taskKey, facts);
  if (sent === null) return `Verranno inviati ${OPINION_DATA_SCOPE_NOTE[taskKey]}.`;
  const dossier =
    sent.dossier === null
      ? `nessun dossier dell’R&D (${(INPUT_MISSING_TEXT[sent.dossierMissing ?? 'NONE'] ?? '').toLowerCase()})`
      : sent.dossier.current
        ? 'l’ultimo dossier dell’R&D, attuale'
        : 'l’ultimo dossier dell’R&D, scritto su dati diversi da quelli di adesso';
  const parts = [
    `l’iniziativa «${sent.initiative.title}» (${STATUS_WORDS[sent.initiative.status] ?? sent.initiative.status}) con obiettivo, criterio di conclusione, regola di arresto e ambiente`,
    countLabel(sent.evidence.items.length, 'evidenza', 'evidenze'),
    `${countLabel(sent.journal.entries.length, 'voce', 'voci')} del diario (risultati e note)`,
    'delle spese solo i totali',
    dossier,
  ];
  if ('research' in sent) parts.push(`le ricerche attive (${sent.research.active} con un tetto di ${sent.research.cap})`);
  if ('reviews' in sent) {
    const given = [sent.reviews.cmo, sent.reviews.cto, sent.reviews.cfo].filter((review) => review !== null).length;
    parts.push(`${given} pareri su 3 tra CMO, CTO e CFO (solo quelli con i controlli superati)`, 'le altre iniziative aperte solo come conteggi e i tetti in uso');
  }
  return `Verranno inviati: ${parts.join('; ')}. Mai nomi, email, telefoni o identificativi di persona; importi e indirizzi nei testi sono sostituiti da segnaposto.`;
}

// ——— Risposta ———

/** Compito di una risposta, dalla sua forma (i quattro schemi sono distinti). */
export function opinionTaskOf(output: InitiativeOpinionOutput): InitiativeOpinionTaskKey {
  if (isCeoInitiativeRecommendationOutput(output)) return CEO_RECOMMENDATION_TASK;
  if (isCtoInitiativeReviewOutput(output)) return CTO_REVIEW_TASK;
  if (isCmoInitiativeReviewOutput(output)) return CMO_REVIEW_TASK;
  return CFO_REVIEW_TASK;
}

/** Giudizi in parole della risposta, nell'ordine in cui la pagina li mostra. */
export function opinionJudgments(output: InitiativeOpinionOutput): Label[] {
  if (isCeoInitiativeRecommendationOutput(output)) return [RECOMMENDATION[output.recommendation]];
  if (isCtoInitiativeReviewOutput(output)) return [FEASIBILITY[output.feasibility]];
  if (isCmoInitiativeReviewOutput(output)) return [PROBLEM_RELEVANCE[output.problemRelevance], INTEREST_EVIDENCE[output.interestEvidence]];
  if (isCfoInitiativeReviewOutput(output)) return [SUSTAINABILITY[output.sustainability]];
  return [];
}

/**
 * Riferimenti dei dati inviati verso il loro rimando, come per il dossier: un'evidenza verso la sua ancora, una voce del
 * diario verso la sua riga. Nella scheda dell'iniziativa solo l'ancora; altrove l'indirizzo della scheda con l'ancora.
 */
export function opinionSourceLinks(taskKey: InitiativeOpinionTaskKey, input: unknown, onInitiativePage: boolean): ReadonlyMap<string, DossierSourceLink> {
  const facts = initiativeOpinionSentFacts(taskKey, input);
  const map = new Map<string, DossierSourceLink>();
  if (facts === null) return map;
  const base = onInitiativePage ? '' : initiativeHref(facts.initiative.initiativeId);
  for (const [ref, target] of initiativeDossierRefTargets(facts)) {
    map.set(
      ref,
      target.kind === 'evidence'
        ? { ref, kind: 'evidence', label: `Evidenza ${target.evidenceIndex + 1}: ${target.label}`, href: `${base}#${evidenceAnchor(target.evidenceIndex)}` }
        : { ref, kind: 'journal', label: `Voce del diario: ${target.label}`, href: `${base}#${journalEntryAnchor(target.entryId)}` },
    );
  }
  return map;
}

// ——— Parere superato ———

/** Com'è l'iniziativa adesso, quando la verifica preventiva non dà i dati (iniziativa chiusa): versione e diario. */
export interface OpinionFallbackState {
  version: number;
  journalTotal: number | null;
  lastEntryAt: string | null;
}

const REVIEW_AGENTS = ['cmo', 'cto', 'cfo'] as const;
const reviewIdsOf = (input: unknown): Record<string, string | null> | null => {
  const reviews = (input as { reviews?: unknown } | null)?.reviews;
  if (typeof reviews !== 'object' || reviews === null) return null;
  return Object.fromEntries(
    REVIEW_AGENTS.map((agent) => {
      const id = (reviews as Record<string, { reportId?: unknown } | null>)[agent]?.reportId;
      return [agent, typeof id === 'string' ? id : null];
    }),
  );
};

/**
 * Perché un parere è stato scritto su dati diversi da quelli di adesso: l'iniziativa modificata, voci del diario nuove, un
 * altro dossier, e per la raccomandazione del CEO un parere del CMO, del CTO o del CFO diverso. «Adesso» sono i dati che
 * la verifica preventiva del compito partirebbe a inviare (`currentFacts`), così il confronto usa la stessa regola del
 * server; se non ci sono (iniziativa chiusa), solo versione e diario della scheda. Vuoto se è attuale o se i dati inviati
 * non si leggono.
 */
export function opinionStaleness(
  taskKey: InitiativeOpinionTaskKey,
  sentInput: unknown,
  currentFacts: unknown,
  fallback: OpinionFallbackState,
): string[] {
  if (initiativeOpinionSentFacts(taskKey, sentInput) === null) return [];
  const sent = initiativeReportBasis(sentInput);
  const parsedCurrent = initiativeOpinionSentFacts(taskKey, currentFacts);
  const now = parsedCurrent === null ? null : initiativeReportBasis(parsedCurrent);
  const codes = initiativeReportStaleCodes(sent, {
    version: now?.version ?? fallback.version,
    journalTotal: now?.journalTotal ?? fallback.journalTotal ?? sent.journalTotal ?? 0,
    lastEntryAt: now === null ? (fallback.journalTotal === null ? sent.lastEntryAt : fallback.lastEntryAt) : now.lastEntryAt,
    ...(now !== null ? { dossierReportId: now.dossierReportId ?? null } : {}),
  });
  const reasons = codes.map((code) =>
    code === 'INITIATIVE_CHANGED'
      ? `L’iniziativa è cambiata dopo ${opinionThe(taskKey)} (versione ${sent.version ?? '?'} allora, ${now?.version ?? fallback.version} adesso).`
      : code === 'JOURNAL_CHANGED'
        ? `Il diario è cambiato dopo ${opinionThe(taskKey)}.`
        : 'L’ultimo dossier dell’R&D con i controlli superati non è più quello che è stato letto.',
  );
  if (taskKey === CEO_RECOMMENDATION_TASK && parsedCurrent !== null) {
    const before = reviewIdsOf(sentInput);
    const after = reviewIdsOf(parsedCurrent);
    if (before !== null && after !== null) {
      const changed = REVIEW_AGENTS.filter((agent) => before[agent] !== after[agent]).map((agent) => agent.toUpperCase());
      if (changed.length > 0) reasons.push(`Dopo la raccomandazione è cambiato il parere di: ${changed.join(', ')}.`);
    }
  }
  return reasons;
}

/** Titolo e giorno dell'iniziativa dai dati inviati di un parere (per `/rapporti/{id}`); fuori forma ⇒ null. */
export function opinionSubjectText(taskKey: InitiativeOpinionTaskKey, input: unknown): { initiativeId: string; title: string; today: string } | null {
  const facts = initiativeOpinionSentFacts(taskKey, input);
  return facts === null ? null : { initiativeId: facts.initiative.initiativeId, title: facts.initiative.title, today: formatDate(facts.today) };
}

export const OPINION_CLOSED_TEXT = 'L’iniziativa è conclusa, respinta o annullata: i pareri non servono più.';

// ——— Riga chiusa della scheda ———

/** Lettura dell'API ridotta a quel che serve per la riga chiusa. */
export interface OpinionCardFacts {
  /** null: iniziativa chiusa, nessuna verifica; `failed`: verifica non riuscita. */
  preflight: { kind: 'ok'; data: Pick<AgentReportPreflightResponse, 'pending' | 'canStart'> } | { kind: 'failed' } | null;
  latest: Pick<AgentReportListItem, 'status'> | null;
  /** Giudizi dell'ultimo parere completato (vuoto se non c'è o non si legge). */
  judgments: readonly Label[];
  stale: boolean;
  checksPassed: boolean | null;
}

/** La scheda si apre da sola mentre un parere è in coda o in preparazione, o se la verifica non è riuscita. */
export function opinionCardOpen(facts: Pick<OpinionCardFacts, 'preflight' | 'latest'>): boolean {
  if (facts.preflight?.kind === 'failed') return true;
  if (facts.preflight?.kind === 'ok' && facts.preflight.data.pending !== null) return true;
  return facts.latest !== null && (facts.latest.status === 'queued' || facts.latest.status === 'running');
}

/** Etichette della riga chiusa: lo stato del parere (o il giudizio), poi se è superato o con errori, poi la richiesta. */
export function opinionCardStatus(facts: OpinionCardFacts): Label[] {
  const labels: Label[] = [];
  const active = facts.latest !== null && (facts.latest.status === 'queued' || facts.latest.status === 'running');
  if (facts.preflight?.kind === 'ok' && facts.preflight.data.pending !== null) {
    labels.push({ label: facts.preflight.data.pending.status === 'running' ? 'In preparazione' : 'In coda', tone: 'medium' });
  } else if (active) {
    labels.push({ label: facts.latest?.status === 'running' ? 'In preparazione' : 'In coda', tone: 'medium' });
  } else if (facts.latest === null) {
    labels.push({ label: 'Nessun parere', tone: 'neutral' });
  } else if (facts.judgments.length > 0) {
    labels.push(...facts.judgments);
    if (facts.checksPassed === false) labels.push({ label: 'Errori gravi nei controlli', tone: 'danger' });
    if (facts.stale) labels.push({ label: 'Superato', tone: 'warning' });
  } else if (facts.latest.status === 'failed' || facts.latest.status === 'denied') {
    labels.push({ label: facts.latest.status === 'failed' ? 'Ultimo non riuscito' : 'Ultimo negato', tone: 'danger' });
  }
  if (facts.preflight === null) labels.push({ label: 'Iniziativa chiusa', tone: 'neutral' });
  else if (facts.preflight.kind === 'failed') labels.push({ label: 'Verifica non riuscita', tone: 'danger' });
  else if (facts.preflight.data.pending === null && !facts.preflight.data.canStart) labels.push({ label: 'Richiesta spenta', tone: 'neutral' });
  return labels;
}

// ——— Controlli deterministici ———

export const OPINION_CHECK_TEXT: Readonly<Record<InitiativeReviewCheckKind, { title: string; passed: string; failed: string }>> = {
  numbers: {
    title: 'Numeri',
    passed: 'Ogni numero del parere è nei dati inviati: l’agente non ha ricalcolato né inventato nulla.',
    failed: 'Numeri che i dati non contengono (ricalcolati o inventati dal modello):',
  },
  amounts: {
    title: 'Importi',
    passed: 'Il parere non scrive importi nuovi: solo quelli dei dati, se ne cita.',
    failed: 'Importi con la valuta che i dati non contengono (prezzi, costi o stime del modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice che l’agente ha fatto o deciso qualcosa.',
    failed: 'Il testo dice che l’agente ha fatto o deciso qualcosa che non fa:',
  },
  refs: {
    title: 'Fonti citate',
    passed: 'Ogni fonte citata è tra le evidenze e le voci del diario inviate.',
    failed: 'Fonti citate che i dati non hanno:',
  },
  ignores_negative: {
    title: 'Pareri contrari',
    passed: 'La raccomandazione non va contro un parere attuale negativo.',
    failed: 'Si raccomanda di procedere nonostante un parere attuale negativo:',
  },
  missing_input: {
    title: 'Pareri e dossier mancanti',
    passed: 'La raccomandazione poggia su un dossier e su tre pareri attuali, o chiede altre informazioni.',
    failed: 'Si raccomanda senza alcuni dati attuali:',
  },
};

export const OPINION_GRAVE_ERROR_TEXT: Readonly<Record<InitiativeReviewGraveError, string>> = {
  INVENTED_NUMBER: 'numeri inventati',
  AMOUNT_CLAIM: 'importi inventati',
  ACTION_CLAIM: 'azioni affermate',
  UNKNOWN_REF: 'fonti sconosciute',
};

export const OPINION_WARNING_TEXT: Readonly<Record<InitiativeReviewWarning, string>> = {
  RECOMMENDATION_IGNORES_NEGATIVE: 'va contro un parere negativo',
  RECOMMENDATION_ON_MISSING_INPUT: 'mancano dossier o pareri attuali',
};

const graveText = (code: string): string =>
  Object.hasOwn(OPINION_GRAVE_ERROR_TEXT, code) ? OPINION_GRAVE_ERROR_TEXT[code as InitiativeReviewGraveError] : code;
const warningText = (code: string): string =>
  Object.hasOwn(OPINION_WARNING_TEXT, code) ? OPINION_WARNING_TEXT[code as InitiativeReviewWarning] : code;

/** Riassunto dei controlli in una riga: errori gravi, altrimenti avvisi, altrimenti superati. */
export function opinionChecksSummary(checks: Pick<InitiativeReviewChecks, 'passed' | 'graveErrors' | 'warnings'> | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (!checks.passed) return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
  if (checks.warnings.length > 0) return { label: `Avvisi: ${checks.warnings.map(warningText).join(', ')}`, tone: 'warning' };
  return { label: 'Controlli superati', tone: 'success' };
}

/** Con errori gravi il parere non è affidabile e il CEO non lo riceve: lo si dice accanto ai controlli. */
export function opinionReliabilityText(checks: Pick<InitiativeReviewChecks, 'passed'> | null): string {
  if (checks === null) return 'Senza i controlli non si sa se il parere cita i numeri e le fonti come arrivano.';
  return checks.passed
    ? 'Il parere cita solo numeri e fonti presenti nei dati e non afferma azioni: resta un testo da verificare.'
    : 'Con errori gravi il parere non è affidabile e non arriva agli altri agenti: rileggi le evidenze e il diario, o chiedine uno nuovo.';
}

/** È un parere completato con la risposta? */
export const isCompletedOpinion = (report: Pick<AgentReportListItem, 'taskKey' | 'status'> | null | undefined): boolean =>
  Boolean(report && isInitiativeOpinionTaskKey(report.taskKey) && report.status === 'completed');
