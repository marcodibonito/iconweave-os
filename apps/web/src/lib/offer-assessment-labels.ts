// Valutazione del CEO sull'offerta vista dall'interfaccia: priorità, condizioni, sostenibilità e suggerimento in parole,
// controlli deterministici sulla risposta, dati inviati al modello in parole, e il confronto fra i dati su cui la
// valutazione è stata scritta e quelli di adesso (versione dell'offerta, stima del CTO, parere del CFO, costo
// giornaliero). La valutazione è un dato scritto da un modello: osserva e suggerisce, non decide e non approva nulla. I
// numeri (offerta, costo, margine) li calcola il codice, mai il modello né questa pagina. Logica pura, provata in
// offer-assessment-labels.test.ts.
import {
  OFFER_ASSESSMENT_TASK,
  type AgentReportResponse,
  type MarginReasonCodeValue,
  type OfferAssessmentCheckKind,
  type OfferAssessmentChecks,
  type OfferAssessmentDataGroup,
  type OfferAssessmentGraveError,
  type OfferAssessmentPriority,
  type OfferAssessmentReportOutput,
  type OfferAssessmentSuggestion,
  type OfferAssessmentSustainability,
  type OfferAssessmentTerms,
  type OfferAssessmentWarning,
  offerReviewBasis,
  offerReviewStaleCodes,
  type OpportunityMarginResponse,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel, formatDateTime } from './format';
import { marginNotAvailableText as reviewMarginText, REVIEW_FACT_FIELD_TEXT, reviewValueText } from './offer-review-labels';

export const ASSESSMENT_TASK = OFFER_ASSESSMENT_TASK;
export const CEO_ASSESSMENT_MODEL_HREF = '/impostazioni/modelli/ceo';

/** Che cosa parte verso il modello con la valutazione, sempre detto con le stesse parole. */
export const ASSESSMENT_DATA_SCOPE_NOTE =
  'titolo, stadio, valuta, chiusura prevista e valore stimato della trattativa; l’ultima versione dell’offerta con le voci, i tipi e gli importi; ' +
  'il margine calcolato dal sistema; gli esiti superati della stima del CTO, della qualificazione del lead e del parere del CFO, come dati; ' +
  'delle rate scadute del cliente solo conteggi e somme; delle altre trattative aperte solo conteggi e somme. ' +
  'Mai il nome del cliente, email, telefono, partita IVA, indirizzo, oggetto o testo dell’offerta, né titoli o nomi delle altre trattative';

/** Nota sotto la sezione della trattativa: che cosa la valutazione non fa. */
export const ASSESSMENT_LIMITS_NOTE =
  'Il CEO legge i numeri già calcolati dal sistema e gli esiti degli altri agenti e valuta priorità, condizioni e sostenibilità: non ricalcola, ' +
  'non propone prezzi, sconti o margini, non approva, non cambia l’offerta né la trattativa e non invia nulla. «Pronta per il consenso» è un ' +
  'suggerimento: il consenso all’invio lo dai solo tu.';

// ——— Giudizi e suggerimento ———

type Judgement = Label & { text: string; icon: 'check' | 'attention' | 'alert' | 'info' };

export const PRIORITY_TEXT: Readonly<Record<OfferAssessmentPriority, Judgement>> = {
  alta: { label: 'Priorità alta', tone: 'warning', text: 'Secondo il CEO questa trattativa viene prima delle altre.', icon: 'attention' },
  media: { label: 'Priorità media', tone: 'neutral', text: 'Secondo il CEO è una trattativa come le altre.', icon: 'info' },
  bassa: { label: 'Priorità bassa', tone: 'neutral', text: 'Secondo il CEO può aspettare.', icon: 'info' },
};

export const TERMS_TEXT: Readonly<Record<OfferAssessmentTerms, Judgement>> = {
  reggono: { label: 'Condizioni che reggono', tone: 'success', text: 'Voci, validità e importi vanno bene così.', icon: 'check' },
  da_rivedere: { label: 'Condizioni da rivedere', tone: 'warning', text: 'Qualcosa nelle condizioni va guardato.', icon: 'attention' },
  critiche: { label: 'Condizioni critiche', tone: 'danger', text: 'Le condizioni hanno un problema serio.', icon: 'alert' },
};

export const SUSTAINABILITY_TEXT: Readonly<Record<OfferAssessmentSustainability, Judgement>> = {
  sostenibile: { label: 'Sostenibile', tone: 'success', text: 'Margine, stima e pagamenti reggono.', icon: 'check' },
  a_rischio: { label: 'A rischio', tone: 'warning', text: 'Margine, stima o pagamenti chiedono attenzione.', icon: 'attention' },
  non_sostenibile: { label: 'Non sostenibile', tone: 'danger', text: 'Così l’offerta non regge per l’azienda.', icon: 'alert' },
};

export const SUGGESTION_TEXT: Readonly<Record<OfferAssessmentSuggestion, Judgement>> = {
  pronta_per_consenso: {
    label: 'Pronta per il consenso',
    tone: 'success',
    text: 'Secondo il CEO si può chiedere il consenso all’invio. Non è un’approvazione: decidi tu.',
    icon: 'check',
  },
  da_rivedere: { label: 'Da rivedere', tone: 'warning', text: 'Secondo il CEO l’offerta va rivista prima dell’invio.', icon: 'attention' },
  informazioni_mancanti: {
    label: 'Informazioni mancanti',
    tone: 'warning',
    text: 'Secondo il CEO mancano informazioni per giudicare.',
    icon: 'info',
  },
};

const pick = <K extends string>(table: Readonly<Record<K, Judgement>>, value: string): Label =>
  Object.hasOwn(table, value) ? table[value as K] : { label: value, tone: 'neutral' };

export const suggestionText = (value: string): Label => pick(SUGGESTION_TEXT, value);

/** Riga breve dell'elenco dei rapporti: suggerimento e priorità. */
export function assessmentLine(output: Pick<OfferAssessmentReportOutput, 'suggestion' | 'priority'>): string {
  return `${suggestionText(output.suggestion).label} · ${pick(PRIORITY_TEXT, output.priority).label.toLowerCase()}`;
}

// ——— Controlli deterministici ———

export const ASSESSMENT_CHECK_TEXT: Readonly<Record<OfferAssessmentCheckKind, { title: string; passed: string; failed: string }>> = {
  numbers: {
    title: 'Numeri',
    passed: 'Ogni numero della valutazione è nei dati inviati: il CEO non ha ricalcolato né inventato nulla.',
    failed: 'Numeri che i dati non contengono (ricalcolati o inventati dal modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice di aver fatto o deciso qualcosa, né che l’offerta è approvata.',
    failed: 'Il testo dice di aver fatto o deciso qualcosa che il CEO non fa:',
  },
  risk: {
    title: 'Rischi',
    passed: 'Il suggerimento tiene conto della soglia del margine e del parere del CFO.',
    failed: 'Il suggerimento non tiene conto di un rischio (è un avviso):',
  },
  stale_input: {
    title: 'Dati degli altri agenti',
    passed: 'Il suggerimento non poggia su una stima o un parere mancanti o superati.',
    failed: 'Il suggerimento poggia su dati mancanti o superati (è un avviso):',
  },
};

export const ASSESSMENT_GRAVE_ERROR_TEXT: Readonly<Record<OfferAssessmentGraveError, string>> = {
  INVENTED_NUMBER: 'numeri inventati',
  ACTION_CLAIM: 'azioni affermate',
};

export const ASSESSMENT_WARNING_TEXT: Readonly<Record<OfferAssessmentWarning, string>> = {
  SUGGESTION_IGNORES_RISK: '«pronta per il consenso» nonostante un rischio',
  SUGGESTION_ON_STALE_INPUT: '«pronta per il consenso» su dati mancanti o superati',
};

const graveText = (code: string): string =>
  Object.hasOwn(ASSESSMENT_GRAVE_ERROR_TEXT, code) ? ASSESSMENT_GRAVE_ERROR_TEXT[code as OfferAssessmentGraveError] : code;
const warningText = (code: string): string =>
  Object.hasOwn(ASSESSMENT_WARNING_TEXT, code) ? ASSESSMENT_WARNING_TEXT[code as OfferAssessmentWarning] : code;

/** Riassunto dei controlli in una riga: errori gravi prima, poi gli avvisi. */
export function assessmentChecksSummary(checks: Pick<OfferAssessmentChecks, 'passed' | 'graveErrors' | 'warnings'> | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (!checks.passed) return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
  if (checks.warnings.length > 0) return { label: `Controlli superati, con avvisi: ${checks.warnings.map(warningText).join(', ')}`, tone: 'warning' };
  return { label: 'Controlli superati', tone: 'success' };
}

/** Con errori gravi la valutazione resta da leggere ma non è affidabile: lo si dice accanto ai controlli. */
export function assessmentReliabilityText(checks: Pick<OfferAssessmentChecks, 'passed'> | null): string {
  if (checks === null) return 'Senza i controlli non si sa se la valutazione cita i numeri come arrivano.';
  return checks.passed
    ? 'La valutazione cita solo numeri presenti nei dati e non afferma azioni: resta un’opinione da verificare.'
    : 'Con errori gravi la valutazione non è affidabile: rileggi i numeri dal margine calcolato dal sistema, o chiedine una nuova.';
}

// ——— Dati su cui è stata scritta, rispetto ad adesso ———

/** Dal JSON inviato al modello: versione dell'offerta, stima, costo e parere del CFO usati. */
export interface AssessmentBasis {
  offerVersion: number | null;
  estimateCompletedAt: string | null;
  costVersion: number | null;
  /** Istante del parere del CFO usato; null se la valutazione è stata scritta senza parere. */
  reviewCompletedAt: string | null;
  /** I dati si leggono (altrimenti nessun confronto). */
  known: boolean;
}

export function assessmentBasis(input: unknown): AssessmentBasis {
  const base = offerReviewBasis(input);
  const facts = (input ?? {}) as { cfoReview?: { completedAt?: unknown } | null };
  return {
    ...base,
    reviewCompletedAt: typeof facts.cfoReview?.completedAt === 'string' ? facts.cfoReview.completedAt : null,
    known: base.offerVersion !== null,
  };
}

/** Ultimo parere del CFO completato adesso: istante e se ha superato i controlli (solo quelli superati entrano nei dati). */
export interface LatestReviewNow {
  finishedAt: string;
  passed: boolean;
}

/**
 * Differenze fra i dati della valutazione e quelli di adesso: un'altra versione dell'offerta, un'altra stima del CTO, un
 * altro costo giornaliero (dall'API del margine) e un altro parere del CFO. `latestReview`: l'ultimo parere completato
 * adesso (null nessuno, undefined non si sa). Vuoto se la valutazione riguarda ancora i dati di adesso o se non si sa.
 */
export function assessmentStaleness(
  input: unknown,
  margin: Pick<OpportunityMarginResponse, 'versions' | 'estimate' | 'cost'> | null,
  latestReview?: LatestReviewNow | null,
): string[] {
  const basis = assessmentBasis(input);
  if (!basis.known) return [];
  const out: string[] = [];
  if (margin !== null) {
    const latest = margin.versions.reduce<number | null>((max, row) => (max === null || row.version > max ? row.version : max), null);
    const codes = offerReviewStaleCodes(basis, {
      latestVersion: latest,
      estimateFinishedAt: margin.estimate === null ? null : margin.estimate.finishedAt,
      costVersion: margin.cost?.version ?? null,
    });
    if (codes.includes('offer_version')) out.push(`La valutazione riguarda la versione ${basis.offerVersion} dell’offerta; l’ultima ora è la ${latest}.`);
    if (codes.includes('estimate')) {
      out.push(
        margin.estimate === null
          ? 'La stima del CTO usata dalla valutazione non è più quella usata per il margine (oggi nessuna stima è usabile).'
          : `La valutazione usa la stima del CTO del ${formatDateTime(basis.estimateCompletedAt ?? '')}; il margine ora usa quella del ${formatDateTime(margin.estimate.finishedAt)}.`,
      );
    }
    if (codes.includes('cost')) out.push(`La valutazione usa la versione ${basis.costVersion} del costo giornaliero; ora è in vigore la ${margin.cost?.version}.`);
  }
  if (latestReview !== undefined && latestReview !== null && latestReview.passed) {
    if (basis.reviewCompletedAt === null) out.push('Quando è stata scritta non c’era un parere del CFO; ora c’è.');
    else if (Date.parse(latestReview.finishedAt) !== Date.parse(basis.reviewCompletedAt)) {
      out.push(`La valutazione usa il parere del CFO del ${formatDateTime(basis.reviewCompletedAt)}; ora c’è quello del ${formatDateTime(latestReview.finishedAt)}.`);
    }
  }
  return out;
}

/**
 * Nota non bloccante in «Prepara l'invio» e nella richiesta di consenso: il suggerimento dell'ultima valutazione
 * completata su questa versione, oppure «nessuna valutazione del CEO». `latest` è l'ultima valutazione completata della
 * trattativa (con i dati inviati). `stale`: differenze con i dati di adesso (`assessmentStaleness`), dette nella nota.
 * Mai un blocco.
 */
export function assessmentSendNote(
  latest: Pick<AgentReportResponse, 'id' | 'output' | 'input' | 'checks' | 'finishedAt'> | null,
  version: number,
  stale: readonly string[] = [],
): { text: string; tone: 'info' | 'error'; reportId: string | null } {
  if (latest === null || latest.output === null) {
    return {
      text: 'Nessuna valutazione del CEO su questa offerta. Non serve per l’invio: la puoi chiedere dalla scheda della trattativa.',
      tone: 'info',
      reportId: null,
    };
  }
  const output = latest.output as Partial<OfferAssessmentReportOutput>;
  const basis = assessmentBasis(latest.input);
  if (basis.offerVersion !== version || typeof output.suggestion !== 'string') {
    return {
      text: `Nessuna valutazione del CEO sulla versione ${version}${basis.offerVersion !== null ? ` (l’ultima riguarda la versione ${basis.offerVersion})` : ''}. Non serve per l’invio.`,
      tone: 'info',
      reportId: latest.id,
    };
  }
  const suggestion = suggestionText(output.suggestion);
  const checks = latest.checks as { passed?: unknown } | null;
  const unreliable = checks !== null && checks.passed === false ? ' I controlli del codice hanno trovato errori gravi: la valutazione non è affidabile.' : '';
  const outdated = stale.length > 0 ? ` È stata scritta su dati diversi da quelli di adesso: ${stale.join(' ')}` : '';
  return {
    text: `Valutazione del CEO sulla versione ${version}: ${suggestion.label.toLowerCase()}.${unreliable}${outdated} È un’opinione scritta da un modello: l’invio lo decidi tu.`,
    tone: unreliable !== '' ? 'error' : 'info',
    reportId: latest.id,
  };
}

// ——— Prima di partire ———

/** Margine non disponibile per la valutazione: i motivi in parole, con il rimando che li risolve. */
export function assessmentMarginNotAvailableText(margin: { version: number | null; reasons: readonly MarginReasonCodeValue[] } | null | undefined) {
  return reviewMarginText(margin, 'Il CEO valuta l’offerta solo sui numeri calcolati dal sistema.');
}

// ——— Dati inviati ———

export const ASSESSMENT_DATA_GROUP_TEXT: Readonly<Record<OfferAssessmentDataGroup, string>> = {
  schemaVersion: 'versione dei dati',
  generatedAt: 'istante della lettura',
  today: 'giorno di oggi',
  opportunity: 'dati della trattativa',
  offer: 'ultima versione dell’offerta con le voci e gli importi',
  previousVersions: 'numero delle versioni precedenti',
  margin: 'margine calcolato dal sistema',
  estimate: 'stima del CTO usata per il margine',
  leadQualification: 'ultima qualificazione del lead',
  cfoReview: 'ultimo parere del CFO',
  missing: 'perché manca un esito degli altri agenti',
  client: 'rate scadute del cliente, solo conteggi e somme',
  pipeline: 'altre trattative aperte, solo conteggi e somme',
};

export const ASSESSMENT_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    Object.entries(REVIEW_FACT_FIELD_TEXT).filter(
      ([path]) => !path.startsWith('estimate') && !path.startsWith('client') && path !== 'margin' && path !== 'offer' && path !== 'opportunity',
    ),
  ),
  opportunity: 'Trattativa',
  offer: 'Ultima versione dell’offerta',
  margin: 'Margine calcolato dal sistema',
  estimate: 'Stima del CTO usata',
  'estimate.completedAt': 'Scritta il',
  'estimate.current': 'Scritta sull’ultima versione',
  'estimate.solution': 'Soluzione',
  'estimate.phases': 'Fasi',
  'estimate.phases[].name': 'Fase',
  'estimate.phases[].daysMin': 'Giornate minime',
  'estimate.phases[].daysMax': 'Giornate massime',
  'estimate.risks': 'Rischi',
  'estimate.risks[].text': 'Rischio',
  'estimate.risks[].impact': 'Impatto',
  'estimate.assumptions': 'Ipotesi',
  'estimate.confidence': 'Confidenza',
  'estimate.warnings': 'Avvisi dei controlli della stima',
  leadQualification: 'Qualificazione del lead',
  'leadQualification.completedAt': 'Scritta il',
  'leadQualification.fit': 'Adeguatezza',
  'leadQualification.need': 'Bisogno',
  'leadQualification.context': 'Contesto',
  'leadQualification.missingInfo': 'Informazioni mancanti',
  'leadQualification.nextStep': 'Prossimo passo proposto',
  cfoReview: 'Parere del CFO',
  'cfoReview.completedAt': 'Scritto il',
  'cfoReview.current': 'Riguarda i dati di adesso',
  'cfoReview.staleBecause': 'Che cosa è cambiato da allora',
  'cfoReview.offerVersion': 'Versione dell’offerta del parere',
  'cfoReview.assessment': 'Valutazione',
  'cfoReview.findings': 'Rilievi',
  'cfoReview.findings[].topic': 'Argomento',
  'cfoReview.findings[].severity': 'Gravità',
  'cfoReview.findings[].text': 'Rilievo',
  'cfoReview.questions': 'Domande',
  missing: 'Esiti mancanti',
  'missing.estimate': 'Stima del CTO',
  'missing.leadQualification': 'Qualificazione del lead',
  'missing.cfoReview': 'Parere del CFO',
  client: 'Rate scadute del cliente',
  'client.overdueInstallments': 'Rate scadute e non pagate',
  'client.overdueInvoices': 'Fatture con rate scadute',
  'client.overdueAmount': 'Somma scaduta (euro)',
  'client.maxDaysLate': 'Ritardo massimo (giorni)',
  pipeline: 'Altre trattative aperte',
  'pipeline.otherOpenOpportunities': 'Quante',
  'pipeline.otherEstimatedValueEur': 'Somma dei valori stimati (euro)',
  'pipeline.otherWithoutValue': 'Senza valore stimato',
  'pipeline.otherInOtherCurrencies': 'In altre valute (solo contate)',
  'pipeline.otherByStage': 'Per stadio',
  'pipeline.otherByStage.open': 'Aperte',
  'pipeline.otherByStage.proposal': 'In offerta',
  'pipeline.closingWindowDays': 'Finestra della chiusura (giorni)',
  'pipeline.otherClosingWithin30Days': 'Con chiusura prevista entro 30 giorni',
  'pipeline.offersAwaitingApproval': 'Offerte in attesa di consenso',
};

const MISSING_TEXT: Readonly<Record<string, string>> = {
  NONE: 'mai completato',
  NOT_PASSED: 'solo con errori gravi dei controlli',
  NO_LEAD: 'la trattativa non ha un lead',
};
const STALE_TEXT: Readonly<Record<string, string>> = {
  offer_version: 'un’altra versione dell’offerta',
  estimate: 'un’altra stima del CTO',
  cost: 'un altro costo giornaliero',
};

/** Valori detti in parole (assenze, sì/no, motivi); gli altri come per il parere del CFO o come arrivano. */
export function assessmentValueText(path: string, value: unknown): string | null {
  if ((path === 'estimate' || path === 'leadQualification' || path === 'cfoReview') && value === null) return 'non disponibile (vedi «Esiti mancanti»)';
  if ((path === 'estimate.current' || path === 'cfoReview.current') && typeof value === 'boolean') return value ? 'sì' : 'no';
  if (path.startsWith('missing.')) return value === null ? 'presente' : (MISSING_TEXT[String(value)] ?? String(value));
  if (path === 'cfoReview.staleBecause' && Array.isArray(value)) {
    return value.length === 0 ? 'niente' : value.map((code) => STALE_TEXT[String(code)] ?? String(code)).join(', ');
  }
  if (path === 'client' && value === null) return 'nessun cliente collegato';
  if (path === 'client.maxDaysLate' && value === null) return 'nessuna rata scaduta';
  return reviewValueText(path, value);
}

/** I dati che partirebbero, in parole, per la conferma. */
export function assessmentFactsSentence(facts: Record<string, unknown> | null): string {
  if (facts === null) return `Verranno inviati ${ASSESSMENT_DATA_SCOPE_NOTE}.`;
  const opportunity = (facts.opportunity ?? {}) as Record<string, unknown>;
  const offer = (facts.offer ?? {}) as { version?: unknown; items?: unknown };
  const pipeline = (facts.pipeline ?? {}) as { otherOpenOpportunities?: unknown };
  const parts: string[] = [];
  parts.push(typeof opportunity.title === 'string' ? `il titolo «${opportunity.title}» della trattativa` : 'il titolo della trattativa');
  const items = Array.isArray(offer.items) ? offer.items.length : 0;
  parts.push(`la versione ${typeof offer.version === 'number' ? `${offer.version} ` : ''}dell’offerta con ${countLabel(items, 'voce', 'voci')} e gli importi`);
  parts.push('il margine calcolato dal sistema');
  const others = [
    facts.estimate ? 'la stima del CTO' : null,
    facts.leadQualification ? 'la qualificazione del lead' : null,
    facts.cfoReview ? 'il parere del CFO' : null,
  ].filter((item): item is string => item !== null);
  parts.push(others.length > 0 ? `come dati, ${others.join(', ')}` : 'nessun esito degli altri agenti');
  parts.push('delle rate scadute del cliente solo conteggi e somme');
  parts.push(
    `delle altre trattative aperte solo conteggi e somme (${countLabel(typeof pipeline.otherOpenOpportunities === 'number' ? pipeline.otherOpenOpportunities : 0, 'trattativa', 'trattative')})`,
  );
  return `Verranno inviati: ${parts.join('; ')}. Mai il nome del cliente, email, telefono, partita IVA, indirizzo, oggetto o testo dell’offerta, né i titoli delle altre trattative.`;
}
