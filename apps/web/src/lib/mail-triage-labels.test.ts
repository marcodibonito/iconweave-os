import { describe, expect, it } from 'vitest';
import { MAIL_TRIAGE_FILTERS, MAIL_TRIAGE_LABELS, type MailCandidateTriage } from '@iconweave/contracts';
import { DEMO_MAIL_BATCH, DEMO_MAIL_FACTS, DEMO_MAIL_PREFLIGHT, DEMO_MAIL_TRIAGES } from '../app/anteprima-stile/reports-preview-data';
import { blockerFix, factTree, outcomeExplanation, REPORT_FILTER_ORDER, reportTask, requestConfirmMessage, shortOutcome } from './agent-report-labels';
import {
  batchConfirmMessage,
  batchResultText,
  batchSkippedText,
  LABEL_TEXT,
  MAIL_TASK,
  mailFactsSentence,
  readTriageFilter,
  suggestedDiscardReason,
  TRIAGE_FILTER_ORDER,
  TRIAGE_FILTER_TEXT,
  triageLine,
  triageState,
} from './mail-triage-labels';

const triage = (index: number): MailCandidateTriage => {
  const item = DEMO_MAIL_TRIAGES[index]?.triage;
  if (!item) throw new Error('demo mancante');
  return item;
};

describe('parole dello smistamento', () => {
  it('ogni etichetta e ogni filtro ha le sue parole; il filtro legge solo valori ammessi', () => {
    for (const label of MAIL_TRIAGE_LABELS) expect(LABEL_TEXT[label].label).not.toBe('');
    expect([...TRIAGE_FILTER_ORDER].sort()).toEqual([...MAIL_TRIAGE_FILTERS].sort());
    for (const value of MAIL_TRIAGE_FILTERS) expect(TRIAGE_FILTER_TEXT[value]).toBeTruthy();
    expect(readTriageFilter('spam')).toBe('spam');
    expect(readTriageFilter('none')).toBe('none');
    expect(readTriageFilter('tutti')).toBeNull();
    expect(readTriageFilter(undefined)).toBeNull();
  });

  it('stato dell’ultimo smistamento accanto al candidato', () => {
    expect(triageState(null).label).toBe('Non smistato');
    expect(triageState(triage(0)).label).toBe('Richiesta d’offerta');
    expect(triageState(triage(3)).label).toBe('Smistamento in corso');
    expect(triageState(triage(4)).label).toBe('Smistamento non riuscito');
    expect(triageLine({ label: 'spam', confidence: 'bassa', suggestedAction: 'guarda_a_mano' })).toBe('Spam · sicurezza bassa · Guardarlo tu');
  });

  it('motivo di scarto proposto: solo da «scarta» completato con i controlli superati', () => {
    expect(suggestedDiscardReason(triage(2))).toBe('Pubblicità non chiesta (demo).');
    expect(suggestedDiscardReason(null)).toBeNull();
    expect(suggestedDiscardReason(triage(0))).toBeNull();
    const spam = triage(2);
    const failed = { ...spam, checks: spam.checks && { ...spam.checks, passed: false, graveErrors: ['ACTION_CLAIM' as const] } };
    expect(suggestedDiscardReason(failed)).toBeNull();
    expect(suggestedDiscardReason({ ...spam, checks: null })).toBeNull();
    expect(suggestedDiscardReason({ ...spam, discardReason: '   ' })).toBeNull();
    expect(suggestedDiscardReason({ ...spam, status: 'running' })).toBeNull();
  });
});

describe('dati e conferme', () => {
  it('i dati in parole: solo il dominio, mai l’indirizzo', () => {
    const sentence = mailFactsSentence(DEMO_MAIL_FACTS as unknown as Record<string, unknown>);
    expect(sentence).toContain('solo il dominio esempio-logistica.it');
    expect(sentence).toContain('Mai l’indirizzo intero');
    expect(sentence).not.toContain('@');
    expect(mailFactsSentence(null)).toContain('mai l’indirizzo intero');
  });

  it('conferma di uno smistamento e del lotto: modello, regione, dati, costo massimo', () => {
    const one = requestConfirmMessage(DEMO_MAIL_PREFLIGHT);
    expect(one).toContain('solo il dominio');
    expect(one).toContain('Costo massimo: 0,0300 €');
    const batch = batchConfirmMessage(DEMO_MAIL_BATCH, '«Modello demo»', 'nell’Unione europea');
    expect(batch).toContain('20 candidati in attesa');
    expect(batch).toContain('Gli altri 3 restano per il prossimo lotto');
    expect(batch).toContain('0,6000 € in tutto');
    expect(batch).toContain('non accetta né scarta nessun candidato');
  });

  it('esito del lotto in parole', () => {
    expect(batchSkippedText({ ALREADY_TRIAGED: 1, IN_PROGRESS: 0, OVER_LIMIT: 2, NOT_PENDING: 0 })).toBe('1 già smistato, 2 oltre il tetto del lotto (restano per il prossimo)');
    expect(batchResultText({ created: 0, skipped: { ALREADY_TRIAGED: 0, IN_PROGRESS: 0, OVER_LIMIT: 0, NOT_PENDING: 0 } })).toContain('Nessuno smistamento chiesto');
    expect(batchResultText({ created: 3, skipped: { ALREADY_TRIAGED: 0, IN_PROGRESS: 1, OVER_LIMIT: 0, NOT_PENDING: 0 } })).toContain('3 smistamenti in coda');
  });

  it('il compito nei rapporti: nel filtro, esiti e ostacoli con le parole della posta, campi dei dati', () => {
    expect(REPORT_FILTER_ORDER).toContain(MAIL_TASK);
    expect(reportTask(MAIL_TASK).title).toBe('Smistamento della posta del CMO');
    expect(outcomeExplanation('SUBJECT_MISSING', null, MAIL_TASK)?.title).toBe('Candidato non più leggibile');
    expect(outcomeExplanation('SUBJECT_NOT_PENDING', null, MAIL_TASK)?.title).toBe('Candidato già deciso');
    expect(blockerFix('NOTHING_TO_TRIAGE', DEMO_MAIL_PREFLIGHT).href).toBe('/posta');
    expect(blockerFix('SUBJECT_NOT_PENDING', DEMO_MAIL_PREFLIGHT).text).toContain('già stato accettato o scartato');
    expect(shortOutcome({ taskKey: MAIL_TASK, status: 'completed', outcomeCode: null, reportStatus: null, findings: null, model: null })).toBe('Smistamento da leggere');
    const labels = JSON.stringify(factTree(DEMO_MAIL_FACTS as unknown as Record<string, unknown>, MAIL_TASK));
    expect(labels).toContain('Dominio (solo il dominio, mai l’indirizzo)');
    expect(labels).toContain('Altri messaggi in attesa dallo stesso indirizzo');
  });
});
