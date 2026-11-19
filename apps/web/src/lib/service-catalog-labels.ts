// Listino dei servizi visto dall'interfaccia: unità in parole, scelte dei moduli, stato attiva/non attiva e la
// spiegazione del blocco di una voce già usata in un'offerta. I prezzi li scrive il proprietario; il CMO propone solo
// codici e quantità e gli importi delle righe li copia l'API dalla voce. Logica pura, provata in
// service-catalog-labels.test.ts.
import { SERVICE_UNITS, type ServiceCatalogItemResponse, type ServiceUnit } from '@iconweave/contracts';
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
