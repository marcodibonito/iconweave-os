import { describe, expect, it } from 'vitest';
import {
  ACTIVE_RESEARCH_STATUSES,
  canTransitionInitiative,
  EDITABLE_INITIATIVE_STATUSES,
  FINAL_INITIATIVE_STATUSES,
  INITIATIVE_BLOCKER_CODES,
  INITIATIVE_STATUSES,
  INITIATIVE_TRANSITIONS,
  initiativeAmountCents,
  initiativeBlockers,
  initiativeOverBudget,
  initiativeOverdue,
  initiativeReasonRequired,
  type InitiativeRequirementInput,
  isEditableInitiativeStatus,
  isFinalInitiativeStatus,
  isInitiativeStatus,
  MIN_INITIATIVE_ALTERNATIVES,
} from '../src/index.js';

// Ciclo di vita delle iniziative (baseline sezioni 16 e 19): transizioni, motivi, requisiti dell'autorizzazione e della
// chiusura, scostamenti calcolati. Le stesse regole le impone il database (prove in packages/database).

const complete: InitiativeRequirementInput = {
  alternatives: ['Non fare nulla', 'Comprare un prodotto', 'Svilupparlo'],
  evidence: [{ source: 'Richieste dei clienti', certainty: 'fact', note: null }],
  maxCostEur: '1500.00',
  deadline: '2026-12-31',
  stopRule: 'Ci si ferma se dopo due settimane nessun cliente risponde',
  completionCriterion: 'Tre clienti dichiarano interesse per iscritto',
};
const TODAY = '2026-11-22';

describe('transizioni', () => {
  it('il ciclo della baseline, e nessun\'altra transizione', () => {
    expect(INITIATIVE_TRANSITIONS).toEqual({
      DRAFT: ['PROPOSED', 'CANCELLED'],
      PROPOSED: ['EVALUATING', 'CANCELLED'],
      EVALUATING: ['AUTHORIZED', 'REJECTED', 'CANCELLED'],
      AUTHORIZED: ['IN_PROGRESS', 'CANCELLED'],
      IN_PROGRESS: ['UNDER_REVIEW', 'BLOCKED', 'CANCELLED'],
      BLOCKED: ['IN_PROGRESS', 'CANCELLED'],
      UNDER_REVIEW: ['COMPLETED', 'IN_PROGRESS', 'CANCELLED'],
      COMPLETED: [],
      REJECTED: [],
      CANCELLED: [],
    });
    let pairs = 0;
    for (const from of INITIATIVE_STATUSES) {
      for (const to of INITIATIVE_STATUSES) {
        if (canTransitionInitiative(from, to)) pairs++;
      }
    }
    expect(pairs).toBe(17);
    expect(canTransitionInitiative('DRAFT', 'AUTHORIZED')).toBe(false);
    expect(canTransitionInitiative('IN_PROGRESS', 'COMPLETED')).toBe(false);
  });

  it('CANCELLED da ogni stato non finale; dagli stati finali nessuna uscita', () => {
    for (const status of INITIATIVE_STATUSES) {
      expect(canTransitionInitiative(status, 'CANCELLED')).toBe(!isFinalInitiativeStatus(status));
      if (isFinalInitiativeStatus(status)) expect(INITIATIVE_TRANSITIONS[status]).toEqual([]);
    }
    expect(FINAL_INITIATIVE_STATUSES).toEqual(['COMPLETED', 'REJECTED', 'CANCELLED']);
  });

  it('contenuto modificabile solo prima dell\'autorizzazione', () => {
    expect(EDITABLE_INITIATIVE_STATUSES).toEqual(['DRAFT', 'PROPOSED', 'EVALUATING']);
    expect(isEditableInitiativeStatus('AUTHORIZED')).toBe(false);
    expect(isEditableInitiativeStatus('EVALUATING')).toBe(true);
  });

  it('ricerca contemporanea: autorizzata e non ancora conclusa', () => {
    expect(ACTIVE_RESEARCH_STATUSES).toEqual(['AUTHORIZED', 'IN_PROGRESS', 'UNDER_REVIEW', 'BLOCKED']);
  });

  it('motivo obbligatorio per rifiuto, blocco, annullamento e revisione negativa', () => {
    expect(initiativeReasonRequired('EVALUATING', 'REJECTED')).toBe(true);
    expect(initiativeReasonRequired('IN_PROGRESS', 'BLOCKED')).toBe(true);
    expect(initiativeReasonRequired('DRAFT', 'CANCELLED')).toBe(true);
    expect(initiativeReasonRequired('UNDER_REVIEW', 'IN_PROGRESS')).toBe(true);
    expect(initiativeReasonRequired('BLOCKED', 'IN_PROGRESS')).toBe(false);
    expect(initiativeReasonRequired('EVALUATING', 'AUTHORIZED')).toBe(false);
    expect(initiativeReasonRequired('UNDER_REVIEW', 'COMPLETED')).toBe(false);
  });

  it('riconosce gli stati', () => {
    expect(isInitiativeStatus('DRAFT')).toBe(true);
    expect(isInitiativeStatus('draft')).toBe(false);
    expect(isInitiativeStatus(null)).toBe(false);
  });
});

describe('requisiti', () => {
  it('un\'iniziativa completa si autorizza', () => {
    expect(initiativeBlockers(complete, 'AUTHORIZED', { today: TODAY })).toEqual([]);
  });

  it('per autorizzare: tre alternative, costo massimo, scadenza, regola di arresto, criterio ed evidenze', () => {
    const empty: InitiativeRequirementInput = {
      alternatives: ['Una', 'Due'],
      evidence: [],
      maxCostEur: null,
      deadline: null,
      stopRule: '  ',
      completionCriterion: null,
    };
    expect(MIN_INITIATIVE_ALTERNATIVES).toBe(3);
    expect(initiativeBlockers(empty, 'AUTHORIZED', { today: TODAY })).toEqual([
      { code: 'ALTERNATIVES_TOO_FEW', field: 'alternatives' },
      { code: 'MAX_COST_MISSING', field: 'maxCostEur' },
      { code: 'DEADLINE_MISSING', field: 'deadline' },
      { code: 'STOP_RULE_MISSING', field: 'stopRule' },
      { code: 'COMPLETION_CRITERION_MISSING', field: 'completionCriterion' },
      { code: 'EVIDENCE_MISSING', field: 'evidence' },
    ]);
  });

  it('la scadenza di oggi non è passata, quella di ieri sì', () => {
    expect(initiativeBlockers({ ...complete, deadline: TODAY }, 'AUTHORIZED', { today: TODAY })).toEqual([]);
    expect(initiativeBlockers({ ...complete, deadline: '2026-11-21' }, 'AUTHORIZED', { today: TODAY })).toEqual([
      { code: 'DEADLINE_PASSED', field: 'deadline' },
    ]);
  });

  it('gli altri stati non chiedono nulla di più (il motivo è un controllo a parte)', () => {
    for (const to of ['PROPOSED', 'EVALUATING', 'IN_PROGRESS', 'REJECTED', 'CANCELLED', 'BLOCKED'] as const) {
      expect(initiativeBlockers({ ...complete, alternatives: [], evidence: [] }, to, { today: TODAY })).toEqual([]);
    }
  });

  it('per chiudere: tutto il consuntivo', () => {
    expect(initiativeBlockers(complete, 'COMPLETED', { today: TODAY })).toEqual([
      { code: 'REPORT_INCOMPLETE', field: 'report.outcome' },
      { code: 'REPORT_INCOMPLETE', field: 'report.actualCostEur' },
      { code: 'REPORT_INCOMPLETE', field: 'report.decision' },
      { code: 'REPORT_INCOMPLETE', field: 'report.report' },
    ]);
    expect(
      initiativeBlockers(complete, 'COMPLETED', {
        today: TODAY,
        report: { outcome: 'stopped', actualCostEur: '0', decision: 'stop', report: 'Fermata: nessun interesse.' },
      }),
    ).toEqual([]);
  });

  it('i codici sono quelli dichiarati', () => {
    expect([...INITIATIVE_BLOCKER_CODES]).toEqual([
      'ALTERNATIVES_TOO_FEW',
      'MAX_COST_MISSING',
      'DEADLINE_MISSING',
      'DEADLINE_PASSED',
      'STOP_RULE_MISSING',
      'COMPLETION_CRITERION_MISSING',
      'EVIDENCE_MISSING',
      'REPORT_INCOMPLETE',
    ]);
  });
});

describe('scostamenti calcolati', () => {
  it('importi in centesimi esatti', () => {
    expect(initiativeAmountCents('1500')).toBe(150000n);
    expect(initiativeAmountCents('0.1')).toBe(10n);
    expect(initiativeAmountCents('12.34')).toBe(1234n);
    expect(initiativeAmountCents('1,5')).toBeNull();
    expect(initiativeAmountCents(null)).toBeNull();
  });

  it('costo oltre il massimo solo con entrambi e confronto stretto', () => {
    expect(initiativeOverBudget('1500.00', '1500')).toBe(false);
    expect(initiativeOverBudget('1500.00', '1500.01')).toBe(true);
    expect(initiativeOverBudget(null, '10')).toBe(false);
    expect(initiativeOverBudget('10', null)).toBe(false);
  });

  it('scadenza passata solo su un\'iniziativa non finale', () => {
    expect(initiativeOverdue('2026-11-21', 'IN_PROGRESS', TODAY)).toBe(true);
    expect(initiativeOverdue(TODAY, 'IN_PROGRESS', TODAY)).toBe(false);
    expect(initiativeOverdue('2026-11-21', 'COMPLETED', TODAY)).toBe(false);
    expect(initiativeOverdue(null, 'DRAFT', TODAY)).toBe(false);
  });
});
