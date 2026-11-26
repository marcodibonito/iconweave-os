import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InvoicePreview } from './invoice-preview';

// Demo dello stato «Stornata» in /anteprima-stile, resa come testo: filtro, stato neutro, dovuto e residuo a zero.

describe('demo delle fatture stornate', () => {
  it('filtro con «Stornate», righe «Stornata» distinte da «Da incassare», nota sullo storno', () => {
    const html = renderToStaticMarkup(<InvoicePreview />).replace(/[  ]|&nbsp;/g, ' ');
    expect(html).toContain('Fatture stornate (demo)');
    expect(html).toContain('>Stornate<');
    expect(html.match(/>Stornata</g)).toHaveLength(1);
    expect(html).toContain('Nota di credito · stornata');
    expect(html.match(/>Da incassare</g)?.length).toBe(3); // filtro + due righe da incassare
    expect(html).toContain('dovuto e residuo valgono zero');
  });
});
