import { OFFER_ESTIMATE_CHECK_KINDS, OFFER_ESTIMATE_DATA_GROUPS, OFFER_ESTIMATE_GRAVE_ERRORS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { reportTask, REPORT_FILTER_ORDER, requestConfirmMessage } from './agent-report-labels';
import {
  daysRangeText,
  daysText,
  ESTIMATE_CHECK_TEXT,
  ESTIMATE_DATA_GROUP_TEXT,
  ESTIMATE_GRAVE_ERROR_TEXT,
  ESTIMATE_TASK,
  estimateChecksSummary,
  estimateFactsSentence,
  estimateLine,
  estimateValueText,
  NO_PHASES_TEXT,
  phasesTotal,
} from './offer-estimate-labels';
import { factTree } from './agent-report-labels';
import { offerValueText } from './offer-draft-labels';

describe('etichette della stima del CTO', () => {
  it('ogni controllo, errore grave e gruppo di dati ha le sue parole', () => {
    expect(Object.keys(ESTIMATE_CHECK_TEXT).sort()).toEqual([...OFFER_ESTIMATE_CHECK_KINDS].sort());
    expect(Object.keys(ESTIMATE_GRAVE_ERROR_TEXT).sort()).toEqual([...OFFER_ESTIMATE_GRAVE_ERRORS].sort());
    expect(Object.keys(ESTIMATE_DATA_GROUP_TEXT).sort()).toEqual([...OFFER_ESTIMATE_DATA_GROUPS].sort());
  });

  it('giornate all’italiana, somma esatta in mezze giornate', () => {
    expect(daysText(2)).toBe('2');
    expect(daysText(12.5)).toBe('12,5');
    expect(daysText('10.0')).toBe('10');
    expect(daysRangeText(1, 1)).toBe('1 giornata');
    expect(daysRangeText('10.0', '15.5')).toBe('da 10 a 15,5 giornate');
    expect(phasesTotal([
      { name: 'a', daysMin: 0.5, daysMax: 1.5, notes: null },
      { name: 'b', daysMin: 0.5, daysMax: 0.5, notes: null },
    ])).toEqual({ min: 1, max: 2 });
  });

  it('riassunto dei controlli: errori, avvisi, superati', () => {
    expect(estimateChecksSummary(null).tone).toBe('neutral');
    expect(estimateChecksSummary({ passed: false, graveErrors: ['AMOUNT_CLAIM'], warnings: [] })).toEqual({ label: 'Errori gravi: importi scritti nel testo', tone: 'danger' });
    expect(estimateChecksSummary({ passed: true, graveErrors: [], warnings: ['WIDE_RANGE'] })).toEqual({ label: 'Controlli superati, con avvisi: intervalli molto larghi', tone: 'warning' });
    expect(estimateChecksSummary({ passed: true, graveErrors: [], warnings: [] }).tone).toBe('success');
  });

  it('dati inviati in parole, mai importi; valori assenti detti', () => {
    const sentence = estimateFactsSentence({ opportunity: { title: 'Portale' }, qualification: null, offer: { version: 2, redacted: true, items: [{}, {}] } });
    expect(sentence).toContain('«Portale»');
    expect(sentence).toContain('versione 2 dell’offerta (tolti importi, indirizzi o telefoni) e 2 voci senza prezzi');
    expect(sentence).toContain('Mai importi');
    expect(estimateFactsSentence({ opportunity: {}, offer: null })).toContain('nessuna versione dell’offerta');
    expect(estimateValueText('offer', null)).toBe('nessuna versione dell’offerta');
    expect(estimateValueText('offer.redacted', true)).toBe('sì');
    expect(estimateValueText('opportunity.stage', 'proposal')).toBe('in offerta (proposal)');
  });

  it('il compito è registrato: titolo, agente CTO, filtro dei rapporti, frase della conferma', () => {
    expect(reportTask(ESTIMATE_TASK).title).toBe('Stima del CTO su una trattativa');
    expect(reportTask(ESTIMATE_TASK).agent.name).toBe('CTO');
    expect(REPORT_FILTER_ORDER).toContain(ESTIMATE_TASK);
    const message = requestConfirmMessage({ taskKey: ESTIMATE_TASK, candidates: [], willUse: null, dataGroups: [], facts: { opportunity: { title: 'Portale' }, offer: null } });
    expect(message).toContain('«Portale»');
    expect(message).toContain('la stima');
  });
});

describe('tipo delle voci nella stima (migrazione 0032)', () => {
  it('stima senza fasi: lavoro non stimato in parole, riga breve dell’elenco', () => {
    expect(ESTIMATE_GRAVE_ERROR_TEXT.WORK_NOT_ESTIMATED).toBe('lavoro non stimato');
    expect(ESTIMATE_CHECK_TEXT.work_phases.failed).toContain('voci di lavoro');
    expect(
      estimateLine({ solution: 'x', phases: [], dependencies: [], risks: [], assumptions: [], confidence: 'alta' } as unknown as Parameters<typeof estimateLine>[0]),
    ).toBe(NO_PHASES_TEXT);
  });

  it('tipo di ogni voce detto in parole nei dati inviati al CTO e al CMO', () => {
    expect(estimateValueText('offer.items[].kind', 'product')).toBe('prodotto già pronto (product)');
    expect(estimateValueText('offer.items[].kind', 'unknown')).toBe('non indicato (unknown)');
    expect(offerValueText('catalog.items[].kind', 'work')).toBe('lavoro da fare (work)');
    const tree = factTree({ offer: { version: 1, items: [{ code: 'A', kind: 'work' }] } }, ESTIMATE_TASK);
    expect(JSON.stringify(tree)).toContain('lavoro da fare (work)');
    expect(JSON.stringify(tree)).toContain('"label":"Tipo"');
  });
});
