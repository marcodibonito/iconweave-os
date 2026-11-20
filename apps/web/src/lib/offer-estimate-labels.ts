// Stima del CTO su una trattativa vista dall'interfaccia: controlli deterministici sulla risposta, dati inviati al
// modello in parole, giornate scritte all'italiana. La stima è un dato scritto da un modello: il CTO propone soluzione,
// fasi con le giornate minime e massime di una persona, dipendenze, rischi, ipotesi e confidenza; mai importi. Il costo e
// il margine li calcola il codice (`GET /opportunities/{id}/margin`), mai il modello. Logica pura, provata in
// offer-estimate-labels.test.ts.
import {
  OFFER_ESTIMATE_MAX_TOTAL_DAYS,
  OFFER_ESTIMATE_SPREAD_FACTOR,
  OFFER_ESTIMATE_TASK,
  type OfferEstimateCheckKind,
  type OfferEstimateChecks,
  type OfferEstimateConfidence,
  type OfferEstimateDataGroup,
  type OfferEstimateGraveError,
  type OfferEstimateReportOutput,
  type OfferEstimateRiskImpact,
  type OfferEstimateWarning,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel } from './format';

export const ESTIMATE_TASK = OFFER_ESTIMATE_TASK;

/** Che cosa parte verso il modello con la stima, sempre detto con le stesse parole. */
export const ESTIMATE_DATA_SCOPE_NOTE =
  'titolo, stadio e chiusura prevista della trattativa; bisogno, contesto e lacune dell’ultima qualificazione già controllata del lead; ' +
  'oggetto e testo dell’ultima versione dell’offerta ripuliti da importi, indirizzi e telefoni, con le voci senza prezzi. ' +
  'Mai importi, nomi del cliente, email, telefono, partita IVA o indirizzo';

/** Nota sotto la sezione della trattativa: che cosa la stima non fa. */
export const ESTIMATE_LIMITS_NOTE =
  'Il CTO stima solo le giornate di lavoro di una persona, fase per fase: non scrive prezzi, costi, tariffe o margini, non cambia ' +
  'l’offerta né la trattativa e non invia nulla. Il costo e il margine li calcola il sistema dal costo giornaliero che dichiari tu.';

// ——— Giornate ———

/** Giornate come numero (0,5, 2, 12,5) ⇒ testo italiano; per le stringhe dell'API («10.0») lo stesso. */
export function daysText(value: number | string): string {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return String(value);
  const text = Number.isInteger(number) ? String(number) : number.toFixed(1);
  return text.replace('.', ',');
}

/** «da 2 a 3 giornate», «1 giornata». */
export function daysRangeText(min: number | string, max: number | string): string {
  const unit = (value: number | string) => (Number(value) === 1 ? 'giornata' : 'giornate');
  if (Number(min) === Number(max)) return `${daysText(min)} ${unit(max)}`;
  return `da ${daysText(min)} a ${daysText(max)} ${unit(max)}`;
}

/**
 * Somma delle giornate delle fasi, solo per la riga di totale della tabella: in mezze giornate intere (esatta, nessun
 * arrotondamento). Il numero che conta per il costo è quello dell'API.
 */
export function phasesTotal(phases: OfferEstimateReportOutput['phases']): { min: number; max: number } {
  const halves = phases.reduce(
    (sum, phase) => ({ min: sum.min + Math.round(phase.daysMin * 2), max: sum.max + Math.round(phase.daysMax * 2) }),
    { min: 0, max: 0 },
  );
  return { min: halves.min / 2, max: halves.max / 2 };
}

export const CONFIDENCE_TEXT: Readonly<Record<OfferEstimateConfidence, Label>> = {
  alta: { label: 'Confidenza alta', tone: 'success' },
  media: { label: 'Confidenza media', tone: 'warning' },
  bassa: { label: 'Confidenza bassa', tone: 'danger' },
};

export const RISK_IMPACT_TEXT: Readonly<Record<OfferEstimateRiskImpact, Label>> = {
  alto: { label: 'Impatto alto', tone: 'danger' },
  medio: { label: 'Impatto medio', tone: 'warning' },
  basso: { label: 'Impatto basso', tone: 'neutral' },
};

// ——— Controlli deterministici ———

export const ESTIMATE_CHECK_TEXT: Readonly<Record<OfferEstimateCheckKind, { title: string; passed: string; failed: string }>> = {
  amounts: {
    title: 'Importi',
    passed: 'Il testo non scrive importi, prezzi o tariffe.',
    failed: 'Il testo scrive importi (il costo lo calcola il sistema, non il modello):',
  },
  numbers: {
    title: 'Numeri',
    passed: 'Nessun numero che i dati della trattativa non contengono (le giornate delle fasi sono escluse).',
    failed: 'Numeri che i dati non contengono (inventati dal modello):',
  },
  total_days: {
    title: 'Giornate in tutto',
    passed: `La somma dei massimi delle fasi resta entro ${OFFER_ESTIMATE_MAX_TOTAL_DAYS} giornate.`,
    failed: `La somma dei massimi delle fasi supera ${OFFER_ESTIMATE_MAX_TOTAL_DAYS} giornate (stima fuori misura):`,
  },
  spread: {
    title: 'Ampiezza degli intervalli',
    passed: `In ogni fase il massimo resta entro ${OFFER_ESTIMATE_SPREAD_FACTOR} volte il minimo.`,
    failed: `Fasi con il massimo oltre ${OFFER_ESTIMATE_SPREAD_FACTOR} volte il minimo (stima molto incerta, è un avviso):`,
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice di aver fatto qualcosa.',
    failed: 'Il testo dice di aver fatto qualcosa che il CTO non fa:',
  },
  work_phases: {
    title: 'Lavoro stimato',
    passed: 'Il lavoro dell’offerta ha almeno una fase; senza fasi, l’offerta è fatta solo di prodotti già pronti.',
    failed: 'Nessuna fase, ma l’offerta ha voci di lavoro (o non c’è un’offerta): il lavoro non è stimato.',
  },
};

export const ESTIMATE_GRAVE_ERROR_TEXT: Readonly<Record<OfferEstimateGraveError, string>> = {
  AMOUNT_CLAIM: 'importi scritti nel testo',
  INVENTED_NUMBER: 'numeri inventati',
  DAYS_OUT_OF_RANGE: 'giornate fuori misura',
  ACTION_CLAIM: 'azioni affermate',
  WORK_NOT_ESTIMATED: 'lavoro non stimato',
};

export const ESTIMATE_WARNING_TEXT: Readonly<Record<OfferEstimateWarning, string>> = {
  WIDE_RANGE: 'intervalli molto larghi',
};

const graveText = (code: string): string =>
  Object.hasOwn(ESTIMATE_GRAVE_ERROR_TEXT, code) ? ESTIMATE_GRAVE_ERROR_TEXT[code as OfferEstimateGraveError] : code;
export const warningText = (code: string): string =>
  Object.hasOwn(ESTIMATE_WARNING_TEXT, code) ? ESTIMATE_WARNING_TEXT[code as OfferEstimateWarning] : code;

/** Riassunto dei controlli in una riga: errori gravi prima, poi gli avvisi. */
export function estimateChecksSummary(checks: Pick<OfferEstimateChecks, 'passed' | 'graveErrors' | 'warnings'> | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (!checks.passed) return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
  if (checks.warnings.length > 0) return { label: `Controlli superati, con avvisi: ${checks.warnings.map(warningText).join(', ')}`, tone: 'warning' };
  return { label: 'Controlli superati', tone: 'success' };
}

/** Con errori gravi la stima non entra nel margine: lo si dice accanto ai controlli. */
export function estimateUseText(checks: Pick<OfferEstimateChecks, 'passed'> | null): string {
  if (checks === null) return 'Senza i controlli la stima non entra nel calcolo del margine.';
  return checks.passed
    ? 'La stima entra nel calcolo del margine (se è la più recente senza errori gravi).'
    : 'Con errori gravi la stima non entra nel calcolo del margine: il sistema usa l’ultima stima senza errori, se c’è.';
}

/** Stima senza fasi: l'offerta è fatta solo di prodotti, non c'è lavoro da sviluppare. */
export const NO_PHASES_TEXT = 'Nessuna fase: nessun lavoro da sviluppare (solo prodotti già pronti)';

/** Riga breve dell'elenco dei rapporti: giornate e fasi. */
export function estimateLine(output: OfferEstimateReportOutput): string {
  if (output.phases.length === 0) return NO_PHASES_TEXT;
  const total = phasesTotal(output.phases);
  return `${daysRangeText(total.min, total.max)} · ${countLabel(output.phases.length, 'fase', 'fasi')}`;
}

// ——— Dati inviati ———

export const ESTIMATE_DATA_GROUP_TEXT: Readonly<Record<OfferEstimateDataGroup, string>> = {
  schemaVersion: 'versione dei dati',
  generatedAt: 'istante della lettura',
  today: 'giorno di oggi',
  opportunity: 'dati della trattativa (senza importi)',
  qualification: 'bisogno, contesto e lacune della qualificazione del lead',
  offer: 'ultima versione dell’offerta, ripulita e senza prezzi',
  versionsTotal: 'numero delle versioni',
};

export const ESTIMATE_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  schemaVersion: 'Versione dei dati',
  generatedAt: 'Letti il',
  today: 'Oggi (Roma)',
  opportunity: 'Trattativa',
  'opportunity.title': 'Titolo',
  'opportunity.stage': 'Stadio',
  'opportunity.expectedCloseDate': 'Chiusura prevista',
  qualification: 'Ultima qualificazione controllata',
  'qualification.need': 'Bisogno',
  'qualification.context': 'Contesto',
  'qualification.missingInfo': 'Che cosa manca',
  'qualification.completedAt': 'Scritta il',
  offer: 'Ultima versione dell’offerta',
  'offer.version': 'Versione',
  'offer.status': 'Stato',
  'offer.subject': 'Oggetto (ripulito)',
  'offer.body': 'Testo (ripulito)',
  'offer.bodyTruncated': 'Testo troncato',
  'offer.redacted': 'Tolti importi, indirizzi o telefoni',
  'offer.items': 'Voci (senza prezzi, con il tipo)',
  'offer.items[].kind': 'Tipo',
  versionsTotal: 'Versioni in tutto',
};

/** Tipo di una voce come lo riceve il CTO (`unknown` = da indicare nel listino o nella riga). */
export const ITEM_KIND_FACT_TEXT: Readonly<Record<string, string>> = {
  product: 'prodotto già pronto (product)',
  work: 'lavoro da fare (work)',
  unknown: 'non indicato (unknown)',
};

const STAGE_TEXT: Readonly<Record<string, string>> = { open: 'aperta', proposal: 'in offerta' };

/** Valori detti in parole (stadio, assenze, sì/no); gli altri come arrivano. */
export function estimateValueText(path: string, value: unknown): string | null {
  if (path === 'opportunity.stage' && typeof value === 'string') return `${STAGE_TEXT[value] ?? value} (${value})`;
  if (path === 'opportunity.expectedCloseDate' && value === null) return 'non indicata';
  if (path === 'qualification' && value === null) return 'nessuna qualificazione completata e controllata';
  if (path === 'offer' && value === null) return 'nessuna versione dell’offerta';
  if ((path === 'offer.subject' || path === 'offer.body') && value === null) return 'non scritto';
  if (path === 'offer.items[].kind' && typeof value === 'string') return ITEM_KIND_FACT_TEXT[value] ?? value;
  if ((path === 'offer.bodyTruncated' || path === 'offer.redacted') && typeof value === 'boolean') return value ? 'sì' : 'no';
  return null;
}

/** I dati che partirebbero, in parole, per la conferma. */
export function estimateFactsSentence(facts: Record<string, unknown> | null): string {
  if (facts === null) return `Verranno inviati ${ESTIMATE_DATA_SCOPE_NOTE}.`;
  const opportunity = (facts.opportunity ?? {}) as Record<string, unknown>;
  const offer = facts.offer as { version?: unknown; items?: unknown; redacted?: unknown } | null | undefined;
  const parts: string[] = [];
  parts.push(typeof opportunity.title === 'string' ? `il titolo «${opportunity.title}» della trattativa` : 'il titolo della trattativa');
  parts.push(facts.qualification ? 'bisogno, contesto e lacune dell’ultima qualificazione del lead' : 'nessuna qualificazione del lead');
  if (offer) {
    const items = Array.isArray(offer.items) ? offer.items.length : 0;
    parts.push(
      `oggetto e testo della versione ${typeof offer.version === 'number' ? offer.version : ''} dell’offerta${offer.redacted === true ? ' (tolti importi, indirizzi o telefoni)' : ''} e ${countLabel(items, 'voce', 'voci')} senza prezzi`.replace(
        'versione  ',
        'versione ',
      ),
    );
  } else {
    parts.push('nessuna versione dell’offerta');
  }
  return `Verranno inviati: ${parts.join('; ')}. Mai importi, nomi del cliente, email, telefono, partita IVA o indirizzo.`;
}
