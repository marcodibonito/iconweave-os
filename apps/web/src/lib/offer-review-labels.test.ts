import { describe, expect, it } from 'vitest';
import {
  DEMO_MARGIN_BELOW,
  DEMO_MARGIN_SUPERSEDED,
  DEMO_REVIEW_DONE,
  DEMO_REVIEW_FACTS,
  DEMO_REVIEW_PREFLIGHT,
  DEMO_REVIEW_PREFLIGHT_BLOCKED,
} from '../app/anteprima-stile/reports-preview-data';
import { blockerFix, outcomeExplanation, REPORT_FILTER_ORDER, reportTask, requestConfirmMessage, shortOutcome } from './agent-report-labels';
import {
  assessmentText,
  marginNotAvailableText,
  reviewBasis,
  reviewChecksSummary,
  reviewFactsSentence,
  reviewLine,
  reviewSendNote,
  reviewStaleness,
  reviewValueText,
  sortReviewFindings,
} from './offer-review-labels';

describe('parere del CFO in parole', () => {
  it('valutazione, rilievi ordinati per gravità, riga breve; valori sconosciuti detti per quello che sono', () => {
    expect(assessmentText('rilievi_gravi')).toMatchObject({ label: 'Rilievi gravi', tone: 'danger' });
    expect(assessmentText('boh')).toEqual({ label: 'boh', tone: 'neutral' });
    const sorted = sortReviewFindings([
      { severity: 'info', n: 1 },
      { severity: 'grave', n: 2 },
      { severity: 'attenzione', n: 3 },
      { severity: 'grave', n: 4 },
    ] as const);
    expect(sorted.map((f) => f.n)).toEqual([2, 4, 3, 1]);
    expect(reviewLine({ assessment: 'rilievi', findings: [{ topic: 'margine', severity: 'info', text: 'x' }] })).toBe('Rilievi · 1 rilievo');
  });

  it('controlli: errori gravi, avvisi, superati, assenti', () => {
    expect(reviewChecksSummary(null)).toMatchObject({ tone: 'neutral' });
    expect(reviewChecksSummary({ passed: false, graveErrors: ['INVENTED_NUMBER'], warnings: [] }).label).toBe('Errori gravi: numeri inventati');
    expect(reviewChecksSummary({ passed: true, graveErrors: [], warnings: ['ASSESSMENT_IGNORES_THRESHOLD'] })).toMatchObject({ tone: 'warning' });
    expect(reviewChecksSummary({ passed: true, graveErrors: [], warnings: [] })).toEqual({ label: 'Controlli superati', tone: 'success' });
  });

  it('dati del parere rispetto ad adesso: stessa versione, stima e costo ⇒ nessun avviso; versione, costo o stima nuovi ⇒ detti', () => {
    expect(reviewBasis(DEMO_REVIEW_FACTS)).toEqual({ offerVersion: 1, estimateCompletedAt: '2026-11-19T11:00:22.000Z', costVersion: 1 });
    expect(reviewBasis(null)).toEqual({ offerVersion: null, estimateCompletedAt: null, costVersion: null });
    expect(reviewStaleness(DEMO_REVIEW_FACTS, DEMO_MARGIN_BELOW)).toEqual([]);
    expect(reviewStaleness(DEMO_REVIEW_FACTS, null)).toEqual([]);
    const stale = reviewStaleness(DEMO_REVIEW_FACTS, DEMO_MARGIN_SUPERSEDED);
    expect(stale).toHaveLength(2);
    expect(stale[0]).toContain('versione 1 dell’offerta; l’ultima ora è la 2');
    expect(stale[1]).toContain('versione 1 del costo giornaliero; ora è in vigore la 2');
    const newerEstimate = { ...DEMO_MARGIN_BELOW, estimate: { ...(DEMO_MARGIN_BELOW.estimate as NonNullable<typeof DEMO_MARGIN_BELOW.estimate>), finishedAt: '2026-11-20T08:00:00.000Z' } };
    expect(reviewStaleness(DEMO_REVIEW_FACTS, newerEstimate)[0]).toContain('il margine ora usa quella del');
    expect(reviewStaleness(DEMO_REVIEW_FACTS, { ...DEMO_MARGIN_BELOW, estimate: null })[0]).toContain('nessuna stima è usabile');
  });

  it('nota in «Prepara l’invio»: parere sulla versione, su un’altra versione, nessuno; mai un blocco', () => {
    const same = reviewSendNote(DEMO_REVIEW_DONE, 1);
    expect(same).toMatchObject({ tone: 'error', reportId: DEMO_REVIEW_DONE.id });
    expect(same.text).toContain('Parere del CFO sulla versione 1: rilievi gravi (3 rilievi).');
    expect(same.text).toContain('l’invio lo decidi tu');
    const other = reviewSendNote(DEMO_REVIEW_DONE, 2);
    expect(other).toMatchObject({ tone: 'info', reportId: DEMO_REVIEW_DONE.id });
    expect(other.text).toContain('Nessun parere del CFO sulla versione 2 (l’ultimo riguarda la versione 1)');
    expect(reviewSendNote(null, 1)).toMatchObject({ tone: 'info', reportId: null });
    expect(reviewSendNote(null, 1).text).toContain('Nessun parere del CFO');
    const bad = reviewSendNote({ ...DEMO_REVIEW_DONE, checks: { passed: false } as unknown as typeof DEMO_REVIEW_DONE.checks }, 1);
    expect(bad.text).toContain('il parere non è affidabile');
  });

  it('margine non disponibile: motivi in parole e rimandi senza doppioni; senza versione', () => {
    const cost = marginNotAvailableText({ version: 1, reasons: ['COST_NOT_SET'] });
    expect(cost.text).toBe('Il margine della versione 1 non si calcola: costo giornaliero non dichiarato. Il CFO dà il parere solo sui numeri calcolati dal sistema.');
    expect(cost.links).toEqual([{ href: '/amministrazione/costo-interno', label: 'Dichiara il costo giornaliero' }]);
    const none = marginNotAvailableText({ version: null, reasons: ['COST_NOT_SET', 'ESTIMATE_MISSING'] });
    expect(none.text).toContain('La trattativa non ha ancora una versione dell’offerta con un margine calcolato');
    expect(none.links.map((link) => link.href)).toEqual(['/amministrazione/costo-interno', '#stima-cto']);
    expect(marginNotAvailableText(undefined).links).toEqual([]);
  });

  it('dati inviati in parole e frase della conferma, mai il nome del cliente', () => {
    expect(reviewValueText('margin.belowThreshold', true)).toBe('sì');
    expect(reviewValueText('client.maxDaysLate', null)).toBe('nessuna rata scaduta');
    expect(reviewValueText('offer.items[].code', null)).toBe('riga scritta a mano');
    expect(reviewValueText('offer.total', '1.00')).toBeNull();
    const sentence = reviewFactsSentence(DEMO_REVIEW_FACTS as unknown as Record<string, unknown>);
    expect(sentence).toContain('il titolo «Gestionale consegne (demo)» della trattativa');
    expect(sentence).toContain('la versione 1 dell’offerta con 2 voci e gli importi');
    expect(sentence).toContain('2 rate scadute');
    expect(sentence).toContain('Mai il nome del cliente');
    expect(reviewFactsSentence(null)).toContain('Verranno inviati titolo');
  });
});

describe('parere del CFO nei rapporti', () => {
  it('compito registrato: agente CFO, filtro di /rapporti, esito breve, esiti e ostacoli con le parole del CFO', () => {
    const task = reportTask('cfo.offer_review');
    expect(task).toMatchObject({ title: 'Parere del CFO su un’offerta', agent: { name: 'CFO', modelHref: '/impostazioni/modelli/cfo' } });
    expect(REPORT_FILTER_ORDER.at(-4)).toBe('cfo.offer_review');
    const item = { taskKey: 'cfo.offer_review', status: 'completed', outcomeCode: null, reportStatus: null, findings: null, model: null } as const;
    expect(shortOutcome(item)).toBe('Parere da leggere');
    expect(outcomeExplanation('MARGIN_NOT_AVAILABLE', null, 'cfo.offer_review')?.title).toBe('Margine non calcolato');
    expect(outcomeExplanation('SUBJECT_CLOSED', null, 'cfo.offer_review')?.text).toContain('il parere non serve più');
    expect(outcomeExplanation('SUBJECT_MISSING', null, 'cfo.offer_review')?.title).toBe('Trattativa non più leggibile');
    const fix = blockerFix('MARGIN_NOT_AVAILABLE', DEMO_REVIEW_PREFLIGHT_BLOCKED);
    expect(fix).toMatchObject({ href: '/amministrazione/costo-interno', linkLabel: 'Dichiara il costo giornaliero' });
    expect(blockerFix('MODEL_NOT_ASSIGNED', DEMO_REVIEW_PREFLIGHT).text).toContain('Il CFO non ha un modello');
  });

  it('conferma: modello, regione, dati del parere in parole, costo massimo', () => {
    const message = requestConfirmMessage(DEMO_REVIEW_PREFLIGHT);
    expect(message).toContain('il margine calcolato dal sistema');
    expect(message).toContain('Mai il nome del cliente');
    expect(message).toContain('Costo massimo');
    expect(message).toContain('il parere');
  });
});
