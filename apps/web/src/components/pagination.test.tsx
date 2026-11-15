import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { listPagination, readListParams } from '../lib/list-params';
import { Pagination } from './ui';

// Paginazione condivisa da tutti gli elenchi, resa come testo: riga di stato, scelta degli elementi per pagina come
// collegamenti veri con quella attiva segnata, pagine, avviso oltre il tetto.

const render = (query: Record<string, string>, total: number, count: number) =>
  renderToStaticMarkup(<Pagination {...listPagination('/clienti', readListParams(query), total, count)} />);

describe('Pagination', () => {
  it('riga di stato, quattro scelte come collegamenti, la predefinita attiva', () => {
    const html = render({}, 137, 50);
    expect(html).toContain('1–50 di 137');
    expect(html).toContain('pagina 1 di 3');
    expect(html).toContain('<nav class="ui-per-page" aria-label="Elementi per pagina">');
    expect(html).toContain('<span class="ui-per-page-label" aria-hidden="true">Elementi per pagina</span>');
    expect(html).toContain('<a class="ui-segment" href="/clienti?perPagina=25">25<span class="sr-only"> per pagina</span></a>');
    expect(html).toContain('<a class="ui-segment" aria-current="page" href="/clienti">50<span class="sr-only"> per pagina</span></a>');
    expect(html).toContain('<a class="ui-segment" href="/clienti?perPagina=100">100<span class="sr-only"> per pagina</span></a>');
    expect(html).toContain('href="/clienti?perPagina=tutti">Tutti<span class="sr-only"> (al massimo 1.000 per pagina)</span></a>');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain('href="/clienti?pagina=2"');
    expect(html).not.toContain('ui-notice');
  });

  it('con «tutti» e tutto in una pagina: niente pagine successive né avviso', () => {
    const html = render({ perPagina: 'tutti' }, 137, 137);
    expect(html).toContain('1–137 di 137');
    expect(html).not.toContain('pagina 1 di');
    expect(html).toContain('aria-current="page" href="/clienti?perPagina=tutti"');
    expect(html).toContain('aria-disabled="true">Successiva →');
    expect(html).not.toContain('ui-notice');
  });

  it('con «tutti» oltre il tetto: avviso in parole e collegamento alla pagina successiva', () => {
    const html = render({ perPagina: 'tutti' }, 3214, 1000);
    expect(html).toContain('1–1.000 di 3.214');
    expect(html).toContain('Mostrati i primi 1.000 di 3.214');
    expect(html).toContain('usa le pagine per vedere gli altri');
    expect(html).toContain('href="/clienti?perPagina=tutti&amp;pagina=2"');
  });
});
