import {
  BENCHMARK_CASE_KEYS,
  BENCHMARK_CHECK_KINDS,
  BENCHMARK_GRAVE_ERRORS,
  MODEL_COMPARISON_ENTRY_BLOCKERS,
  MODEL_COMPARISON_GLOBAL_BLOCKERS,
  MODEL_COMPARISON_ITEM_STATUSES,
  MODEL_COMPARISON_OUTCOME_CODES,
  MODEL_COMPARISON_STATUSES,
  MODEL_COMPARISON_WARNINGS,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  answersText,
  capBelowMax,
  caseText,
  CHECK_TEXT,
  COMPARISON_STATUS,
  comparisonTaskText,
  durationText,
  interruptedItemText,
  ENTRY_BLOCKER_TEXT,
  GLOBAL_BLOCKER_TEXT,
  GRAVE_ERROR_TEXT,
  ITEM_STATUS,
  normalizeCapInput,
  notAnsweredText,
  outcomeText,
  revealConfirmText,
  startConfirmText,
  WARNING_TEXT,
} from './model-comparison-labels';
import { agentText } from './model-labels';

describe('parole per ogni codice', () => {
  it('stati, blocchi, avvisi, controlli ed errori gravi hanno tutti un testo', () => {
    for (const status of MODEL_COMPARISON_STATUSES) expect(COMPARISON_STATUS[status].label).not.toBe('');
    for (const status of MODEL_COMPARISON_ITEM_STATUSES) expect(ITEM_STATUS[status].label).not.toBe('');
    for (const code of MODEL_COMPARISON_ENTRY_BLOCKERS) expect(ENTRY_BLOCKER_TEXT[code]).not.toBe('');
    for (const code of MODEL_COMPARISON_GLOBAL_BLOCKERS) expect(GLOBAL_BLOCKER_TEXT[code]).not.toBe('');
    for (const code of MODEL_COMPARISON_WARNINGS) expect(WARNING_TEXT[code]).not.toBe('');
    for (const kind of BENCHMARK_CHECK_KINDS) expect(CHECK_TEXT[kind].label).not.toBe('');
    for (const error of BENCHMARK_GRAVE_ERRORS) expect(GRAVE_ERROR_TEXT[error]).not.toBe('');
  });

  it('esiti del confronto, della porta e del tetto in parole; un codice sconosciuto si dice per quello che è', () => {
    for (const code of Object.values(MODEL_COMPARISON_OUTCOME_CODES)) expect(outcomeText(code)).not.toContain('senza descrizione');
    expect(outcomeText('COMPARISON_CAP_REACHED')).toBe('tetto del confronto: la chiamata non ci stava');
    expect(outcomeText('EMERGENCY_STOP')).toContain('arresto');
    expect(outcomeText('BUDGET_DAY_EXCEEDED')).not.toBe('');
    expect(outcomeText('NUOVO_CODICE')).toContain('NUOVO_CODICE');
    expect(outcomeText(null)).toBe('—');
  });

  it('il motivo non ripete lo stato del distintivo accanto', () => {
    const codes = [...Object.values(MODEL_COMPARISON_OUTCOME_CODES), 'TIMEOUT', 'EMERGENCY_STOP', 'BUDGET_DAY_EXCEEDED', 'PROVIDER_NOT_CONFIGURED'];
    for (const code of codes) expect(outcomeText(code)).not.toMatch(/^(saltat|negat|annullat|non riuscit|rifiutat)/i);
  });

  it('righe senza risposta contate con stato e motivo; colonna «Risposte» con le parti separate', () => {
    expect(notAnsweredText('TIMEOUT', 1)).toBe('1 non riuscita (il modello non ha risposto entro il tempo massimo)');
    expect(notAnsweredText('COMPARISON_CAP_REACHED', 2)).toBe('2 saltate (tetto del confronto: la chiamata non ci stava)');
    expect(notAnsweredText('EMERGENCY_STOP', 1)).toMatch(/^1 negata \(/);
    expect(notAnsweredText('CANCELLED', 3)).toBe('3 annullate (dal proprietario, prima di partire)');
    expect(notAnsweredText('pending', 1)).toBe('1 da fare');
    expect(answersText({ answered: 1, items: 2, notAnswered: { TIMEOUT: 1 } })).toBe(
      '1 su 2 · 1 non riuscita (il modello non ha risposto entro il tempo massimo)',
    );
    expect(answersText({ answered: 2, items: 2, notAnswered: {} })).toBe('2 su 2');
  });

  it('casi e compiti del registro delle chiamate', () => {
    for (const key of BENCHMARK_CASE_KEYS) expect(caseText(key)).not.toBe(key);
    expect(comparisonTaskText('benchmark.mail_triage')).toBe('Confronto: Smistamento della posta');
    expect(comparisonTaskText('cto.system_report')).toBeNull();
    expect(agentText('benchmark')).toBe('Confronto tra modelli');
  });
});

describe('conferme', () => {
  it('la partenza ripete voci, casi, chiamate, costo massimo e tetto, e dice quando il tetto è sotto il massimo', () => {
    const base = { entries: ['Alfa', 'Beta'], cases: ['Smistamento della posta'], calls: 4, maxCostEur: '0.0800', capEur: '100.00' };
    const text = startConfirmText({ ...base, capBelowMax: false });
    expect(text).toContain('Alfa, Beta');
    expect(text).toContain('Smistamento della posta');
    expect(text).toContain('4 chiamate');
    expect(text).toContain('0,08 €');
    expect(text).toContain('100,00 €');
    expect(text).not.toContain('saltate');
    expect(startConfirmText({ ...base, capEur: '0.05', capBelowMax: true })).toContain('saltate');
  });

  it('scoperta: anticipata con i voti mancanti, altrimenti normale', () => {
    expect(revealConfirmText(true, 3)).toContain('Mancano ancora 3 voti');
    expect(revealConfirmText(true, 0)).toContain('non è ancora finito');
    expect(revealConfirmText(true, 1)).toContain('prima dei voti');
    expect(revealConfirmText(false, 0)).not.toContain('prima dei voti');
  });
});

describe('tetto', () => {
  it('forma italiana ⇒ forma dell’API; confronto esatto col costo massimo', () => {
    expect(normalizeCapInput(' 100,5 ')).toBe('100.5');
    expect(normalizeCapInput('100 €')).toBe('100');
    expect(normalizeCapInput('1.000,00')).toBe('1.000,00');
    expect(capBelowMax('0.05', '0.0800')).toBe(true);
    expect(capBelowMax('0.08', '0.0800')).toBe(false);
    expect(capBelowMax('abc', '0.0800')).toBe(false);
  });

  it('durate', () => {
    expect(durationText(null)).toBe('—');
    expect(durationText(850)).toBe('850 ms');
    expect(durationText(12_340)).toBe('12,3 s');
  });
});

describe('chiamata interrotta di una riga (puntata 110)', () => {
  it('detta prima e dopo la scoperta; l’importo solo dopo, nella riga della chiamata', () => {
    expect(interruptedItemText({ callInterrupted: false, call: null })).toBeNull();
    expect(interruptedItemText({ callInterrupted: false, call: {} })).toBeNull();
    const blind = interruptedItemText({ callInterrupted: true, call: null });
    expect(blind).toMatch(/chiusa dal sistema/);
    expect(blind).toMatch(/non ripetuta/);
    expect(blind).toMatch(/tutta la prenotazione/);
    expect(blind).toMatch(/dopo la scoperta dei nomi/);
    expect(blind).not.toMatch(/€|\d/);
    expect(interruptedItemText({ callInterrupted: true, call: {} })).not.toMatch(/dopo la scoperta/);
  });
});
