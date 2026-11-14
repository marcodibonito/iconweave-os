import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DocumentAmount, NetWithVat } from './amount';

// Importi in pagina: segno e rosso decisi dal tipo del documento, segno meno anche in parole, IVA tra parentesi.
const html = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/[  ]/g, ' ');

describe('importo di un documento', () => {
  it('fattura: solo il testo, senza classe', () => {
    expect(html(<DocumentAmount amount="1220.00" currency="EUR" documentType="invoice" />)).toBe('1.220,00 €');
  });

  it('nota di credito: rosso, segno nascosto ai lettori e scritto «meno»', () => {
    expect(html(<DocumentAmount amount="1220.00" currency="EUR" documentType="credit_note" />)).toBe(
      '<span class="inv-negative"><span aria-hidden="true">−</span><span class="sr-only">meno </span>1.220,00 €</span>',
    );
  });

  it('zero di una nota di credito: nessun segno né rosso', () => {
    expect(html(<DocumentAmount amount="0.00" currency="EUR" documentType="credit_note" />)).toBe('0,00 €');
  });
});

describe('imponibile con l’IVA tra parentesi', () => {
  it('i due valori dell’API, IVA annunciata ai lettori di schermo, parentesi indivisibile', () => {
    expect(html(<NetWithVat net="1000.00" vat="220.00" currency="EUR" />)).toBe(
      '<span class="inv-net">1.000,00 € <span class="inv-vat"><span class="sr-only">IVA </span>(220,00 €)</span></span>',
    );
  });

  it('nessuna sottrazione: imponibile e IVA restano quelli arrivati anche se non tornano con il totale', () => {
    expect(html(<NetWithVat net="90.00" vat="19.80" currency="EUR" />)).toContain('90,00 €');
    expect(html(<NetWithVat net="90.00" vat="19.80" currency="EUR" />)).toContain('(19,80 €)');
  });

  it('nota di credito: entrambi con il segno meno e in rosso', () => {
    const out = html(<NetWithVat net="100.00" vat="22.00" currency="EUR" documentType="credit_note" />);
    expect(out.match(/class="inv-negative"/g)).toHaveLength(2);
    expect(out).toContain('<span class="sr-only">meno </span>100,00 €');
    expect(out).toContain('(<span class="inv-negative"><span aria-hidden="true">−</span><span class="sr-only">meno </span>22,00 €</span>)');
  });
});
