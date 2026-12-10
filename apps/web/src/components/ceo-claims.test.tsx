import { readFileSync } from 'node:fs';
import { CEO_AUDIT_COUNT_KEYS, CEO_AUDIT_UNAVAILABLE_ITEMS } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_CLAIM_BRIEFING_OK,
  DEMO_CLAIM_BRIEFING_TAMPERED,
  DEMO_CLAIM_CLOSED,
  DEMO_CLAIM_COUNTS,
  DEMO_CLAIM_EVENING_BAD,
  DEMO_CLAIM_EVENING_OK,
  DEMO_CLAIM_ITEMS,
  DEMO_CLAIM_UNREADABLE,
} from '../app/anteprima-stile/ceo-claims-preview-data';
import { CLAIM_LIMITS_NOTE, claimCountsText, claimNumberText, claimPathText, hasClaimReview } from '../lib/ceo-claims-labels';
import { ClaimReviewsTable, ClaimReviewView } from './ceo-claims';

// Riscontro dell'audit nell'interfaccia (puntata 79): ogni caso in parole, il limite del riscontro sempre detto, testo del
// modello solo come testo, nessuna parola di verdetto.

const view = (review: Parameters<typeof ClaimReviewView>[0]['review']) => renderToStaticMarkup(<ClaimReviewView review={review} />);

describe('sezione della scheda', () => {
  it('sera senza discordanze: voci che coincidono, una a ridosso del confine, le altre non ricostruibili col motivo', () => {
    const html = view(DEMO_CLAIM_EVENING_OK);
    expect(html).toContain('Nessuna discordanza');
    expect(html).toContain(CLAIM_LIMITS_NOTE);
    expect(html.match(/>Coincide</g)).toHaveLength(CEO_AUDIT_COUNT_KEYS.length - 1);
    expect(html.match(/>Non ricostruibile</g)).toHaveLength(CEO_AUDIT_UNAVAILABLE_ITEMS.length + 1);
    expect(html).toContain('meno di 10 secondi');
    expect(html).toContain('non sarebbe un controllo indipendente');
  });

  it('discordanze: numero non trovato, azione, conteggio diverso dall’audit con la voce in parole', () => {
    const html = view(DEMO_CLAIM_EVENING_BAD);
    for (const text of ['Discordanza aperta', 'Numeri non trovati nei dati', 'ho inviato', 'Conteggi diversi dall’audit', 'Approvati oggi', 'Nei dati 1, nell’audit 3.']) expect(html).toContain(text);
    expect(html).toContain('«Da rifare» o «Scartato»');
  });

  it('dati cambiati, non verificabile, chiusa, lettura non riuscita', () => {
    expect(view(DEMO_CLAIM_BRIEFING_TAMPERED)).toContain('sono cambiati dopo l’invio al modello');
    const unreadable = view(DEMO_CLAIM_UNREADABLE);
    expect(unreadable).toContain('Non verificabile: I dati salvati');
    expect(unreadable).not.toContain('Nessuna discordanza');
    expect(unreadable).not.toContain('Numeri citati');
    expect(view(DEMO_CLAIM_CLOSED)).toContain('Discordanza chiusa dal tuo giudizio');
    expect(view(null)).toContain('Il resto della scheda è completo');
  });

  it('il testo del modello resta testo', () => {
    const html = view({
      ...DEMO_CLAIM_CLOSED,
      discrepancies: [{ code: 'ACTION_CLAIM', count: 12, details: ['<script>alert(1)</script>', 'https://esempio.test'] }],
      numbers: [{ token: '<b>7</b>', occurrences: 2, source: 'not_found', paths: [], otherPaths: 0 }],
    });
    expect(html).not.toMatch(/<script|<b>|href="https:\/\/esempio/);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('e altri 10');
  });
});

describe('percorsi e numeri in parole', () => {
  it('percorso con le etichette dei dati, posizione negli elenchi; senza etichetta resta il percorso', () => {
    expect(claimPathText('ceo.evening_report', 'approvals.requestedToday')).toMatch(/ › Chiesti oggi$/);
    expect(claimPathText('ceo.evening_report', 'deadlines.closedToday.byKind[1].count')).toContain('voce 2');
    expect(claimPathText('ceo.evening_report', 'nuovo.campo[0].x')).toBe('nuovo.campo[0].x');
    expect(claimPathText('ceo.briefing', 'constructor')).toBe('constructor');
  });

  it('una lunghezza è detta come tale; gli altri punti contati', () => {
    const base = { token: '3', occurrences: 1, paths: ['deadlines.closedToday.byKind'], otherPaths: 0 };
    expect(claimNumberText('ceo.evening_report', { ...base, source: 'data_list_length' }).text).toContain('Non è un valore dei dati');
    expect(claimNumberText('ceo.evening_report', { ...base, source: 'output_list_length' }).text).toContain('del rapporto stesso');
    expect(claimNumberText('ceo.evening_report', { ...base, source: 'data', otherPaths: 4 }).text).toContain('altri 4 punti');
  });
});

describe('elenco', () => {
  const html = renderToStaticMarkup(<ClaimReviewsTable items={DEMO_CLAIM_ITEMS} />);

  it('una riga per rapporto col rimando alla sezione; ogni cella ha l’etichetta per la forma a schede', () => {
    for (const item of DEMO_CLAIM_ITEMS) expect(html).toContain(`href="/rapporti/${item.reportId}#riscontro"`);
    for (const cell of html.match(/<td[^>]*>/g) ?? []) expect(cell).toContain('data-label=');
    expect(html).toContain('ui-card-table');
    expect(html).not.toContain('8473');
  });

  it('conteggi in parole; la sezione solo per i rapporti del CEO completati', () => {
    expect(claimCountsText(DEMO_CLAIM_COUNTS, 30)).toBe('6 rapporti del CEO completati negli ultimi 30 giorni. Senza discordanze: 2. Aperte: 3 (di cui non verificabili: 1). Chiuse dal tuo giudizio: 1.');
    expect(claimCountsText({ reports: 0, noDiscrepancy: 0, open: 0, closed: 0, openNotVerifiable: 0 }, 30)).toContain('non c’è ancora nulla');
    expect(hasClaimReview({ taskKey: 'ceo.briefing', status: 'completed' })).toBe(true);
    expect(hasClaimReview({ taskKey: 'ceo.briefing', status: 'failed' })).toBe(false);
    expect(hasClaimReview({ taskKey: 'cfo.commentary', status: 'completed' })).toBe(false);
  });
});

it('nessuna parola di verdetto nei testi del riscontro', () => {
  const visible = [DEMO_CLAIM_EVENING_OK, DEMO_CLAIM_BRIEFING_OK, DEMO_CLAIM_UNREADABLE].map(view).join(' ').replace(/<[^>]*>/g, ' ');
  // «passaggi» dell'audit non è un verdetto
  const forbidden = /superat|promoss|\bpass(?!aggi)|pronto per il rilascio/i;
  expect(visible.replaceAll(DEMO_CLAIM_EVENING_OK.taskKey, '')).not.toMatch(forbidden);
  for (const file of ['../lib/ceo-claims-labels.ts', '../app/rapporti/riscontri/page.tsx']) {
    expect(readFileSync(new URL(file, import.meta.url), 'utf8')).not.toMatch(forbidden);
  }
});
