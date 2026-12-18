import { describe, expect, it } from 'vitest';
import { AGENT_REPORT_OUTCOME_CODES, AGENT_TASK_UPDATE_OUTCOME_EFFECT, agentTaskUpdateOutcomeEffect, NEUTRAL_AGENT_TASK_UPDATE_OUTCOMES } from '../src/index.js';

// Che cosa conta come errore per il freno del battito (puntata 96).

describe('classificazione degli esiti di un aggiornamento', () => {
  it('ogni codice è classificato, nessuno in più', () => {
    expect(Object.keys(AGENT_TASK_UPDATE_OUTCOME_EFFECT).sort()).toEqual([...AGENT_REPORT_OUTCOME_CODES].sort());
  });

  it('elenco esatto dei neutri: interruzioni, soggetto cambiato e rifiuti che hanno già un motivo di salto', () => {
    expect([...NEUTRAL_AGENT_TASK_UPDATE_OUTCOMES].sort()).toEqual(
      AGENT_REPORT_OUTCOME_CODES.filter(
        (code) =>
          code.startsWith('BUDGET_') ||
          code.startsWith('SUBJECT_') ||
          ['EMERGENCY_STOP', 'AGENT_INACTIVE', 'MODEL_NOT_ASSIGNED', 'LEASE_EXPIRED', 'QUEUE_EXPIRED', 'WORKER_STOPPED', 'WORKER_LOST', 'DELEGATION_NOT_VALID', 'TASK_BUDGET_REACHED'].includes(code),
      ).sort(),
    );
  });

  it('gli errori del modello contano, uno sconosciuto o assente pure', () => {
    for (const code of ['TIMEOUT', 'NETWORK', 'OVERLOADED', 'RATE_LIMITED', 'AUTH', 'BAD_REQUEST', 'OUTPUT_INVALID', 'INPUT_TOO_LARGE', 'PROVIDER_NOT_CONFIGURED', 'MODEL_INACTIVE', 'UNKNOWN']) {
      expect(agentTaskUpdateOutcomeEffect(code), code).toBe('counts');
    }
    for (const code of ['CODICE_DI_DOMANI', '__proto__', 'constructor', '', null]) expect(agentTaskUpdateOutcomeEffect(code), String(code)).toBe('counts');
  });
});
