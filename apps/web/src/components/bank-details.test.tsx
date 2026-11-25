import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_DETAILS_FILE_PREVIEW, DEMO_DETAILS_TRANSACTIONS, DEMO_DETAILS_UPLOAD } from '../app/anteprima-stile/bank-preview-data';
import { DEMO_MATCH_PROPOSALS } from '../app/anteprima-stile/payment-match-preview-data';
import { detailsPreview, DETAILS_PREVIEW_LENGTH } from '../lib/bank-labels';
import { importColumns, TransactionDetails, transactionColumns } from './bank';
import { BankPreviewInterpretationView } from './bank-file-preview';
import { MatchMovementView } from './payment-matches';
import { DataTable } from './ui';

// Dettagli dell'operazione nell'interfaccia (puntata 57, prompt 4): accorciati negli elenchi con il testo intero al
// passaggio, interi nella scheda, sempre testo semplice (un markup resta lettere); colonna nell'anteprima solo quando
// c'è; arricchiti nei caricamenti.

const render = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node).replace(/ /g, ' ');

describe('dettagli accorciati alla vista', () => {
  it('corti: interi; lunghi: tagliati a una parola con «…», mai oltre il tetto', () => {
    expect(detailsPreview('SALDO FT 42')).toEqual({ text: 'SALDO FT 42', truncated: false });
    const long = `${'parola '.repeat(40)}fine`;
    const preview = detailsPreview(long);
    expect(preview.truncated).toBe(true);
    expect(preview.text.endsWith('parola…')).toBe(true);
    expect(Array.from(preview.text).length).toBeLessThanOrEqual(DETAILS_PREVIEW_LENGTH + 1);
    // senza spazi utili si taglia al tetto
    expect(detailsPreview('x'.repeat(200)).text).toBe(`${'x'.repeat(DETAILS_PREVIEW_LENGTH)}…`);
    // punti di codice, non unità UTF-16
    expect(detailsPreview('€'.repeat(DETAILS_PREVIEW_LENGTH)).truncated).toBe(false);
  });

  it('nell’elenco: accorciati con il testo intero nel titolo; nella scheda interi; markup come testo', () => {
    const [long, markup, without] = DEMO_DETAILS_TRANSACTIONS;
    const listHtml = render(<TransactionDetails details={long?.details ?? null} />);
    expect(listHtml).toContain(`title="${long?.details}"`);
    expect(listHtml).toContain('…');
    expect(listHtml).toContain('interi nella scheda del movimento');
    const fullHtml = render(<TransactionDetails details={long?.details ?? null} full />);
    expect(fullHtml).toContain(long?.details ?? 'x');
    expect(fullHtml).not.toContain('title=');
    const markupHtml = render(<TransactionDetails details={markup?.details ?? null} />);
    expect(markupHtml).toContain('&lt;b&gt;Fornitore Esempio Spa&lt;/b&gt;');
    expect(markupHtml).not.toContain('<b>');
    expect(render(<TransactionDetails details={without?.details ?? null} />)).toBe('');
  });

  it('tabella dei movimenti: causale breve e dettagli sotto', () => {
    const html = render(<DataTable caption="Movimenti" rows={DEMO_DETAILS_TRANSACTIONS} columns={transactionColumns(false)} rowKey={(row) => row.id} />);
    expect(html).toContain('Bonifico a vostro favore');
    expect(html).toContain('bank-details');
    expect(html).toContain('Addebito SDD &lt;b&gt;');
  });
});

describe('anteprima, caricamenti e riconciliazione', () => {
  it('anteprima: colonna dei dettagli quando c’è', () => {
    const interpretation = DEMO_DETAILS_FILE_PREVIEW.interpretation;
    if (!interpretation?.ok) throw new Error('anteprima dimostrativa');
    const html = render(<BankPreviewInterpretationView interpretation={interpretation} />);
    expect(html).toContain('Dettagli dell’operazione');
    expect(html).toContain('Bonifico a vostro favore disposto da CLIENTE DIMOSTRATIVO SRL');
    const without = render(
      <BankPreviewInterpretationView interpretation={{ ...interpretation, movements: interpretation.movements.map((m) => ({ ...m, details: null })) }} />,
    );
    expect(without).not.toContain('Dettagli dell’operazione');
  });

  it('caricamenti: arricchiti nel conteggio', () => {
    const html = render(<DataTable caption="Caricamenti" rows={DEMO_DETAILS_UPLOAD.imports} columns={importColumns} rowKey={(row) => row.id} />);
    expect(html).toContain('1 nuovo, 2 già presenti, 2 arricchiti');
  });

  it('proposta della riconciliazione: dettagli del movimento senza controparte', () => {
    const proposal = DEMO_MATCH_PROPOSALS.items.find((p) => p.movement.details !== null);
    if (!proposal) throw new Error('proposta dimostrativa con i dettagli');
    const html = render(<MatchMovementView movement={proposal.movement} />);
    expect(html).toContain('Bonifico a vostro favore');
    expect(html).toContain('SALDO FT 38/2026');
  });
});
