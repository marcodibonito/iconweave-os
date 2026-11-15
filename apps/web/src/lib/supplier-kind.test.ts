import { describe, expect, it } from 'vitest';
import { supplierKindBlockerLinks, supplierKindConfirm } from './supplier-kind';

const ID = '3f0c1a52-6a1e-4c8e-9f3b-2b1d0c9e7a11';

describe('conferma del cambio di tipo', () => {
  it('stesso tipo o valore che non è un tipo ⇒ nessuna conferma', () => {
    expect(supplierKindConfirm('supplier', 'supplier', 'Hosting')).toBeNull();
    expect(supplierKindConfirm('sales_agent', 'sales_agent', 'Luca')).toBeNull();
    for (const value of [null, '', 'agente', 1]) expect(supplierKindConfirm('supplier', value, 'Hosting')).toBeNull();
  });

  it('da fornitore ad agente: testo del verso, con nome, che dice cosa resta', () => {
    const confirm = supplierKindConfirm('supplier', 'sales_agent', 'Hosting Spa');
    expect(confirm).toMatchObject({ title: 'Rendere «Hosting Spa» un agente di vendita?', confirmLabel: 'Rendi agente di vendita' });
    expect(confirm?.message).toMatch(/accordi di provvigione/);
    expect(confirm?.message).toMatch(/abbonamenti acquistati restano/);
  });

  it('da agente a fornitore: avvisa che può essere rifiutato e che nulla si cancella', () => {
    const confirm = supplierKindConfirm('sales_agent', 'supplier', 'Luca Verdi');
    expect(confirm).toMatchObject({ title: 'Riportare «Luca Verdi» a fornitore?', confirmLabel: 'Riporta a fornitore' });
    expect(confirm?.message).toMatch(/rifiutato/);
    expect(confirm?.message).toMatch(/Nulla viene cancellato o scollegato/);
  });
});

describe('rimandi del rifiuto', () => {
  it('uno per ogni impedimento con conteggio positivo, filtrato sull\'agente dove si può', () => {
    const links = supplierKindBlockerLinks(ID, 'SUPPLIER_KIND_IN_USE', {
      agreements: 2,
      commissions: 3,
      payments: 1,
      reviews: 1,
      opportunities: 1,
    });
    expect(links.map((link) => link.href)).toEqual([
      `/provvigioni/accordi?agente=${ID}`,
      `/provvigioni?agente=${ID}`,
      `/provvigioni/pagamenti?agente=${ID}`,
      '/provvigioni/da-esaminare',
      '/crm/trattative',
    ]);
  });

  it('conteggi a zero, altro codice o nessun conteggio ⇒ nessun rimando', () => {
    expect(supplierKindBlockerLinks(ID, 'SUPPLIER_KIND_IN_USE', { agreements: 0, opportunities: 1 }).map((l) => l.href)).toEqual(['/crm/trattative']);
    expect(supplierKindBlockerLinks(ID, 'DUPLICATE', { agreements: 1 })).toEqual([]);
    expect(supplierKindBlockerLinks(ID, 'SUPPLIER_KIND_IN_USE', undefined)).toEqual([]);
  });

  it('l\'identificativo nell\'indirizzo è codificato', () => {
    expect(supplierKindBlockerLinks('a&b=c', 'SUPPLIER_KIND_IN_USE', { agreements: 1 })[0]?.href).toBe('/provvigioni/accordi?agente=a%26b%3Dc');
  });
});
