import { parseWeeklyReviewChecks } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_WEEKLY_BAD,
  DEMO_WEEKLY_DONE,
  DEMO_WEEKLY_FACTS,
  DEMO_WEEKLY_INITIATIVE_ID,
  DEMO_WEEKLY_OUTPUT,
  DEMO_WEEKLY_OUTPUT_BAD,
  DEMO_WEEKLY_PREFLIGHT_EMPTY,
} from '../app/anteprima-stile/weekly-review-preview-data';
import { weeklyReviewMention } from '../lib/weekly-review-labels';
import { ReportFacts, ReportPreflight, ReportText } from './agent-reports';
import { LatestWeeklyReviewView, WeeklyReviewChecksView, WeeklyReviewMentionView, WeeklyReviewText } from './weekly-review';

// La rassegna della ricerca è testo di un modello: si mostra solo come testo semplice, con il titolo e il rimando di ogni
// iniziativa presi dai dati inviati (mai dal modello), i rischi per gravità, le domande, i suggerimenti e i controlli.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';
const NOW = new Date('2026-11-23T09:00:00.000Z');
const hrefs = (html: string): string[] => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1] ?? '');

describe('rassegna della ricerca come testo semplice', () => {
  it('nessun testo del modello diventa markup né collegamento', () => {
    const output = {
      ...DEMO_WEEKLY_OUTPUT,
      summary: HOSTILE,
      initiatives: [
        { ref: HOSTILE.slice(0, 10), progress: HOSTILE, settled: [HOSTILE], openHypotheses: [HOSTILE], risks: [{ kind: 'other' as const, severity: 'grave' as const, text: HOSTILE }] },
      ],
      questions: [HOSTILE],
      suggestions: [{ kind: 'altro' as const, ref: null, text: HOSTILE }],
    };
    const html = renderToStaticMarkup(<WeeklyReviewText output={output} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;');
    // Con i dati inviati, gli unici collegamenti sono le schede delle iniziative, mai indirizzi del modello.
    const withInput = renderToStaticMarkup(<WeeklyReviewText output={{ ...output, initiatives: [{ ...output.initiatives[0]!, ref: 'I1' }] }} input={DEMO_WEEKLY_FACTS} />);
    expect(hrefs(withInput).every((href) => href.startsWith('/iniziative/'))).toBe(true);
    expect(withInput).not.toContain('esempio.invalid/x"');
  });

  it('per iniziativa titolo dai dati con il rimando alla scheda, avanzamento, cose accertate, ipotesi e rischi', () => {
    const html = renderToStaticMarkup(<WeeklyReviewText output={DEMO_WEEKLY_OUTPUT} input={DEMO_WEEKLY_FACTS} />);
    for (const title of ['Sintesi', 'Avanzamento', 'Che cosa si è accertato', 'Ipotesi ancora aperte', 'Rischi', 'Domande per te', 'Suggerimenti']) {
      expect(html).toContain(title);
    }
    expect(html).toContain(`href="/iniziative/${DEMO_WEEKLY_INITIATIVE_ID}"`);
    expect(html).toContain('Assistente per le offerte (demo)');
    expect(html).toContain('Fermarsi');
    expect(html).toContain('Critico');
    expect(html.indexOf('Costo')).toBeLessThan(html.indexOf('Scadenza<'));
    expect(html).toContain('modello');
    expect(html).not.toContain('Controlli del codice');
    const empty = renderToStaticMarkup(<WeeklyReviewText output={{ ...DEMO_WEEKLY_OUTPUT, initiatives: [], questions: [], suggestions: [] }} />);
    expect(empty).toContain('Nessuna domanda.');
    expect(empty).toContain('Nessun suggerimento.');
  });

  it('un riferimento che i dati non hanno resta testo, senza collegamento', () => {
    const html = renderToStaticMarkup(<WeeklyReviewText output={DEMO_WEEKLY_OUTPUT_BAD} input={DEMO_WEEKLY_FACTS} />);
    expect(html).toContain('I7: non è nei dati inviati');
    expect(hrefs(html)).toEqual([`/iniziative/${DEMO_WEEKLY_INITIATIVE_ID}`]);
  });

  it('con il rapporto, i controlli: superati, oppure gli errori gravi e l’avviso in chiaro', () => {
    const good = renderToStaticMarkup(<ReportText output={DEMO_WEEKLY_OUTPUT} report={DEMO_WEEKLY_DONE} />);
    expect(good).toContain('Controlli del codice sulla risposta');
    expect(good).toContain('Controlli superati');
    expect(good).toContain(`/iniziative/${DEMO_WEEKLY_INITIATIVE_ID}`);
    const bad = renderToStaticMarkup(<ReportText output={DEMO_WEEKLY_OUTPUT_BAD} report={DEMO_WEEKLY_BAD} />);
    expect(bad).toContain('Errori gravi');
    expect(bad).toContain('iniziative sconosciute');
    expect(bad).toContain('999');
    expect(bad).toContain('Avviso');
    expect(bad).toContain('non è affidabile');
    expect(renderToStaticMarkup(<WeeklyReviewChecksView checks={null} />)).toContain('Controlli non disponibili');
  });

  it('dati inviati campo per campo; verifica spenta senza iniziative, con il rimando', () => {
    const facts = renderToStaticMarkup(<ReportFacts input={DEMO_WEEKLY_FACTS as unknown as Record<string, unknown>} inputHash={DEMO_WEEKLY_DONE.inputHash} taskKey="rnd.weekly_review" />);
    expect(facts).toContain('Iniziative esaminate');
    expect(facts).toContain('Regola di arresto');
    expect(facts).toContain('In corso (IN_PROGRESS)');
    const preflight = renderToStaticMarkup(<ReportPreflight preflight={DEMO_WEEKLY_PREFLIGHT_EMPTY} />);
    expect(preflight).toContain('Nessuna iniziativa da esaminare');
    expect(preflight).toContain('href="/iniziative"');
  });
});

describe('rassegna della ricerca nelle pagine delle iniziative', () => {
  it('ultima rassegna: sintesi come testo con l’avvertenza, rischi, controlli e rimando; nessuna; in corso; non leggibile', () => {
    const html = renderToStaticMarkup(<LatestWeeklyReviewView latest={{ completed: DEMO_WEEKLY_DONE, pending: null }} now={NOW} />);
    expect(html).toContain('modello');
    expect(html).toContain('Rischi: 1 grave, 1 da guardare');
    expect(html).toContain('Controlli superati');
    expect(html).toContain(`/rapporti/${DEMO_WEEKLY_DONE.id}`);
    expect(html).not.toContain('giorni fa');
    const old = renderToStaticMarkup(<LatestWeeklyReviewView latest={{ completed: DEMO_WEEKLY_DONE, pending: null }} now={new Date('2026-12-10T09:00:00.000Z')} />);
    expect(old).toContain('giorni fa');
    const none = renderToStaticMarkup(<LatestWeeklyReviewView latest={{ completed: null, pending: null }} now={NOW} />);
    expect(none).toContain('Nessuna rassegna ancora');
    expect(none).toContain('/rapporti?scheda=rnd.weekly_review#pianificazione-rnd-weekly_review');
    const pending = renderToStaticMarkup(<LatestWeeklyReviewView latest={{ completed: null, pending: { ...DEMO_WEEKLY_DONE, status: 'queued' } }} now={NOW} />);
    expect(pending).toContain('in coda');
    expect(renderToStaticMarkup(<LatestWeeklyReviewView latest={null} now={NOW} />)).toContain('Non riesco a leggere');
    const hostile = renderToStaticMarkup(
      <LatestWeeklyReviewView latest={{ completed: { ...DEMO_WEEKLY_DONE, output: { ...DEMO_WEEKLY_OUTPUT, summary: HOSTILE } }, pending: null }} now={NOW} />,
    );
    expect(hostile).not.toContain('<script');
    expect(hrefs(hostile).every((href) => href.startsWith('/rapporti/'))).toBe(true);
  });

  it('nella scheda: che cosa dice dell’iniziativa, l’avviso se è vecchia, i controlli, mai collegamenti del modello', () => {
    const mention = weeklyReviewMention(DEMO_WEEKLY_OUTPUT, DEMO_WEEKLY_FACTS, DEMO_WEEKLY_INITIATIVE_ID);
    expect(mention).not.toBeNull();
    if (!mention) return;
    const html = renderToStaticMarkup(<WeeklyReviewMentionView mention={mention} checks={parseWeeklyReviewChecks(DEMO_WEEKLY_DONE.checks)} staleText={null} />);
    expect(html).toContain('modello');
    expect(html).toContain('Suggerimenti su questa iniziativa');
    expect(html).toContain('Il costo massimo è superato');
    expect(html).not.toContain('<a ');
    const stale = renderToStaticMarkup(<WeeklyReviewMentionView mention={{ ...mention, item: null }} checks={null} staleText="La rassegna è di 9 giorni fa" />);
    expect(stale).toContain('9 giorni fa');
    expect(stale).toContain('solo nei suggerimenti');
    expect(stale).toContain('Controlli non disponibili');
  });
});
