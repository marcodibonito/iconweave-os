import { INITIATIVE_BLOCKER_CODES, INITIATIVE_STATUSES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  BLOCKER_TEXT,
  blockerLines,
  capsBandText,
  concurrentResearchCapText,
  dailyInitiativeCapText,
  INITIATIVE_STATUS,
  initiativeOutcomeMessage,
  initiativeWarnings,
  transitionActor,
  transitionCommand,
  transitionText,
} from './initiative-labels';

// Parole delle iniziative: ogni stato e ogni requisito ha la sua frase, la fascia dei tetti dice se sono proposti, gli
// esiti dell'indirizzo sono solo quelli noti.

const caps = {
  dailyInitiativeCap: 3,
  dailyIsProposed: true,
  autonomousToday: 1,
  concurrentResearchCap: 2,
  researchIsProposed: true,
  researchActive: 2,
  today: '2026-11-22',
};

describe('parole delle iniziative', () => {
  it('ogni stato e ogni requisito in parole', () => {
    for (const status of INITIATIVE_STATUSES) expect(INITIATIVE_STATUS[status].label).not.toBe('');
    for (const code of INITIATIVE_BLOCKER_CODES) expect(BLOCKER_TEXT[code]).toMatch(/\.$/);
  });

  it('fascia dei tetti: «(proposti)» se entrambi lo sono, altrimenti accanto a quello proposto', () => {
    expect(capsBandText(caps)).toBe('Tetti: 1 di 3 iniziative autonome oggi · 2 di 2 di ricerca in corso (proposti)');
    expect(capsBandText({ ...caps, dailyIsProposed: false, dailyInitiativeCap: 1 })).toBe(
      'Tetti: 1 di 1 iniziativa autonoma oggi · 2 di 2 di ricerca in corso (proposto)',
    );
    expect(capsBandText({ ...caps, dailyIsProposed: false, researchIsProposed: false })).toBe(
      'Tetti: 1 di 3 iniziative autonome oggi · 2 di 2 di ricerca in corso',
    );
  });

  it('tetti della policy in parole', () => {
    expect(dailyInitiativeCapText({ dailyInitiativeCap: 3, dailyInitiativeCapIsProposed: true })).toContain('proposto, non approvato');
    expect(concurrentResearchCapText({ concurrentResearchCap: 1, concurrentResearchCapIsProposed: false })).toBe(
      '1 iniziativa di ricerca alla volta (fissato nella policy)',
    );
  });

  it('comandi del ciclo secondo lo stato di partenza', () => {
    expect(transitionCommand('BLOCKED', 'IN_PROGRESS').label).toBe('Sblocca');
    expect(transitionCommand('UNDER_REVIEW', 'IN_PROGRESS').label).toMatch(/Revisione negativa/);
    expect(transitionCommand('AUTHORIZED', 'IN_PROGRESS').label).toBe('Avvia il lavoro');
    expect(transitionCommand('EVALUATING', 'AUTHORIZED').confirm).toMatch(/non si modifica più/);
    expect(transitionCommand('DRAFT', 'CANCELLED').primary).toBe(false);
  });

  it('storia in parole: creazione, passaggi, chi', () => {
    expect(transitionText({ fromStatus: null, toStatus: 'DRAFT' })).toBe('Creata come bozza');
    expect(transitionText({ fromStatus: 'EVALUATING', toStatus: 'AUTHORIZED' })).toBe('Da «In valutazione» a «Autorizzata»');
    expect(transitionActor({ actorUserId: 'u', actorAgentKey: null })).toBe('il proprietario');
    expect(transitionActor({ actorUserId: null, actorAgentKey: 'ceo' })).toBe('il CEO (agente)');
  });

  it('il consuntivo incompleto vale una riga sola', () => {
    expect(
      blockerLines([
        { code: 'REPORT_INCOMPLETE', field: 'report.outcome' },
        { code: 'REPORT_INCOMPLETE', field: 'report.report' },
      ]),
    ).toHaveLength(1);
  });

  it('esiti dell\'indirizzo: solo quelli noti', () => {
    expect(initiativeOutcomeMessage('tetto-ricerca')?.text).toMatch(/Non è in coda/);
    expect(initiativeOutcomeMessage(['creata', 'x'])?.key).toBe('creata');
    expect(initiativeOutcomeMessage('<script>')).toBeNull();
    expect(initiativeOutcomeMessage('__proto__')).toBeNull();
    expect(initiativeOutcomeMessage(undefined)).toBeNull();
  });

  it('avvisi: oltre il costo massimo e scaduta', () => {
    expect(initiativeWarnings({ overBudget: false, overdue: false })).toEqual([]);
    expect(initiativeWarnings({ overBudget: true, overdue: true })).toHaveLength(2);
  });
});
