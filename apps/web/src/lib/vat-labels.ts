// IVA delle voci e delle righe d'offerta in parole (migrazione 0035): aliquote, natura dell'operazione con l'aliquota 0,
// scelte dei moduli, filtro del listino, avviso delle voci senza aliquota. I calcoli li fa il codice (core e API), mai un
// modello e mai l'interfaccia: qui solo parole. Logica pura, provata in vat-labels.test.ts.
//
// Fonte dei codici e delle descrizioni della natura: Agenzia delle Entrate, «Allegato A — Specifiche tecniche» del
// formato FatturaPA, versione 1.6 (campo 2.2.1.14 <Natura>), valida dal 1° gennaio 2021; i codici generici N2, N3 e N6
// non sono più ammessi. Le descrizioni sono riprese dalla specifica, accorciate dove era solo un rimando di legge.
import { VAT_NATURES, VAT_RATES, type ServiceItemVatFilter, type VatNature, type VatRate } from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel } from './format';

/** Natura dell'operazione in parole (codice della fattura elettronica e descrizione della specifica). */
export const VAT_NATURE_TEXT: Readonly<Record<VatNature, string>> = {
  N1: 'Escluse ex art. 15 del DPR 633/72',
  'N2.1': 'Non soggette ad IVA ai sensi degli artt. da 7 a 7-septies del DPR 633/72',
  'N2.2': 'Non soggette — altri casi',
  'N3.1': 'Non imponibili — esportazioni',
  'N3.2': 'Non imponibili — cessioni intracomunitarie',
  'N3.3': 'Non imponibili — cessioni verso San Marino',
  'N3.4': 'Non imponibili — operazioni assimilate alle cessioni all’esportazione',
  'N3.5': 'Non imponibili — a seguito di dichiarazioni d’intento',
  'N3.6': 'Non imponibili — altre operazioni che non concorrono alla formazione del plafond',
  N4: 'Esenti',
  N5: 'Regime del margine / IVA non esposta in fattura',
  'N6.1': 'Inversione contabile — cessione di rottami e altri materiali di recupero',
  'N6.2': 'Inversione contabile — cessione di oro e argento',
  'N6.3': 'Inversione contabile — subappalto nel settore edile',
  'N6.4': 'Inversione contabile — cessione di fabbricati',
  'N6.5': 'Inversione contabile — cessione di telefoni cellulari',
  'N6.6': 'Inversione contabile — cessione di prodotti elettronici',
  'N6.7': 'Inversione contabile — prestazioni comparto edile e settori connessi',
  'N6.8': 'Inversione contabile — operazioni settore energetico',
  'N6.9': 'Inversione contabile — altri casi',
  N7: 'IVA assolta in altro Stato UE (servizi di telecomunicazione, teleradiodiffusione ed elettronici)',
};

/** Aliquota nelle scelte dei moduli. */
export const VAT_RATE_TEXT: Readonly<Record<VatRate, string>> = {
  '22': '22% — aliquota ordinaria',
  '10': '10% — aliquota ridotta',
  '5': '5% — aliquota ridotta',
  '4': '4% — aliquota minima',
  '0': '0% — operazione senza IVA (indica la natura)',
};

export const VAT_RATE_OPTIONS: ReadonlyArray<{ value: VatRate; label: string }> = VAT_RATES.map((value) => ({ value, label: VAT_RATE_TEXT[value] }));

export const VAT_NATURE_OPTIONS: ReadonlyArray<{ value: VatNature; label: string }> = VAT_NATURES.map((value) => ({
  value,
  label: `${value} — ${VAT_NATURE_TEXT[value]}`,
}));

/** Etichetta di chi non ha ancora l'aliquota (voci nate prima della migrazione 0035). */
export const VAT_MISSING_LABEL: Label = { label: 'Da indicare', tone: 'warning' };

/** Aliquota breve: «22%», «0% · N4»; null ⇒ null. */
export function vatShort(rate: string | null, nature: string | null): string | null {
  if (rate === null) return null;
  return rate === '0' ? `0% · ${nature ?? '?'}` : `${rate}%`;
}

/** Aliquota come etichetta; null ⇒ «Da indicare», evidenziato. */
export function vatLabel(rate: string | null, nature: string | null): Label {
  const short = vatShort(rate, nature);
  return short === null ? VAT_MISSING_LABEL : { label: short, tone: 'neutral' };
}

/** Aliquota per esteso: «IVA 22%», «Operazione senza IVA, natura N4 (Esenti)», «IVA non indicata». */
export function vatLongText(rate: string | null, nature: string | null): string {
  if (rate === null) return 'IVA non indicata';
  if (rate !== '0') return `IVA ${rate}%`;
  const words = nature !== null && Object.hasOwn(VAT_NATURE_TEXT, nature) ? ` (${VAT_NATURE_TEXT[nature as VatNature]})` : '';
  return `Operazione senza IVA, natura ${nature ?? '?'}${words}`;
}

/** Filtro del listino per aliquota. */
export const VAT_FILTER_OPTIONS: ReadonlyArray<{ value: ServiceItemVatFilter; label: string }> = [
  ...VAT_RATES.map((value) => ({ value, label: value === '0' ? 'Senza IVA (0%)' : `IVA ${value}%` })),
  { value: 'missing', label: 'Da indicare' },
];

export const isVatFilter = (value: string | undefined): value is ServiceItemVatFilter =>
  value !== undefined && VAT_FILTER_OPTIONS.some((option) => option.value === value);

/** Messaggio dell'aliquota mancante (lo stesso del 422 dell'API, detto prima di inviare). */
export const VAT_RATE_REQUIRED_MESSAGE = "Indica l'aliquota IVA della voce (22, 10, 5, 4 o 0; con 0 anche la natura dell'operazione).";

/** Spiegazione del campo «Aliquota IVA» nel modulo della voce. */
export const VAT_FIELD_HINT =
  'L’importo della voce è senza IVA: l’IVA la calcola il sistema sull’imponibile di ogni offerta. Con lo 0 indica la natura ' +
  'dell’operazione (codice N… della fattura elettronica). Si può cambiare anche su una voce già usata: le offerte già fatte ' +
  'tengono l’aliquota di allora.';

/** Avviso in cima al listino: voci senza aliquota. */
export function vatMissingNote(count: number): string | null {
  if (count <= 0) return null;
  return (
    `${countLabel(count, 'voce del listino non ha', 'voci del listino non hanno')} ancora l’aliquota IVA. Finché manca, la voce ` +
    'non si può aggiungere a un’offerta e la bozza del CMO che la propone non si può usare.'
  );
}

/** Versione nata prima dell'IVA nelle offerte (righe senza aliquota). */
export const VAT_LEGACY_NOTE = 'IVA non indicata (versione precedente)';
