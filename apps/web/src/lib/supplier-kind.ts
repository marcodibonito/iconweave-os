// Cambio di tipo del fornitore (fornitore ⇄ agente di vendita): testo della conferma secondo il verso e rimandi alle
// pagine dove stanno gli impedimenti quando l'API rifiuta il ritorno a fornitore. La regola la decide l'API
// (`SUPPLIER_KIND_IN_USE` con i conteggi); qui solo parole e indirizzi. Logica pura, provata in supplier-kind.test.ts.
import { SUPPLIER_KIND_IN_USE, type SupplierKind, type SupplierKindBlockers } from '@iconweave/contracts';

export interface KindConfirm {
  title: string;
  message: string;
  confirmLabel: string;
}

/** Spiegazione sotto il campo «Tipo», uguale in inserimento e modifica. */
export const SUPPLIER_KIND_HINT =
  'Un agente di vendita procura clienti in cambio di provvigioni: può avere accordi di provvigione e trattative seguite. Le fatture e gli abbonamenti restano in entrambi i casi.';

const isKind = (value: unknown): value is SupplierKind => value === 'supplier' || value === 'sales_agent';

/**
 * Conferma da chiedere prima di salvare: solo se il tipo scelto è diverso da quello attuale, con il testo del verso.
 * Nessun cambio (o un valore che non è un tipo) ⇒ `null`, e il salvataggio parte senza chiedere nulla.
 */
export function supplierKindConfirm(current: SupplierKind, chosen: unknown, name: string): KindConfirm | null {
  if (!isKind(chosen) || chosen === current) return null;
  if (chosen === 'sales_agent') {
    return {
      title: `Rendere «${name}» un agente di vendita?`,
      message:
        'Potrà avere accordi di provvigione e seguire trattative; la scheda mostrerà le sue provvigioni. Fatture ricevute e abbonamenti acquistati restano. Potrai tornare a fornitore finché non avrà accordi, provvigioni, pagamenti o trattative.',
      confirmLabel: 'Rendi agente di vendita',
    };
  }
  return {
    title: `Riportare «${name}» a fornitore?`,
    message:
      'Un fornitore non ha accordi di provvigione né trattative seguite. Il cambio riesce solo se non ne ha: altrimenti viene rifiutato e ti diciamo che cosa lo impedisce. Nulla viene cancellato o scollegato. Fatture e abbonamenti restano.',
    confirmLabel: 'Riporta a fornitore',
  };
}

export interface BlockerLink {
  href: string;
  label: string;
}

const count = (counts: Readonly<Record<string, number>>, key: keyof SupplierKindBlockers): number => counts[key] ?? 0;

/**
 * Rimandi per il rifiuto `SUPPLIER_KIND_IN_USE`: uno per ogni cosa che resta all'agente, filtrato sull'agente dove la
 * pagina lo sa fare. Altri codici, o nessun conteggio positivo ⇒ nessun rimando.
 */
export function supplierKindBlockerLinks(
  supplierId: string,
  code: string | undefined,
  counts: Readonly<Record<string, number>> | undefined,
): BlockerLink[] {
  if (code !== SUPPLIER_KIND_IN_USE || !counts) return [];
  const agent = encodeURIComponent(supplierId);
  const links: BlockerLink[] = [];
  if (count(counts, 'agreements') > 0) links.push({ href: `/provvigioni/accordi?agente=${agent}`, label: 'Accordi di provvigione dell’agente' });
  if (count(counts, 'commissions') > 0) links.push({ href: `/provvigioni?agente=${agent}`, label: 'Righe di provvigione dell’agente' });
  if (count(counts, 'payments') > 0) links.push({ href: `/provvigioni/pagamenti?agente=${agent}`, label: 'Pagamenti all’agente' });
  if (count(counts, 'reviews') > 0) links.push({ href: '/provvigioni/da-esaminare', label: 'Esami delle note di credito' });
  if (count(counts, 'opportunities') > 0) links.push({ href: '/crm/trattative', label: 'Trattative in CRM (quelle dell’agente sono anche nella sua scheda)' });
  return links;
}
