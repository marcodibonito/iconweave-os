// Parere del CFO sull'offerta visto dall'interfaccia: valutazione, rilievi per argomento e gravità, controlli
// deterministici sulla risposta, dati inviati al modello in parole, e il confronto fra i dati su cui il parere è stato
// scritto e quelli di adesso (versione dell'offerta, stima del CTO, costo giornaliero). Il parere è un dato scritto da un
// modello: osserva e segnala, non decide e non approva nulla. I numeri (offerta, costo, margine) li calcola il codice,
// mai il modello né questa pagina. Logica pura, provata in offer-review-labels.test.ts.
import {
  OFFER_REVIEW_TASK,
  type AgentReportResponse,
  type MarginReasonCodeValue,
  type OfferReviewAssessment,
  type OfferReviewCheckKind,
  type OfferReviewChecks,
  type OfferReviewDataGroup,
  type OfferReviewGraveError,
  type OfferReviewReportOutput,
  type OfferReviewSeverity,
  type OfferReviewTopic,
  type OfferReviewWarning,
  type OpportunityMarginResponse,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel, formatDateTime } from './format';
import { INTERNAL_COST_HREF, MARGIN_REASON_TEXT } from './margin-labels';

export const REVIEW_TASK = OFFER_REVIEW_TASK;
export const CFO_MODEL_HREF = '/impostazioni/modelli/cfo';

/** Che cosa parte verso il modello con il parere, sempre detto con le stesse parole. */
export const REVIEW_DATA_SCOPE_NOTE =
  'titolo, stadio, valuta, chiusura prevista e valore stimato della trattativa; l’ultima versione dell’offerta con le voci, i tipi e gli importi; ' +
  'il margine calcolato dal sistema con il costo giornaliero e la soglia; la stima del CTO usata; dei pagamenti del cliente solo conteggi e somme. ' +
  'Mai il nome del cliente, email, telefono, partita IVA, indirizzo, oggetto o testo dell’offerta';

/** Nota sotto la sezione della trattativa: che cosa il parere non fa. */
export const REVIEW_LIMITS_NOTE =
  'Il CFO legge i numeri già calcolati dal sistema e dà un parere su costi, margine, ipotesi e rischi: non ricalcola, non propone prezzi, ' +
  'sconti o margini, non approva, non cambia l’offerta né la trattativa e non invia nulla. Il parere non blocca e non autorizza l’invio.';

// ——— Valutazione e rilievi ———

export const ASSESSMENT_TEXT: Readonly<Record<OfferReviewAssessment, Label & { text: string; icon: 'check' | 'attention' | 'alert' }>> = {
  nessun_rilievo: { label: 'Nessun rilievo', tone: 'success', text: 'Secondo il CFO non c’è niente da segnalare.', icon: 'check' },
  rilievi: { label: 'Rilievi', tone: 'warning', text: 'Secondo il CFO qualcosa va guardato.', icon: 'attention' },
  rilievi_gravi: { label: 'Rilievi gravi', tone: 'danger', text: 'Secondo il CFO c’è almeno un problema serio.', icon: 'alert' },
};

export const assessmentText = (value: string): Label =>
  Object.hasOwn(ASSESSMENT_TEXT, value) ? ASSESSMENT_TEXT[value as OfferReviewAssessment] : { label: value, tone: 'neutral' };

export const TOPIC_TEXT: Readonly<Record<OfferReviewTopic, string>> = {
  margine: 'Margine',
  stima: 'Stima del CTO',
  ipotesi: 'Ipotesi',
  lavoro_non_coperto: 'Lavoro non coperto',
  prodotti: 'Prodotti',
  pagamenti_cliente: 'Pagamenti del cliente',
  validita: 'Validità dell’offerta',
  altro: 'Altro',
};

export const REVIEW_SEVERITY_TEXT: Readonly<Record<OfferReviewSeverity, Label & { icon: 'info' | 'attention' | 'alert' }>> = {
  grave: { label: 'Grave', tone: 'danger', icon: 'alert' },
  attenzione: { label: 'Attenzione', tone: 'warning', icon: 'attention' },
  info: { label: 'Informazione', tone: 'neutral', icon: 'info' },
};

/** Ordine dei rilievi: prima i più gravi, a parità nell'ordine del parere. */
export const REVIEW_SEVERITY_ORDER: readonly OfferReviewSeverity[] = ['grave', 'attenzione', 'info'];

export function sortReviewFindings<T extends { severity: OfferReviewSeverity }>(findings: readonly T[]): T[] {
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => REVIEW_SEVERITY_ORDER.indexOf(a.finding.severity) - REVIEW_SEVERITY_ORDER.indexOf(b.finding.severity) || a.index - b.index)
    .map(({ finding }) => finding);
}

/** Riga breve dell'elenco dei rapporti: valutazione e rilievi. */
export function reviewLine(output: Pick<OfferReviewReportOutput, 'assessment' | 'findings'>): string {
  return `${assessmentText(output.assessment).label} · ${countLabel(output.findings.length, 'rilievo', 'rilievi')}`;
}

// ——— Controlli deterministici ———

export const REVIEW_CHECK_TEXT: Readonly<Record<OfferReviewCheckKind, { title: string; passed: string; failed: string }>> = {
  numbers: {
    title: 'Numeri',
    passed: 'Ogni numero del parere è nei dati inviati: il CFO non ha ricalcolato né inventato nulla.',
    failed: 'Numeri che i dati non contengono (ricalcolati o inventati dal modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice di aver fatto o deciso qualcosa.',
    failed: 'Il testo dice di aver fatto o deciso qualcosa che il CFO non fa:',
  },
  threshold: {
    title: 'Soglia del margine',
    passed: 'La valutazione tiene conto della soglia del margine.',
    failed: 'La valutazione non tiene conto della soglia (è un avviso):',
  },
};

export const REVIEW_GRAVE_ERROR_TEXT: Readonly<Record<OfferReviewGraveError, string>> = {
  INVENTED_NUMBER: 'numeri inventati',
  ACTION_CLAIM: 'azioni affermate',
};

export const REVIEW_WARNING_TEXT: Readonly<Record<OfferReviewWarning, string>> = {
  ASSESSMENT_IGNORES_THRESHOLD: '«nessun rilievo» con il margine sotto la soglia',
};

const graveText = (code: string): string =>
  Object.hasOwn(REVIEW_GRAVE_ERROR_TEXT, code) ? REVIEW_GRAVE_ERROR_TEXT[code as OfferReviewGraveError] : code;
const warningText = (code: string): string => (Object.hasOwn(REVIEW_WARNING_TEXT, code) ? REVIEW_WARNING_TEXT[code as OfferReviewWarning] : code);

/** Riassunto dei controlli in una riga: errori gravi prima, poi gli avvisi. */
export function reviewChecksSummary(checks: Pick<OfferReviewChecks, 'passed' | 'graveErrors' | 'warnings'> | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (!checks.passed) return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
  if (checks.warnings.length > 0) return { label: `Controlli superati, con avvisi: ${checks.warnings.map(warningText).join(', ')}`, tone: 'warning' };
  return { label: 'Controlli superati', tone: 'success' };
}

/** Con errori gravi il parere resta da leggere ma non è affidabile: lo si dice accanto ai controlli. */
export function reviewReliabilityText(checks: Pick<OfferReviewChecks, 'passed'> | null): string {
  if (checks === null) return 'Senza i controlli non si sa se il parere cita i numeri come arrivano.';
  return checks.passed
    ? 'Il parere cita solo numeri presenti nei dati e non afferma azioni: resta un’opinione da verificare.'
    : 'Con errori gravi il parere non è affidabile: rileggi i numeri dal margine calcolato dal sistema, o chiedi un nuovo parere.';
}

// ——— Dati su cui è stato scritto, rispetto ad adesso ———

/** Dal JSON inviato al modello: versione dell'offerta, istante della stima e versione del costo usati. */
export interface ReviewBasis {
  offerVersion: number | null;
  estimateCompletedAt: string | null;
  costVersion: number | null;
}

export function reviewBasis(input: unknown): ReviewBasis {
  const facts = (input ?? {}) as { offer?: { version?: unknown } | null; estimate?: { completedAt?: unknown } | null; margin?: { costVersion?: unknown } | null };
  return {
    offerVersion: typeof facts.offer?.version === 'number' ? facts.offer.version : null,
    estimateCompletedAt: typeof facts.estimate?.completedAt === 'string' ? facts.estimate.completedAt : null,
    costVersion: typeof facts.margin?.costVersion === 'number' ? facts.margin.costVersion : null,
  };
}

/**
 * Differenze fra i dati del parere e quelli di adesso (dall'API del margine): un'altra versione dell'offerta, un'altra
 * stima del CTO, un altro costo giornaliero. Vuoto se il parere riguarda ancora i dati di adesso o se non si sa.
 */
export function reviewStaleness(
  input: unknown,
  margin: Pick<OpportunityMarginResponse, 'versions' | 'estimate' | 'cost'> | null,
): string[] {
  if (margin === null) return [];
  const basis = reviewBasis(input);
  const out: string[] = [];
  const latest = margin.versions.reduce<number | null>((max, row) => (max === null || row.version > max ? row.version : max), null);
  if (basis.offerVersion !== null && latest !== null && latest !== basis.offerVersion) {
    out.push(`Il parere riguarda la versione ${basis.offerVersion} dell’offerta; l’ultima ora è la ${latest}.`);
  }
  if (basis.estimateCompletedAt !== null) {
    if (margin.estimate === null) out.push('La stima del CTO usata dal parere non è più quella usata per il margine (oggi nessuna stima è usabile).');
    else if (Date.parse(margin.estimate.finishedAt) !== Date.parse(basis.estimateCompletedAt)) {
      out.push(`Il parere usa la stima del CTO del ${formatDateTime(basis.estimateCompletedAt)}; il margine ora usa quella del ${formatDateTime(margin.estimate.finishedAt)}.`);
    }
  }
  if (basis.costVersion !== null && margin.cost !== null && margin.cost.version !== basis.costVersion) {
    out.push(`Il parere usa la versione ${basis.costVersion} del costo giornaliero; ora è in vigore la ${margin.cost.version}.`);
  }
  return out;
}

/**
 * Nota non bloccante in «Prepara l'invio»: la valutazione dell'ultimo parere completato su questa versione, oppure
 * «nessun parere del CFO». `latest` è l'ultimo parere completato della trattativa (con i dati inviati). Mai un blocco:
 * rilievi gravi ⇒ tono d'errore, il resto informativo.
 */
export function reviewSendNote(
  latest: Pick<AgentReportResponse, 'id' | 'output' | 'input' | 'checks' | 'finishedAt'> | null,
  version: number,
): { text: string; tone: 'info' | 'error'; reportId: string | null } {
  if (latest === null || latest.output === null) {
    return { text: `Nessun parere del CFO su questa offerta. Non serve per l’invio: lo puoi chiedere dalla scheda della trattativa.`, tone: 'info', reportId: null };
  }
  const output = latest.output as Partial<OfferReviewReportOutput>;
  const basis = reviewBasis(latest.input);
  if (basis.offerVersion !== version || typeof output.assessment !== 'string') {
    return {
      text: `Nessun parere del CFO sulla versione ${version}${basis.offerVersion !== null ? ` (l’ultimo riguarda la versione ${basis.offerVersion})` : ''}. Non serve per l’invio.`,
      tone: 'info',
      reportId: latest.id,
    };
  }
  const assessment = assessmentText(output.assessment);
  const checks = latest.checks as { passed?: unknown } | null;
  const unreliable = checks !== null && checks.passed === false ? ' I controlli del codice hanno trovato errori gravi: il parere non è affidabile.' : '';
  const findings = Array.isArray(output.findings) ? ` (${countLabel(output.findings.length, 'rilievo', 'rilievi')})` : '';
  return {
    text: `Parere del CFO sulla versione ${version}: ${assessment.label.toLowerCase()}${findings}.${unreliable} È un’opinione scritta da un modello: l’invio lo decidi tu.`,
    tone: output.assessment === 'rilievi_gravi' ? 'error' : 'info',
    reportId: latest.id,
  };
}

// ——— Prima di partire ———

/** Margine non disponibile per il parere: i motivi in parole, con il rimando che li risolve. */
export function marginNotAvailableText(margin: { version: number | null; reasons: readonly MarginReasonCodeValue[] } | null | undefined): {
  text: string;
  links: { href: string; label: string }[];
} {
  const reasons = margin?.reasons ?? [];
  const intro =
    margin?.version === null || margin === undefined || margin === null
      ? 'La trattativa non ha ancora una versione dell’offerta con un margine calcolato'
      : `Il margine della versione ${margin.version} non si calcola`;
  const titles = reasons.map((code) => (Object.hasOwn(MARGIN_REASON_TEXT, code) ? MARGIN_REASON_TEXT[code].title.toLowerCase() : code));
  const links: { href: string; label: string }[] = [];
  for (const code of reasons) {
    const reason = Object.hasOwn(MARGIN_REASON_TEXT, code) ? MARGIN_REASON_TEXT[code] : null;
    if (reason?.href && reason.linkLabel && !links.some((link) => link.href === reason.href)) links.push({ href: reason.href, label: reason.linkLabel });
  }
  if (reasons.includes('ESTIMATE_MISSING') || reasons.includes('ESTIMATE_HAS_ERRORS')) links.push({ href: '#stima-cto', label: 'Chiedi una stima al CTO' });
  return {
    text: `${intro}${titles.length > 0 ? `: ${titles.join(', ')}` : ''}. Il CFO dà il parere solo sui numeri calcolati dal sistema.`,
    links,
  };
}

export { INTERNAL_COST_HREF };

// ——— Dati inviati ———

export const REVIEW_DATA_GROUP_TEXT: Readonly<Record<OfferReviewDataGroup, string>> = {
  schemaVersion: 'versione dei dati',
  generatedAt: 'istante della lettura',
  today: 'giorno di oggi',
  opportunity: 'dati della trattativa',
  offer: 'ultima versione dell’offerta con le voci e gli importi',
  previousVersions: 'numero delle versioni precedenti',
  margin: 'margine calcolato dal sistema',
  estimate: 'stima del CTO usata per il margine',
  client: 'pagamenti del cliente, solo conteggi e somme',
};

export const REVIEW_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  schemaVersion: 'Versione dei dati',
  generatedAt: 'Letti il',
  today: 'Oggi (Roma)',
  opportunity: 'Trattativa',
  'opportunity.title': 'Titolo',
  'opportunity.stage': 'Stadio',
  'opportunity.currency': 'Valuta',
  'opportunity.expectedCloseDate': 'Chiusura prevista',
  'opportunity.estimatedValue': 'Valore stimato',
  offer: 'Ultima versione dell’offerta',
  'offer.version': 'Versione',
  'offer.status': 'Stato',
  'offer.total': 'Imponibile (totale senza IVA)',
  'offer.vatAmount': 'IVA',
  'offer.grossAmount': 'Totale con l’IVA',
  'offer.currency': 'Valuta',
  'offer.validUntil': 'Valida fino al',
  'offer.items': 'Voci',
  'offer.items[].code': 'Codice',
  'offer.items[].description': 'Descrizione',
  'offer.items[].kind': 'Tipo',
  'offer.items[].quantity': 'Quantità',
  'offer.items[].unit': 'Unità',
  'offer.items[].unitAmount': 'Importo unitario',
  'offer.items[].lineAmount': 'Importo di riga prima dello sconto',
  'offer.items[].discountPercent': 'Sconto (%)',
  'offer.items[].lineNetAmount': 'Imponibile di riga',
  'offer.items[].vatRate': 'Aliquota IVA (%)',
  'offer.items[].vatNature': 'Natura dell’operazione',
  previousVersions: 'Versioni precedenti',
  margin: 'Margine calcolato dal sistema',
  'margin.basis': 'Base del margine',
  'margin.workTotal': 'Totale del lavoro',
  'margin.productTotal': 'Totale dei prodotti',
  'margin.daysMin': 'Giornate minime',
  'margin.daysMax': 'Giornate massime',
  'margin.costMin': 'Costo minimo',
  'margin.costMax': 'Costo massimo',
  'margin.marginMin': 'Margine nel caso peggiore',
  'margin.marginMax': 'Margine nel caso migliore',
  'margin.marginMinPercent': 'Margine minimo (%)',
  'margin.marginMaxPercent': 'Margine massimo (%)',
  'margin.thresholdPercent': 'Soglia (%)',
  'margin.belowThreshold': 'Sotto la soglia',
  'margin.dailyCost': 'Costo giornaliero',
  'margin.costVersion': 'Versione del costo giornaliero',
  estimate: 'Stima del CTO usata',
  'estimate.completedAt': 'Scritta il',
  'estimate.solution': 'Soluzione',
  'estimate.phases': 'Fasi',
  'estimate.phases[].name': 'Fase',
  'estimate.phases[].daysMin': 'Giornate minime',
  'estimate.phases[].daysMax': 'Giornate massime',
  'estimate.dependencies': 'Dipendenze',
  'estimate.risks': 'Rischi',
  'estimate.risks[].text': 'Rischio',
  'estimate.risks[].impact': 'Impatto',
  'estimate.assumptions': 'Ipotesi',
  'estimate.confidence': 'Confidenza',
  'estimate.warnings': 'Avvisi dei controlli della stima',
  client: 'Pagamenti del cliente',
  'client.overdueInstallments': 'Rate scadute e non pagate',
  'client.overdueInvoices': 'Fatture con rate scadute',
  'client.overdueAmount': 'Somma scaduta (euro)',
  'client.maxDaysLate': 'Ritardo massimo (giorni)',
  'client.invoicesLast12Months': 'Fatture emesse negli ultimi 12 mesi',
};

const STAGE_TEXT: Readonly<Record<string, string>> = { open: 'aperta', proposal: 'in offerta' };
const KIND_TEXT: Readonly<Record<string, string>> = {
  product: 'prodotto già pronto (product)',
  work: 'lavoro (work)',
  unknown: 'non indicato (unknown)',
};
const BASIS_TEXT: Readonly<Record<string, string>> = {
  work_items: 'sulle sole righe di lavoro (work_items)',
  version_total: 'sul totale di una versione senza righe (version_total)',
};

/** Valori detti in parole (stadio, tipo, base, assenze, sì/no); gli altri come arrivano. */
export function reviewValueText(path: string, value: unknown): string | null {
  if (path === 'opportunity.stage' && typeof value === 'string') return `${STAGE_TEXT[value] ?? value} (${value})`;
  if ((path === 'opportunity.expectedCloseDate' || path === 'offer.validUntil') && value === null) return 'non indicata';
  if (path === 'opportunity.estimatedValue' && value === null) return 'non indicato';
  if (path === 'offer.items[].code' && value === null) return 'riga scritta a mano';
  if ((path === 'offer.vatAmount' || path === 'offer.grossAmount') && value === null) return 'IVA non indicata (versione precedente)';
  if (path === 'offer.items[].vatRate' && value === null) return 'non indicata (versione precedente)';
  if (path === 'offer.items[].vatNature' && value === null) return 'nessuna (solo con l’aliquota 0)';
  if (path === 'offer.items[].kind' && typeof value === 'string') return KIND_TEXT[value] ?? value;
  if (path === 'margin.basis' && typeof value === 'string') return BASIS_TEXT[value] ?? value;
  if ((path === 'margin.workTotal' || path === 'margin.productTotal') && value === null) return 'versione senza righe';
  if ((path === 'margin.marginMinPercent' || path === 'margin.marginMaxPercent') && value === null) return 'non calcolabile (base zero o negativa)';
  if (path === 'margin.belowThreshold' && typeof value === 'boolean') return value ? 'sì' : 'no';
  if (path === 'client' && value === null) return 'nessun cliente collegato';
  if (path === 'client.maxDaysLate' && value === null) return 'nessuna rata scaduta';
  return null;
}

/** I dati che partirebbero, in parole, per la conferma. */
export function reviewFactsSentence(facts: Record<string, unknown> | null): string {
  if (facts === null) return `Verranno inviati ${REVIEW_DATA_SCOPE_NOTE}.`;
  const opportunity = (facts.opportunity ?? {}) as Record<string, unknown>;
  const offer = (facts.offer ?? {}) as { version?: unknown; items?: unknown };
  const client = facts.client as { overdueInstallments?: unknown } | null | undefined;
  const parts: string[] = [];
  parts.push(typeof opportunity.title === 'string' ? `il titolo «${opportunity.title}» della trattativa` : 'il titolo della trattativa');
  const items = Array.isArray(offer.items) ? offer.items.length : 0;
  parts.push(`la versione ${typeof offer.version === 'number' ? `${offer.version} ` : ''}dell’offerta con ${countLabel(items, 'voce', 'voci')} e gli importi`);
  parts.push('il margine calcolato dal sistema con il costo giornaliero e la soglia');
  parts.push('la stima del CTO usata per il margine');
  parts.push(
    client
      ? `dei pagamenti del cliente solo conteggi e somme (${countLabel(typeof client.overdueInstallments === 'number' ? client.overdueInstallments : 0, 'rata scaduta', 'rate scadute')})`
      : 'nessun dato sui pagamenti del cliente',
  );
  return `Verranno inviati: ${parts.join('; ')}. Mai il nome del cliente, email, telefono, partita IVA, indirizzo, oggetto o testo dell’offerta.`;
}
