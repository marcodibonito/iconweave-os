// Listino dei servizi visto dall'interfaccia: unità in parole, scelte dei moduli, stato attiva/non attiva e la
// spiegazione del blocco di una voce già usata in un'offerta. I prezzi li scrive il proprietario; il CMO propone solo
// codici e quantità e gli importi delle righe li copia l'API dalla voce. Logica pura, provata in
// service-catalog-labels.test.ts.
import {
  SERVICE_ITEM_KINDS,
  SERVICE_UNITS,
  type ServiceCatalogItemResponse,
  type ServiceItemKind,
  type ServiceItemKindFilter,
  type ServiceUnit,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel } from './format';

export const CATALOG_BASE = '/crm/listino';
export const serviceItemHref = (id: string): string => `${CATALOG_BASE}/${encodeURIComponent(id)}`;

/** Unità al singolare e al plurale (per «2 ore», «1 forfait»). */
export const UNIT_TEXT: Readonly<Record<ServiceUnit, { one: string; many: string; label: string }>> = {
  forfait: { one: 'forfait', many: 'forfait', label: 'A forfait' },
  ora: { one: 'ora', many: 'ore', label: 'All’ora' },
  giorno: { one: 'giorno', many: 'giorni', label: 'Al giorno' },
  mese: { one: 'mese', many: 'mesi', label: 'Al mese' },
  anno: { one: 'anno', many: 'anni', label: 'All’anno' },
  pezzo: { one: 'pezzo', many: 'pezzi', label: 'Al pezzo' },
};

export const unitLabel = (unit: string): string => (Object.hasOwn(UNIT_TEXT, unit) ? UNIT_TEXT[unit as ServiceUnit].label : unit);

/** Quantità con l'unità: «1,5 ore», «1 forfait». */
export function quantityText(quantity: string, unit: string): string {
  const value = quantity.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
  const words = Object.hasOwn(UNIT_TEXT, unit) ? UNIT_TEXT[unit as ServiceUnit] : { one: unit, many: unit };
  return `${value.replace('.', ',')} ${Number(value) === 1 ? words.one : words.many}`;
}

export const UNIT_OPTIONS: ReadonlyArray<{ value: ServiceUnit; label: string }> = SERVICE_UNITS.map((value) => ({ value, label: UNIT_TEXT[value].label }));

// ——— Tipo della voce: prodotto o lavoro (migrazione 0032) ———

/** Tipo in parole, con la spiegazione breve. */
export const KIND_TEXT: Readonly<Record<ServiceItemKind, { label: string; hint: string }>> = {
  product: { label: 'Prodotto', hint: 'Prodotto, abbonamento, licenza o servizio già pronto: non si sviluppa.' },
  work: { label: 'Lavoro', hint: 'Lavoro da fare: sviluppo, configurazione, formazione…' },
};

/** Etichetta di chi non ha ancora il tipo. */
export const KIND_MISSING_LABEL: Label = { label: 'Da indicare', tone: 'warning' };

/** Tipo in parole come etichetta; null ⇒ «Da indicare», evidenziato. */
export function kindLabel(kind: string | null): Label {
  if (kind === 'product') return { label: KIND_TEXT.product.label, tone: 'neutral' };
  if (kind === 'work') return { label: KIND_TEXT.work.label, tone: 'accent' };
  return KIND_MISSING_LABEL;
}

export const KIND_OPTIONS: ReadonlyArray<{ value: ServiceItemKind; label: string }> = SERVICE_ITEM_KINDS.map((value) => ({
  value,
  label: `${KIND_TEXT[value].label} — ${KIND_TEXT[value].hint}`,
}));

/** Filtro dell'elenco per tipo. */
export const KIND_FILTER_OPTIONS: ReadonlyArray<{ value: ServiceItemKindFilter; label: string }> = [
  { value: 'product', label: 'Prodotti' },
  { value: 'work', label: 'Lavori' },
  { value: 'missing', label: 'Da indicare' },
];

export const isKindFilter = (value: string | undefined): value is ServiceItemKindFilter =>
  value === 'product' || value === 'work' || value === 'missing';

/** Messaggio del tipo mancante (lo stesso del 422 dell'API, detto prima di inviare). */
export const SERVICE_KIND_REQUIRED_MESSAGE =
  'Indica il tipo della voce: prodotto (abbonamento, licenza, servizio già pronto) o lavoro da fare (sviluppo, configurazione, formazione…).';

/** Spiegazione del campo «Tipo» nel modulo della voce. */
export const KIND_FIELD_HINT =
  'Il CTO stima giornate solo per il lavoro e il margine confronta il costo del lavoro con le sole voci di lavoro: un prodotto ' +
  'già pronto non si sviluppa. Si può cambiare anche dopo, anche su una voce già usata.';

/**
 * Tipo di una riga d'offerta come lo dice l'API (`kind`, `kindSource`): della riga, ripreso dalla voce del listino (righe
 * scritte prima della migrazione 0032) o da indicare. `note` dice da dove viene quando non è della riga.
 */
export function proposalItemKindLabel(item: { kind: string | null; kindSource: string | null }): Label & { note: string | null } {
  const base = kindLabel(item.kind);
  if (item.kind === null) return { ...base, note: 'Da indicare nel listino: senza tipo il margine non si calcola.' };
  return { ...base, note: item.kindSource === 'catalog' ? 'Ripreso dal listino di oggi: la riga è nata prima del tipo.' : null };
}

/** Avviso in cima al listino: voci ancora da indicare. */
export function kindMissingNote(count: number): string | null {
  if (count <= 0) return null;
  return (
    `${countLabel(count, 'voce del listino non ha', 'voci del listino non hanno')} ancora il tipo (prodotto o lavoro). Finché manca, ` +
    'il CTO la riceve come «non indicata» e il margine delle offerte che la usano non si calcola.'
  );
}

export const ACTIVE_LABEL: Readonly<Record<'true' | 'false', Label>> = {
  true: { label: 'Attiva', tone: 'success' },
  false: { label: 'Non attiva', tone: 'neutral' },
};

export const activeLabel = (active: boolean): Label => ACTIVE_LABEL[active ? 'true' : 'false'];

/** Una voce già usata in una riga d'offerta: codice, importo, valuta e unità non cambiano. */
export const isLocked = (item: Pick<ServiceCatalogItemResponse, 'usedInProposalItems'>): boolean => item.usedInProposalItems > 0;

/** Spiegazione del blocco, in parole. */
export function lockedNote(item: Pick<ServiceCatalogItemResponse, 'usedInProposalItems'>): string | null {
  if (!isLocked(item)) return null;
  return (
    `La voce è usata in ${countLabel(item.usedInProposalItems, 'riga d’offerta', 'righe d’offerta')}: codice, importo, valuta e unità ` +
    'non cambiano più, così le offerte già fatte restano leggibili. Per un prezzo nuovo disattivala e crea una voce nuova; ' +
    'descrizione, note e stato si possono ancora cambiare (le righe già fatte conservano la descrizione di allora).'
  );
}

/** Nota fissa in cima al listino. */
export const CATALOG_NOTE =
  'I prezzi del listino li scrivi tu. Il CMO, quando prepara una bozza d’offerta, sceglie solo codici e quantità: gli importi delle ' +
  'righe li copia il sistema da qui, mai dal modello. Le voci non si cancellano: si disattivano.';

/** Conferma della disattivazione o riattivazione. */
export function activeConfirm(item: Pick<ServiceCatalogItemResponse, 'code' | 'active'>): { title: string; text: string; label: string } {
  return item.active
    ? {
        title: `Disattivare la voce ${item.code}?`,
        text: 'Non si potrà più aggiungere alle offerte nuove e il CMO non la vedrà più. Le offerte già fatte non cambiano. Si può riattivare.',
        label: 'Disattiva',
      }
    : {
        title: `Riattivare la voce ${item.code}?`,
        text: 'Tornerà disponibile per le offerte nuove e per le bozze del CMO.',
        label: 'Riattiva',
      };
}
