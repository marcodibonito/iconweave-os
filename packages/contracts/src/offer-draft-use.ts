import { isOfferDraftOutput, OFFER_DRAFT_TASK, type OfferDraftGraveError, offerDraftQuantityText, parseOfferDraftChecks } from './offer-draft.js';

// Uso della bozza d'offerta del CMO per creare una versione dell'offerta (puntata 82): UNA regola pura, condivisa da
// «Crea la versione dalla bozza» dell'interfaccia e dalla catena commerciale del worker. La bozza si usa solo se è una
// bozza d'offerta della stessa trattativa, completata, con i controlli presenti e superati, e se ogni codice è ancora una
// voce attiva del listino nella valuta dell'offerta, con l'aliquota IVA. Le righe portano solo la voce e la quantità:
// importo, IVA e sconto (0) li prende il codice dal listino quando scrive la versione, mai dalla risposta del modello.

/** La voce del listino che la regola guarda: identificativo, codice, valuta, attiva, aliquota (null = da indicare). */
export interface OfferDraftCatalogItem {
  id: string;
  code: string;
  currency: string;
  active: boolean;
  /** Aliquota IVA (migrazione 0035); null = voce ancora senza aliquota: non entra in un'offerta. */
  vatRate: string | null;
}

/** Il rapporto come lo legge la regola (risposta dell'API o riga del database con la risposta già ricontrollata). */
export interface OfferDraftReportView {
  taskKey: string;
  opportunityId: string | null;
  status: string;
  /** Risposta del modello già ricontrollata (oggetto), oppure null. */
  output: object | null;
  /** Esito dei controlli deterministici salvato con il rapporto (`output_checks`), letto con lo schema. */
  checks: unknown;
}

/** Riga precompilata della versione: la voce del listino e la quantità (testo, punto decimale). */
export interface OfferDraftRow {
  catalogItemId: string;
  quantity: string;
}

/** Perché la bozza non si usa, in codici chiusi (le parole le mette chi la mostra). */
export const OFFER_DRAFT_USE_BLOCKERS = [
  /** Non è una bozza d'offerta del CMO. */
  'NOT_OFFER_DRAFT',
  /** La bozza è di un'altra trattativa. */
  'OTHER_OPPORTUNITY',
  /** La bozza non è completata (o la risposta non è una bozza). */
  'NOT_COMPLETED',
  /** Mancano i controlli sulla risposta. */
  'CHECKS_MISSING',
  /** I controlli hanno trovato errori gravi (`graveErrors`). */
  'CHECKS_FAILED',
  /** Voci non più attive nel listino nella valuta (`codes`). */
  'ITEMS_INACTIVE',
  /** Voci ancora senza aliquota IVA nel listino (`codes`). */
  'ITEMS_WITHOUT_VAT',
] as const;
export type OfferDraftUseBlocker = (typeof OFFER_DRAFT_USE_BLOCKERS)[number];

export type OfferDraftUseCheck =
  | { usable: true; subject: string; body: string; rows: OfferDraftRow[] }
  | {
      usable: false;
      code: OfferDraftUseBlocker;
      /** Errori gravi dei controlli (solo con `CHECKS_FAILED`). */
      graveErrors: OfferDraftGraveError[];
      /** Codici delle voci coinvolte, senza ripetizioni, nell'ordine della bozza (solo con `ITEMS_*`). */
      codes: string[];
    };

const blocked = (code: OfferDraftUseBlocker, extra: { graveErrors?: OfferDraftGraveError[]; codes?: string[] } = {}): OfferDraftUseCheck => ({
  usable: false,
  code,
  graveErrors: extra.graveErrors ?? [],
  codes: extra.codes ?? [],
});

/**
 * La regola: la bozza si può usare per una versione della trattativa `opportunityId` nella valuta `currency`, con il
 * listino `catalog` letto adesso? Pura e deterministica: stesso ingresso, stesso esito.
 */
export function checkOfferDraftUse(
  report: OfferDraftReportView | null,
  opportunityId: string,
  catalog: readonly OfferDraftCatalogItem[],
  currency: string,
): OfferDraftUseCheck {
  if (report === null || report.taskKey !== OFFER_DRAFT_TASK) return blocked('NOT_OFFER_DRAFT');
  if (report.opportunityId !== opportunityId) return blocked('OTHER_OPPORTUNITY');
  if (report.status !== 'completed' || report.output === null || !isOfferDraftOutput(report.output)) return blocked('NOT_COMPLETED');
  const checks = parseOfferDraftChecks(report.checks);
  if (checks === null) return blocked('CHECKS_MISSING');
  if (!checks.passed) return blocked('CHECKS_FAILED', { graveErrors: [...checks.graveErrors] });
  const output = report.output;
  const byCode = new Map(catalog.filter((item) => item.active && item.currency === currency).map((item) => [item.code, item]));
  const missing = [...new Set(output.items.map((item) => item.code).filter((code) => !byCode.has(code)))];
  if (missing.length > 0) return blocked('ITEMS_INACTIVE', { codes: missing });
  // IVA (migrazione 0035): l'aliquota la prende il sistema dalla voce; una voce senza aliquota non entra in un'offerta.
  const withoutVat = [...new Set(output.items.map((item) => item.code).filter((code) => byCode.get(code)?.vatRate === null))];
  if (withoutVat.length > 0) return blocked('ITEMS_WITHOUT_VAT', { codes: withoutVat });
  return {
    usable: true,
    subject: output.subject,
    body: output.body,
    rows: output.items.map((item) => ({ catalogItemId: (byCode.get(item.code) as OfferDraftCatalogItem).id, quantity: offerDraftQuantityText(item.quantity) })),
  };
}
