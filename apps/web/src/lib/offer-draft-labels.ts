// Bozza d'offerta del CMO vista dall'interfaccia: controlli deterministici sulla risposta, dati inviati al modello in
// parole, e la regola che decide se la bozza si può usare per creare una versione dell'offerta. La bozza è un dato
// scritto da un modello: il CMO propone solo oggetto, testo, codici del listino e quantità; gli importi li mette il codice
// dal listino (mai dal modello) e la versione la crea solo il clic del proprietario. Logica pura, provata in
// offer-draft-labels.test.ts.
import {
  type AgentReportResponse,
  isOfferDraftOutput,
  OFFER_DRAFT_ITEMS_PLACEHOLDER,
  OFFER_DRAFT_TASK,
  type OfferDraftCheckKind,
  type OfferDraftChecks,
  type OfferDraftDataGroup,
  type OfferDraftGraveError,
  type OfferDraftReportOutput,
  offerDraftQuantityText,
  parseOfferDraftChecks,
  type ServiceItemKind,
  type VatNature,
  type VatRate,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel } from './format';
import { ITEM_KIND_FACT_TEXT } from './offer-estimate-labels';

export const OFFER_TASK = OFFER_DRAFT_TASK;
export const CATALOG_HREF = '/crm/listino';

/**
 * Aiuto sotto il testo della versione: dove va l'elenco delle voci nella email (regola di `placeProposalBlock` in
 * `@iconweave/core`, ripetuta qui in parole; l'anteprima dell'invio resta quella dell'API).
 */
export const PROPOSAL_BODY_HINT =
  `Nella email l’elenco delle voci, il totale e la validità vanno al posto di ${OFFER_DRAFT_ITEMS_PLACEHOLDER}, scritto una volta su una riga sua ` +
  '(per esempio prima dei saluti). Senza segnaposto vanno prima dell’ultimo paragrafo se è una chiusura breve ' +
  '(al più 3 righe e 120 caratteri, con almeno due paragrafi), altrimenti in fondo.';
export const opportunityHref = (id: string): string => `/crm/trattative/${encodeURIComponent(id)}`;

/** Modulo della nuova versione dell'offerta; con la bozza (`?bozza=`) la pagina rilegge il rapporto e lo ricontrolla. */
export const newProposalHref = (opportunityId: string, reportId?: string): string =>
  `${opportunityHref(opportunityId)}/offerta/nuova${reportId ? `?bozza=${encodeURIComponent(reportId)}` : ''}`;

/** Che cosa parte verso il modello con la bozza d'offerta, sempre detto con le stesse parole. */
export const OFFER_DATA_SCOPE_NOTE =
  'titolo, stadio, valore stimato, valuta e chiusura prevista della trattativa; la ragione sociale del cliente solo se è un’azienda; ' +
  'la fonte del lead e la sua ultima qualificazione già controllata; numero, stato, importo e codici delle versioni precedenti; ' +
  'il listino attivo nella valuta della trattativa. Mai email, telefono, PEC, partita IVA, codice fiscale o indirizzo';

/** Nota sotto la sezione della trattativa: che cosa la bozza non fa. */
export const OFFER_DRAFT_LIMITS_NOTE =
  'Il CMO propone oggetto, testo, voci del listino e quantità: non scrive prezzi, sconti, totali o condizioni, non crea versioni, ' +
  'non cambia la trattativa e non invia nulla. Gli importi li prende il sistema dal listino quando crei tu la versione.';

// ——— Controlli deterministici ———

export const OFFER_CHECK_TEXT: Readonly<Record<OfferDraftCheckKind, { title: string; passed: string; failed: string }>> = {
  codes: {
    title: 'Voci del listino',
    passed: 'Ogni voce proposta è nel listino inviato.',
    failed: 'Codici che non sono nel listino inviato (inventati dal modello):',
  },
  numbers: {
    title: 'Numeri',
    passed: 'Nessun numero che i dati della trattativa non contengono.',
    failed: 'Numeri che i dati non contengono (inventati dal modello):',
  },
  discounts: {
    title: 'Sconti e gratuità',
    passed: 'Il testo non parla di sconti, omaggi o promozioni.',
    failed: 'Il testo parla di sconti, omaggi o promozioni (li decidi solo tu):',
  },
  totals: {
    title: 'Totali',
    passed: 'Il testo non scrive totali: li calcola il sistema dal listino.',
    failed: 'Il testo scrive un totale (lo calcola il sistema, non il modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice di aver fatto qualcosa.',
    failed: 'Il testo dice di aver fatto qualcosa che il CMO non fa:',
  },
};

export const OFFER_GRAVE_ERROR_TEXT: Readonly<Record<OfferDraftGraveError, string>> = {
  UNKNOWN_CODE: 'voci fuori listino',
  INVENTED_NUMBER: 'numeri inventati',
  DISCOUNT_TERMS: 'sconti o gratuità',
  TOTAL_CLAIM: 'totali scritti nel testo',
  ACTION_CLAIM: 'azioni affermate',
};

const graveText = (code: string): string =>
  Object.hasOwn(OFFER_GRAVE_ERROR_TEXT, code) ? OFFER_GRAVE_ERROR_TEXT[code as OfferDraftGraveError] : code;

/** Riassunto dei controlli in una riga. */
export function offerChecksSummary(checks: (Pick<OfferDraftChecks, 'passed'> & { graveErrors: readonly string[] }) | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (checks.passed) return { label: 'Controlli superati', tone: 'success' };
  return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
}

/** Riga breve dell'elenco dei rapporti: oggetto e numero di voci. */
export function offerDraftLine(output: OfferDraftReportOutput): string {
  return `${output.subject} · ${countLabel(output.items.length, 'voce', 'voci')}`;
}

// ——— Uso della bozza ———

/** Voce del listino come la legge la pagina della nuova versione (dall'API, mai dal rapporto). */
export interface CatalogChoice {
  id: string;
  code: string;
  description: string;
  unit: string;
  unitAmount: string;
  currency: string;
  active: boolean;
  /** Prodotto o lavoro (migrazione 0032); null = voce vecchia ancora «da indicare». */
  kind: ServiceItemKind | null;
  /** Aliquota IVA e natura (migrazione 0035); null = voce vecchia ancora senza aliquota: non entra nelle offerte. */
  vatRate: VatRate | null;
  vatNature: VatNature | null;
}

/** Riga precompilata: la voce del listino e la quantità; l'importo lo prende il sistema dalla voce. */
export interface PrefilledRow {
  catalogItemId: string;
  quantity: string;
}

export type OfferDraftUse =
  | { usable: true; subject: string; body: string; rows: PrefilledRow[] }
  | { usable: false; reason: string };

type DraftReport = Pick<AgentReportResponse, 'taskKey' | 'opportunityId' | 'status' | 'output' | 'checks'>;

/**
 * La bozza si può usare solo se: è una bozza d'offerta, della stessa trattativa, completata, con i controlli presenti e
 * superati, e ogni codice è ancora una voce attiva del listino nella valuta dell'offerta. Le righe portano solo la voce
 * e la quantità: l'importo lo prende il sistema dal listino, mai dalla risposta del modello. Altrimenti il motivo.
 */
export function offerDraftUse(report: DraftReport | null, opportunityId: string, catalog: readonly CatalogChoice[], currency: string): OfferDraftUse {
  if (report === null || report.taskKey !== OFFER_TASK) return { usable: false, reason: 'Non è una bozza d’offerta del CMO.' };
  if (report.opportunityId !== opportunityId) return { usable: false, reason: 'La bozza è di un’altra trattativa.' };
  if (report.status !== 'completed' || report.output === null || !isOfferDraftOutput(report.output)) {
    return { usable: false, reason: 'La bozza non è completata.' };
  }
  const checks = parseOfferDraftChecks(report.checks);
  if (checks === null) return { usable: false, reason: 'Mancano i controlli sulla risposta: la bozza non si usa.' };
  if (!checks.passed) {
    return {
      usable: false,
      reason: `I controlli hanno trovato errori gravi (${checks.graveErrors.map(graveText).join(', ')}): la bozza non si usa. Scrivi l’offerta da te.`,
    };
  }
  const byCode = new Map(catalog.filter((item) => item.active && item.currency === currency).map((item) => [item.code, item]));
  const missing = [...new Set(report.output.items.map((item) => item.code).filter((code) => !byCode.has(code)))];
  if (missing.length > 0) {
    return {
      usable: false,
      reason: `${missing.length === 1 ? 'La voce' : 'Le voci'} ${missing.join(', ')} non ${missing.length === 1 ? 'è più attiva' : 'sono più attive'} nel listino in ${currency}: la bozza non si usa. Chiedi una nuova bozza o scrivi l’offerta da te.`,
    };
  }
  // IVA (migrazione 0035): l'aliquota la prende il sistema dalla voce; una voce senza aliquota non entra in un'offerta.
  const withoutVat = [...new Set(report.output.items.map((item) => item.code).filter((code) => byCode.get(code)?.vatRate === null))];
  if (withoutVat.length > 0) {
    return {
      usable: false,
      reason: `${withoutVat.length === 1 ? 'La voce' : 'Le voci'} ${withoutVat.join(', ')} non ${withoutVat.length === 1 ? 'ha' : 'hanno'} ancora l’aliquota IVA nel listino: indicala nel listino, poi usa la bozza.`,
    };
  }
  return {
    usable: true,
    subject: report.output.subject,
    body: report.output.body,
    rows: report.output.items.map((item) => ({ catalogItemId: (byCode.get(item.code) as CatalogChoice).id, quantity: offerDraftQuantityText(item.quantity) })),
  };
}

/** «Crea la versione dalla bozza» nella sezione: si può offrire solo se completata e con i controlli superati. */
export function offerDraftOffer(report: DraftReport | null, opportunityId: string): { usable: true } | { usable: false; reason: string } {
  if (report === null || report.taskKey !== OFFER_TASK || report.opportunityId !== opportunityId) return { usable: false, reason: 'Non è una bozza di questa trattativa.' };
  if (report.status !== 'completed' || report.output === null || !isOfferDraftOutput(report.output)) return { usable: false, reason: 'La bozza non è completata.' };
  const checks = parseOfferDraftChecks(report.checks);
  if (checks === null) return { usable: false, reason: 'Mancano i controlli sulla risposta: la bozza non si usa.' };
  if (!checks.passed) return { usable: false, reason: `I controlli hanno trovato errori gravi (${checks.graveErrors.map(graveText).join(', ')}): la bozza non si usa.` };
  return { usable: true };
}

// ——— Dati inviati ———

export const OFFER_DATA_GROUP_TEXT: Readonly<Record<OfferDraftDataGroup, string>> = {
  schemaVersion: 'versione dei dati',
  generatedAt: 'istante della lettura',
  today: 'giorno di oggi',
  opportunity: 'dati della trattativa',
  counterparty: 'cliente (solo la ragione sociale di un’azienda)',
  lead: 'fonte e qualificazione del lead',
  previousVersions: 'versioni precedenti (numero, stato, importo, codici)',
  previousVersionsTotal: 'numero delle versioni',
  catalog: 'listino attivo nella valuta della trattativa',
};

export const OFFER_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  schemaVersion: 'Versione dei dati',
  generatedAt: 'Letti il',
  today: 'Oggi (Roma)',
  opportunity: 'Trattativa',
  'opportunity.title': 'Titolo',
  'opportunity.stage': 'Stadio',
  'opportunity.estimatedValue': 'Valore stimato',
  'opportunity.currency': 'Valuta',
  'opportunity.expectedCloseDate': 'Chiusura prevista',
  counterparty: 'Cliente',
  'counterparty.clientKind': 'Tipo di cliente',
  'counterparty.companyName': 'Ragione sociale',
  'counterparty.personNameWithheld': 'Nome della persona non inviato',
  lead: 'Lead d’origine',
  'lead.source': 'Fonte',
  'lead.qualification': 'Ultima qualificazione controllata',
  'lead.qualification.fit': 'Adeguatezza',
  'lead.qualification.need': 'Bisogno',
  'lead.qualification.context': 'Contesto',
  'lead.qualification.missingInfo': 'Che cosa manca',
  'lead.qualification.completedAt': 'Scritta il',
  previousVersions: 'Versioni precedenti',
  previousVersionsTotal: 'Versioni in tutto',
  catalog: 'Listino',
  'catalog.currency': 'Valuta',
  'catalog.items': 'Voci',
  'catalog.items[].kind': 'Tipo',
};

const STAGE_TEXT: Readonly<Record<string, string>> = { open: 'aperta', proposal: 'in offerta' };
const CLIENT_KIND_TEXT: Readonly<Record<string, string>> = { company: 'azienda', person: 'persona fisica' };

/** Valori detti in parole (stadio, tipo di cliente, assenze); gli altri come arrivano. */
export function offerValueText(path: string, value: unknown): string | null {
  if (path === 'opportunity.stage' && typeof value === 'string') return `${STAGE_TEXT[value] ?? value} (${value})`;
  if (path === 'counterparty.clientKind' && typeof value === 'string') return `${CLIENT_KIND_TEXT[value] ?? value} (${value})`;
  if (path === 'counterparty.companyName' && value === null) return 'non inviata';
  if (path === 'lead' && value === null) return 'la trattativa non viene da un lead';
  if (path === 'lead.qualification' && value === null) return 'nessuna qualificazione completata e controllata';
  if (path === 'opportunity.estimatedValue' && value === null) return 'non indicato';
  if (path === 'catalog.items[].kind' && typeof value === 'string') return ITEM_KIND_FACT_TEXT[value] ?? value;
  return null;
}

/** I dati che partirebbero, in parole, per la conferma. */
export function offerFactsSentence(facts: Record<string, unknown> | null): string {
  if (facts === null) return `Verranno inviati ${OFFER_DATA_SCOPE_NOTE}.`;
  const opportunity = (facts.opportunity ?? {}) as Record<string, unknown>;
  const counterparty = (facts.counterparty ?? {}) as Record<string, unknown>;
  const catalog = (facts.catalog ?? {}) as { items?: unknown; currency?: unknown };
  const parts: string[] = [];
  parts.push(typeof opportunity.title === 'string' ? `il titolo «${opportunity.title}» della trattativa` : 'il titolo della trattativa');
  parts.push(
    typeof counterparty.companyName === 'string'
      ? `la ragione sociale «${counterparty.companyName}»`
      : counterparty.personNameWithheld === true
        ? 'nessun nome del cliente (è una persona fisica)'
        : 'nessuna ragione sociale',
  );
  const lead = facts.lead as { qualification?: unknown } | null | undefined;
  parts.push(lead ? (lead.qualification ? 'fonte e ultima qualificazione del lead' : 'la fonte del lead') : 'nessun lead');
  const versions = typeof facts.previousVersionsTotal === 'number' ? facts.previousVersionsTotal : 0;
  parts.push(versions > 0 ? `${countLabel(versions, 'versione precedente', 'versioni precedenti')} (stato, importo, codici)` : 'nessuna versione precedente');
  const items = Array.isArray(catalog.items) ? catalog.items.length : 0;
  parts.push(`${countLabel(items, 'voce', 'voci')} del listino in ${typeof catalog.currency === 'string' ? catalog.currency : 'valuta della trattativa'}`);
  return `Verranno inviati: ${parts.join('; ')}. Mai email, telefono, PEC, partita IVA, codice fiscale o indirizzo.`;
}
