import type { FinanceLink } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { financeHref, hrefCaveat, readFinanceYear } from './finance-links';

// Traduzione dei rimandi del cruscotto (FinanceLink dell'API) negli indirizzi delle pagine: una prova per ogni elenco,
// più i filtri che la pagina non sa applicare, che vanno detti e mai inventati.

const href = (link: FinanceLink, name?: string) => financeHref(link, name === undefined ? {} : { name });

describe('rimandi del cruscotto', () => {
  it('fatture: verso, stato di pagamento, tipo e anno intero', () => {
    const target = href({ list: 'invoices', query: { direction: 'received', paymentStatus: 'unpaid', documentType: 'credit_note', from: '2026-01-01', to: '2026-12-31' } });
    expect(target.href).toBe('/fatture?verso=received&stato=unpaid&tipo=credit_note&anno=2026');
    expect(target.unapplied).toEqual([]);
    expect(target.added).toEqual([]);
    expect(hrefCaveat(target)).toBeNull();
  });

  it('fatture emesse: il verso predefinito resta fuori dall’indirizzo; un mese intero diventa anno e mese', () => {
    expect(href({ list: 'invoices', query: { direction: 'issued', from: '2024-02-01', to: '2024-02-29' } }).href).toBe('/fatture?anno=2024&mese=2');
  });

  it('fatture: un intervallo qualsiasi porta all’anno di inizio e lo segnala', () => {
    const target = href({ list: 'invoices', query: { direction: 'issued', from: '2026-08-01', to: '2026-10-31' } });
    expect(target.href).toBe('/fatture?anno=2026');
    expect(target.unapplied.map((item) => item.param)).toEqual(['from-to']);
    expect(hrefCaveat(target)).toContain('per anno o per mese');
  });

  it('fatture senza periodo: la pagina mostra l’anno in corso, ed è detto', () => {
    const target = href({ list: 'invoices', query: { direction: 'issued', paymentStatus: 'paid' } });
    expect(target.href).toBe('/fatture?stato=paid');
    expect(target.added).toHaveLength(1);
    expect(hrefCaveat(target)).toContain("l'anno in corso");
  });

  it('fatture di un cliente: la pagina non filtra per cliente; con il nome cerca per nome e lo dice', () => {
    const withName = href({ list: 'invoices', query: { direction: 'issued', clientId: 'c1', from: '2026-01-01', to: '2026-12-31' } }, 'Rossi & Figli');
    expect(withName.href).toBe('/fatture?anno=2026&q=Rossi+%26+Figli');
    expect(withName.unapplied.map((item) => item.param)).toEqual(['clientId']);
    expect(hrefCaveat(withName)).toContain('nomi simili');
    const withoutName = href({ list: 'invoices', query: { direction: 'received', supplierId: 's1' } });
    expect(withoutName.href).toBe('/fatture?verso=received');
    expect(hrefCaveat(withoutName)).toContain('non filtra per fornitore');
  });

  it('riepilogo per mese ⇒ fascia dei mesi di /fatture per l’anno', () => {
    expect(href({ list: 'invoice_monthly_summary', query: { direction: 'issued', year: '2026' } }).href).toBe('/fatture?anno=2026');
    expect(href({ list: 'invoice_monthly_summary', query: { direction: 'received', year: '2025' } }).href).toBe('/fatture?verso=received&anno=2025');
    const out = href({ list: 'invoice_monthly_summary', query: { direction: 'issued', year: '1900' } });
    expect(out.href).toBe('/fatture');
    expect(out.unapplied.map((item) => item.param)).toEqual(['year']);
  });

  it('scadenze: vista, tipo e date; «aperte» è la vista predefinita', () => {
    expect(href({ list: 'deadlines', query: { view: 'overdue', kind: 'invoice_collection' } }).href).toBe('/scadenze?vista=overdue&tipo=invoice_collection');
    expect(href({ list: 'deadlines', query: { view: 'open', kind: 'subscription_renewal', from: '2026-11-14', to: '2026-12-14' } }).href).toBe(
      '/scadenze?tipo=subscription_renewal&dal=2026-11-14&al=2026-12-14',
    );
  });

  it('scadenze «in arrivo»: con la data di inizio sono le aperte dal giorno; senza, lo segnala', () => {
    const upcoming = href({ list: 'deadlines', query: { view: 'upcoming', from: '2026-11-14', to: '2027-02-12' } });
    expect(upcoming.href).toBe('/scadenze?dal=2026-11-14&al=2027-02-12');
    expect(upcoming.unapplied).toEqual([]);
    expect(href({ list: 'deadlines', query: { view: 'upcoming' } }).unapplied.map((item) => item.param)).toEqual(['view']);
    expect(href({ list: 'deadlines', query: { view: 'all' } }).unapplied.map((item) => item.param)).toEqual(['view']);
  });

  it('abbonamenti, F24, provvigioni, trattative e lead', () => {
    expect(href({ list: 'subscriptions', query: { direction: 'purchased', status: 'active' } }).href).toBe('/abbonamenti?verso=purchased&stato=active');
    expect(href({ list: 'subscriptions', query: { direction: 'sold', status: 'active' } }).href).toBe('/abbonamenti?stato=active');
    expect(href({ list: 'tax_payments', query: { status: 'to_pay' } }).href).toBe('/f24?stato=to_pay');
    expect(href({ list: 'tax_payments', query: { status: 'draft', source: 'email' } }).href).toBe('/f24?stato=draft&origine=email');
    expect(href({ list: 'commissions', query: { status: 'payable' } }).href).toBe('/provvigioni?stato=payable');
    expect(href({ list: 'opportunities', query: { stage: 'won' } }).href).toBe('/crm/trattative?fase=won');
    expect(href({ list: 'leads', query: { status: 'new' } }).href).toBe('/crm?stato=new');
  });

  it('provvigioni del cruscotto: agente, maturato in attesa, esami aperti, pagamenti', () => {
    expect(href({ list: 'commissions', query: { supplierId: 'a1b2' } })).toEqual({ href: '/provvigioni?agente=a1b2', unapplied: [], added: [] });
    expect(href({ list: 'commissions', query: { status: 'accrued' } }).href).toBe('/provvigioni?stato=accrued');
    expect(href({ list: 'commissions', query: {} }).href).toBe('/provvigioni');
    expect(href({ list: 'commission_reviews', query: { status: 'open' } })).toEqual({ href: '/provvigioni/da-esaminare', unapplied: [], added: [] });
    expect(href({ list: 'commission_reviews', query: { status: 'reversed' } }).unapplied.map((item) => item.param)).toEqual(['status']);
    expect(href({ list: 'commission_payments', query: {} })).toEqual({ href: '/provvigioni/pagamenti', unapplied: [], added: [] });
  });

  it('valori o parametri sconosciuti: pagina giusta, filtro non applicato e detto', () => {
    const target = href({ list: 'leads', query: { status: 'boh', extra: '1' } });
    expect(target.href).toBe('/crm');
    expect(target.unapplied.map((item) => item.param)).toEqual(['status', 'extra']);
  });

  it('valori dell’API nell’indirizzo sono codificati', () => {
    expect(href({ list: 'deadlines', query: { view: 'overdue', from: '2026-01-01&x=1' } }).href).toBe('/scadenze?vista=overdue');
  });
});

describe('anno del cruscotto dall’indirizzo', () => {
  it('quattro cifre nell’intervallo consultabile, altrimenti null (decide l’API)', () => {
    expect(readFinanceYear({ anno: '2025' })).toBe(2025);
    expect(readFinanceYear({ anno: ['2024', '2023'] })).toBe(2024);
    expect(readFinanceYear({})).toBeNull();
    expect(readFinanceYear({ anno: '25' })).toBeNull();
    expect(readFinanceYear({ anno: '1800' })).toBeNull();
    expect(readFinanceYear({ anno: '2026<script>' })).toBeNull();
  });
});
