import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_MANAGEMENT, DEMO_MANAGEMENT_EMPTY, DEMO_VAT_RATES } from '../app/anteprima-stile/management-accounts-preview-data';
import { CategoryVatRateList } from './category-vat-rates';
import { ManagementAccountsPreview } from '../app/anteprima-stile/management-accounts-preview';
import { MANAGEMENT_SECTION_IDS } from '../lib/management-accounts-labels';
import {
  BalancesTable,
  CashTable,
  ComparisonTable,
  CompetenceNotes,
  CompetenceTable,
  CoverageTable,
  ManagementSections,
  OpenPositionsTable,
  SignedAmount,
} from './management-accounts';

// Componenti del bilancio gestionale (puntata 60) resi come testo, con i dati dell'anteprima (inventati).

describe('bilancio gestionale', () => {
  it('negativi in rosso con il meno, letti «meno»', () => {
    const html = renderToStaticMarkup(<SignedAmount value="-15.00" />);
    expect(html).toContain('inv-negative');
    expect(html).toContain('meno ');
    expect(renderToStaticMarkup(<SignedAmount value="15.00" />)).not.toContain('inv-negative');
  });

  it('competenza: dodici mesi e totale in .ui-card-table, rimandi a fatture e spese con mese e categoria', () => {
    const html = renderToStaticMarkup(<CompetenceTable data={DEMO_MANAGEMENT} />);
    expect(html).toContain('ui-card-table');
    expect(html).toContain('data-label="Gennaio"');
    expect(html).toContain('data-label="Totale"');
    expect(html).toContain('href="/fatture?anno=2026&amp;mese=1"');
    expect(html).toContain('href="/spese?anno=2026&amp;mese=1&amp;categoria=Hosting"');
    expect(html).toContain('categoria=da-classificare');
    expect(html).toContain('Da classificare');
    expect(html).toContain('non calcolabile');
  });

  it('note della competenza: imponibile presunto detto con i conteggi, uscite da classificare fuori dai costi', () => {
    const html = renderToStaticMarkup(<CompetenceNotes data={DEMO_MANAGEMENT} />);
    expect(html).toContain('imponibile presunto');
    expect(html).toContain('22%');
    expect(html).toContain('non entra nei costi');
    expect(html).toContain('/spese/categorie');
    expect(html).toContain('USD');
  });

  it('cassa: sette voci, categorie e motivi; rimandi ai movimenti col periodo', () => {
    const html = renderToStaticMarkup(<CashTable data={DEMO_MANAGEMENT} />);
    for (const label of ['Incassi abbinati a fatture emesse', 'Altre entrate', 'Pagamenti abbinati a fatture ricevute', 'Commissioni', 'Non è una spesa', 'Da classificare']) expect(html).toContain(label);
    expect(html).toContain('Prelievo del socio');
    expect(html).toContain('href="/banca/movimenti?dal=2026-01-01&amp;al=2026-01-31"');
    expect(html).toContain('Saldo netto');
  });

  it('copertura e saldi: mesi senza estratto e saldi mancanti detti in parole, mai zero', () => {
    const coverage = renderToStaticMarkup(<CoverageTable data={DEMO_MANAGEMENT} />);
    expect(coverage).toContain('Nessun estratto');
    expect(coverage).toContain('aprile, maggio');
    const balances = renderToStaticMarkup(<BalancesTable data={DEMO_MANAGEMENT} />);
    expect(balances).toContain('nessun estratto con il saldo copre la fine del mese');
    expect(balances).toContain('manca il saldo di PayPal');
    expect(balances).toContain('il mese non è ancora finito');
    expect(balances).toContain('inv-negative');
  });

  it('anno vuoto: nessun conto detto, nessuna tabella dei saldi', () => {
    expect(renderToStaticMarkup(<CoverageTable data={DEMO_MANAGEMENT_EMPTY} />)).toContain('Nessun conto');
    expect(renderToStaticMarkup(<BalancesTable data={DEMO_MANAGEMENT_EMPTY} />)).not.toContain('<table');
  });

  it('crediti, debiti e confronto', () => {
    const open = renderToStaticMarkup(<OpenPositionsTable data={DEMO_MANAGEMENT} />);
    expect(open).toContain('Crediti verso clienti');
    expect(open).toContain('documento senza rate');
    expect(open).toContain('USD a parte');
    const comparison = renderToStaticMarkup(<ComparisonTable data={DEMO_MANAGEMENT} />);
    expect(comparison).toContain('2025');
    expect(comparison).toContain('15,0%');
    expect(comparison).toContain('non calcolabile');
  });

  it('aliquote presunte: in uso, da dove vengono, categoria sparita', () => {
    const html = renderToStaticMarkup(<CategoryVatRateList data={DEMO_VAT_RATES} actionFor={() => async () => undefined} />);
    expect(html).toContain('Indicata da te');
    expect(html).toContain('Presunta (predefinita)');
    expect(html).toContain('0% (senza IVA)');
    expect(html).toContain('non più in Fatture in Cloud');
    expect(html).toContain('id="categoria-');
  });
});

// Sezioni comprimibili (Prompt 2 della puntata 60): sei `<details>` chiusi all'apertura, con titolo e stato in breve nella
// riga chiusa; l'avvertenza «non civilistico» resta fuori dalle schede.
const summaries = (html: string): string[] => [...html.matchAll(/<summary[^>]*>([\s\S]*?)<\/summary>/g)].map((match) => match[1] ?? '');
const detailsTags = (html: string): string[] => [...html.matchAll(/<details[^>]*>/g)].map((match) => match[0]);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/[\u00a0\u202f]|&nbsp;/g, ' ').replace(/\s+/g, ' ');

describe('sezioni comprimibili del bilancio', () => {
  const html = renderToStaticMarkup(<ManagementSections data={DEMO_MANAGEMENT} />);

  it('sei schede, tutte chiuse all’apertura, con l’id che l’ancora apre', () => {
    const tags = detailsTags(html);
    expect(tags).toHaveLength(6);
    for (const tag of tags) expect(tag).not.toMatch(/\sopen=""/);
    for (const id of Object.values(MANAGEMENT_SECTION_IDS)) expect(html).toContain(`id="${id}"`);
  });

  it('nella riga chiusa il titolo e lo stato in breve; «Come leggere questi numeri» senza stato', () => {
    const rows = summaries(html).map(text);
    expect(rows).toHaveLength(6);
    expect(rows[0]).toContain('Competenza 2026');
    expect(rows[0]).toContain('Risultato 43.338,41 €');
    expect(rows[1]).toContain('Saldo netto 38.394,10 €');
    expect(rows[1]).toContain('Estratti incompleti');
    expect(rows[2]).toContain('A fine ottobre 48.205,00 €');
    expect(rows[3]).toContain('Crediti 7.320,00 €, scaduti 2.440,00 €');
    expect(rows[3]).toContain('Debiti 488,00 €, scaduti 0,00 €');
    expect(rows[4]).toContain('Risultato +7.238,41 € (+20,6%) sul 2025');
    expect(rows[5]).toContain('Come leggere questi numeri');
    expect(summaries(html)[5]).not.toContain('ui-collapsible-status');
  });

  it('dentro le schede le tabelle di sempre; l’avvertenza «non civilistico» non è in nessuna scheda', () => {
    expect(html).toContain('Saldo netto');
    expect(html).toContain('Copertura degli estratti');
    expect(html).not.toContain('non civilistico.');
  });

  it('nella demo l’avvertenza sta fuori dalle schede e gli id delle due copie non si ripetono', () => {
    const demo = renderToStaticMarkup(<ManagementAccountsPreview />);
    const disclaimer = demo.indexOf('Bilancio gestionale, non civilistico');
    expect(disclaimer).toBeGreaterThan(-1);
    expect(demo.lastIndexOf('<details', disclaimer)).toBe(-1);
    expect(detailsTags(demo).filter((tag) => /id="bilancio-(demo|vuoto)-/.test(tag))).toHaveLength(12);
    for (const tag of detailsTags(demo)) if (/id="bilancio-/.test(tag)) expect(tag).not.toMatch(/\sopen=""/);
    const ids = [...demo.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(text(demo)).toContain('Nessun conto');
  });
});
