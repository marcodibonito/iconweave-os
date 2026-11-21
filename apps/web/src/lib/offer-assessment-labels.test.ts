import { describe, expect, it } from 'vitest';
import {
  DEMO_ASSESSMENT_BAD,
  DEMO_ASSESSMENT_PREFLIGHT,
  DEMO_ASSESSMENT_PREFLIGHT_BLOCKED,
  DEMO_ASSESSMENT_READY,
  DEMO_MARGIN_BELOW,
  DEMO_MARGIN_SUPERSEDED,
} from '../app/anteprima-stile/reports-preview-data';
import { blockerFix, outcomeExplanation, REPORT_FILTER_ORDER, reportTask, requestConfirmMessage, shortOutcome } from './agent-report-labels';
import {
  assessmentBasis,
  assessmentChecksSummary,
  assessmentFactsSentence,
  assessmentLine,
  assessmentSendNote,
  assessmentStaleness,
  assessmentValueText,
  suggestionText,
} from './offer-assessment-labels';

describe('valutazione del CEO in parole', () => {
  it('suggerimento e priorità; valori sconosciuti detti per quello che sono', () => {
    expect(suggestionText('pronta_per_consenso')).toMatchObject({ label: 'Pronta per il consenso', tone: 'success' });
    expect(suggestionText('boh')).toEqual({ label: 'boh', tone: 'neutral' });
    expect(assessmentLine({ suggestion: 'da_rivedere', priority: 'alta' })).toBe('Da rivedere · priorità alta');
  });

  it('controlli: errori gravi, avvisi, superati, assenti', () => {
    expect(assessmentChecksSummary(null)).toMatchObject({ tone: 'neutral' });
    expect(assessmentChecksSummary({ passed: false, graveErrors: ['ACTION_CLAIM'], warnings: [] }).label).toBe('Errori gravi: azioni affermate');
    expect(assessmentChecksSummary({ passed: true, graveErrors: [], warnings: ['SUGGESTION_IGNORES_RISK'] })).toMatchObject({ tone: 'warning' });
    expect(assessmentChecksSummary({ passed: true, graveErrors: [], warnings: [] })).toEqual({ label: 'Controlli superati', tone: 'success' });
  });

  it('dati della valutazione rispetto ad adesso: versione, costo, parere del CFO', () => {
    expect(assessmentBasis(DEMO_ASSESSMENT_READY.input)).toMatchObject({ offerVersion: 1, costVersion: 1, reviewCompletedAt: '2026-11-20T09:00:18.000Z', known: true });
    expect(assessmentBasis(null).known).toBe(false);
    expect(assessmentStaleness(DEMO_ASSESSMENT_READY.input, DEMO_MARGIN_BELOW, { finishedAt: '2026-11-20T09:00:18.000Z', passed: true })).toEqual([]);
    const stale = assessmentStaleness(DEMO_ASSESSMENT_READY.input, DEMO_MARGIN_SUPERSEDED, { finishedAt: '2026-11-20T11:00:00.000Z', passed: true });
    expect(stale).toHaveLength(3);
    expect(stale[0]).toContain('versione 1');
    expect(stale.join(' ')).toContain('costo giornaliero');
    expect(stale.join(' ')).toContain('parere del CFO');
    // Un parere più recente ma con errori gravi non entra nei dati: non rende superata la valutazione.
    expect(assessmentStaleness(DEMO_ASSESSMENT_READY.input, DEMO_MARGIN_BELOW, { finishedAt: '2026-11-20T11:00:00.000Z', passed: false })).toEqual([]);
    // Senza parere quando è stata scritta, uno nuovo ora: lo si dice.
    const noReview = { ...(DEMO_ASSESSMENT_READY.input as object), cfoReview: null };
    expect(assessmentStaleness(noReview, DEMO_MARGIN_BELOW, { finishedAt: '2026-11-20T11:00:00.000Z', passed: true })).toEqual([
      'Quando è stata scritta non c’era un parere del CFO; ora c’è.',
    ]);
  });

  it('nota non bloccante dell’invio: suggerimento, versione diversa, non affidabile, nessuna valutazione', () => {
    expect(assessmentSendNote(DEMO_ASSESSMENT_READY, 1)).toMatchObject({ tone: 'info', reportId: DEMO_ASSESSMENT_READY.id });
    expect(assessmentSendNote(DEMO_ASSESSMENT_READY, 1).text).toContain('pronta per il consenso');
    expect(assessmentSendNote(DEMO_ASSESSMENT_READY, 1).text).toContain('l’invio lo decidi tu');
    expect(assessmentSendNote(DEMO_ASSESSMENT_READY, 2).text).toContain('Nessuna valutazione del CEO sulla versione 2');
    expect(assessmentSendNote(DEMO_ASSESSMENT_BAD, 1)).toMatchObject({ tone: 'error' });
    expect(assessmentSendNote(null, 1)).toMatchObject({ tone: 'info', reportId: null });
    expect(assessmentSendNote(DEMO_ASSESSMENT_READY, 1, ['Cambiato.']).text).toContain('dati diversi da quelli di adesso: Cambiato.');
  });

  it('dati inviati in parole; valori detti in parole', () => {
    const sentence = assessmentFactsSentence(DEMO_ASSESSMENT_PREFLIGHT.facts);
    expect(sentence).toContain('la versione 1 dell’offerta con 2 voci');
    expect(sentence).toContain('la stima del CTO, la qualificazione del lead, il parere del CFO');
    expect(sentence).toContain('3 trattative');
    expect(sentence).toContain('Mai il nome del cliente');
    expect(assessmentFactsSentence(null)).toContain('Verranno inviati');
    expect(assessmentValueText('missing.cfoReview', 'NOT_PASSED')).toBe('solo con errori gravi dei controlli');
    expect(assessmentValueText('missing.estimate', null)).toBe('presente');
    expect(assessmentValueText('cfoReview.staleBecause', ['cost'])).toBe('un altro costo giornaliero');
    expect(assessmentValueText('cfoReview', null)).toContain('non disponibile');
  });

  it('compito registrato: filtro, esito breve, blocchi ed esiti in parole del CEO', () => {
    expect(REPORT_FILTER_ORDER.at(-1)).toBe('ceo.offer_assessment');
    expect(reportTask('ceo.offer_assessment')).toMatchObject({ title: 'Valutazione del CEO su un’offerta', requestLabel: 'Chiedi una valutazione al CEO' });
    expect(shortOutcome({ taskKey: 'ceo.offer_assessment', status: 'completed', outcomeCode: null, reportStatus: null, findings: null, model: null })).toBe(
      'Valutazione da leggere',
    );
    expect(outcomeExplanation('SUBJECT_CLOSED', null, 'ceo.offer_assessment')?.text).toContain('la valutazione non serve più');
    expect(outcomeExplanation('SUBJECT_MISSING', null, 'ceo.offer_assessment')?.title).toBe('Trattativa non più leggibile');
    const fix = blockerFix('MARGIN_NOT_AVAILABLE', DEMO_ASSESSMENT_PREFLIGHT_BLOCKED);
    expect(fix?.text).toContain('Il CEO valuta l’offerta solo sui numeri calcolati dal sistema');
    expect(requestConfirmMessage(DEMO_ASSESSMENT_PREFLIGHT)).toContain('Mai il nome del cliente');
  });
});
