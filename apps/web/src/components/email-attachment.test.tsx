import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { attachmentDownloadHref, fileSizeText, isPdfBlocker, proposalPdfPreviewHref } from '../lib/outbound-email-labels';
import { EmailAttachmentFacts, ProposalPdfPreview } from './email-attachment';

// PDF dell'offerta nell'interfaccia (puntata 40): nome come testo semplice, dimensione in parole, impronta intera,
// collegamenti solo verso le route dell'interfaccia; blocchi del PDF in parole.

const ID = '0b9f3a52-6c1d-4e2f-9a7b-1c2d3e4f5a6b';
const OPP = '7d4e2c10-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
const attachment = { filename: 'offerta-2-gestionale.pdf', sizeBytes: 49_357, sha256: 'b'.repeat(64) };
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);

describe('etichette', () => {
  it('dimensione in parole, con i byte esatti', () => {
    expect(fileSizeText(812)).toBe('812 byte');
    expect(fileSizeText(49_357)).toBe('48,2 KB (49.357 byte)');
    expect(fileSizeText(1_572_864)).toBe('1,5 MB (1.572.864 byte)');
    expect(fileSizeText(-1)).toBe('dimensione non nota');
  });

  it('indirizzi delle route e blocchi del PDF', () => {
    expect(attachmentDownloadHref(ID)).toBe(`/posta/inviate/${ID}/allegato`);
    expect(proposalPdfPreviewHref(OPP, ID)).toBe(`/crm/trattative/${OPP}/offerta/${ID}/invio/anteprima-pdf`);
    expect(isPdfBlocker({ code: 'PDF_UNSUPPORTED_CHARACTER' })).toBe(true);
    expect(isPdfBlocker({ code: 'PDF_TOO_LARGE' })).toBe(true);
    expect(isPdfBlocker({ code: 'VALIDITY_EXPIRED' })).toBe(false);
  });
});

describe('allegato di un’email', () => {
  it('nome, dimensione, impronta intera copiabile e il solo collegamento al file', () => {
    const html = renderToStaticMarkup(<EmailAttachmentFacts attachment={attachment} downloadHref={attachmentDownloadHref(ID)} />);
    expect(html).toContain('offerta-2-gestionale.pdf');
    expect(html).toContain('48,2 KB (49.357 byte)');
    expect(html).toContain('b'.repeat(64));
    expect(html).toContain('Scarica il PDF allegato');
    expect(hrefs(html)).toEqual([`/posta/inviate/${ID}/allegato`]);
  });

  it('nome ostile resta testo; senza email nessun collegamento', () => {
    const html = renderToStaticMarkup(
      <EmailAttachmentFacts attachment={{ ...attachment, filename: '<script>alert(1)</script>.pdf' }} downloadHref={null} />,
    );
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
    expect(hrefs(html)).toEqual([]);
  });
});

describe('allegato nell’anteprima dell’invio', () => {
  it('PDF generabile: nome, dimensione e anteprima scaricabile', () => {
    const html = renderToStaticMarkup(
      <ProposalPdfPreview preview={{ attachment, blockers: [] }} previewHref={proposalPdfPreviewHref(OPP, ID)} />,
    );
    expect(html).toContain('Allegato');
    expect(html).toContain('Scarica l’anteprima del PDF');
    expect(hrefs(html)).toEqual([`/crm/trattative/${OPP}/offerta/${ID}/invio/anteprima-pdf`]);
  });

  it('PDF non generabile: il messaggio dell’API in parole con il codice, nessun collegamento', () => {
    const html = renderToStaticMarkup(
      <ProposalPdfPreview
        preview={{
          attachment: null,
          blockers: [
            { code: 'PDF_UNSUPPORTED_CHARACTER', field: 'body', message: 'Carattere «✓» (U+2713) <b>non</b> scrivibile' },
            { code: 'VALIDITY_EXPIRED', field: 'validUntil', message: 'Validità passata' },
          ],
        }}
        previewHref={proposalPdfPreviewHref(OPP, ID)}
      />,
    );
    expect(html).toContain('U+2713');
    expect(html).toContain('&lt;b&gt;');
    expect(html).toContain('PDF_UNSUPPORTED_CHARACTER');
    expect(html).not.toContain('Validità passata');
    expect(hrefs(html)).toEqual([]);
  });
});
