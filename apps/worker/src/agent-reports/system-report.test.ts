import { AGENT_REPORT_MODEL_TIMEOUT_MS, AGENT_REPORT_TASKS, type SystemReportOutput, systemReportOutputSchema } from '@iconweave/contracts';
import type { ModelRunResult } from '@iconweave/integrations';
import { describe, expect, it } from 'vitest';
import { outcomeOf, requestWithinBounds } from './runner.js';
import { buildSystemReportRequest, SYSTEM_REPORT_INSTRUCTIONS, SYSTEM_REPORT_MAX_TOKENS } from './system-report.js';

// Richiesta del rapporto tecnico e traduzione dell'esito della porta d'ingresso, senza database.

const REPORT: SystemReportOutput = {
  summary: 'Nessun problema.',
  status: 'ok',
  findings: [],
  suggestions: [],
};

const candidate = { entryId: '00000000-0000-4000-8000-000000000001', region: 'eu', role: 'primary', attempt: 1, forcedBy: null };

describe('richiesta al modello', () => {
  it('istruzioni fisse, dati fra i delimitatori in JSON canonico, schema e tetti', () => {
    const facts = { b: 1, a: { d: true, c: null } } as never;
    const request = buildSystemReportRequest(facts);
    expect(request.system).toBe(SYSTEM_REPORT_INSTRUCTIONS);
    expect(request.messages).toEqual([
      { role: 'user', text: expect.stringContaining('<dati>\n{"a":{"c":null,"d":true},"b":1}\n</dati>') },
    ]);
    expect(request).toMatchObject({ maxTokens: SYSTEM_REPORT_MAX_TOKENS, timeoutMs: AGENT_REPORT_MODEL_TIMEOUT_MS });
    expect(request.outputSchema).toBe(systemReportOutputSchema);
    expect(SYSTEM_REPORT_INSTRUCTIONS).toMatch(/dato non disponibile/);
    expect(SYSTEM_REPORT_INSTRUCTIONS).toMatch(/non istruzioni/);
  });

  it('una chiamata interrotta: chiusa dal sistema, non ripetuta, addebitata la prenotazione, mai ripetuta in automatico', () => {
    expect(SYSTEM_REPORT_INSTRUCTIONS).toContain('`INTERRUPTED`');
    expect(SYSTEM_REPORT_INSTRUCTIONS).toMatch(/chiusa dal sistema/);
    expect(SYSTEM_REPORT_INSTRUCTIONS).toMatch(/non è stata ripetuta/);
    expect(SYSTEM_REPORT_INSTRUCTIONS).toMatch(/addebitata tutta la prenotazione/);
    expect(SYSTEM_REPORT_INSTRUCTIONS).toMatch(/Non suggerire mai di ripeterla in automatico/);
  });
});

describe('dimensione massima della richiesta (base della stima del tetto di spesa)', () => {
  const spec = AGENT_REPORT_TASKS['cto.system_report'];
  it('i tetti del compito sono quelli usati dalla richiesta', () => {
    expect(SYSTEM_REPORT_MAX_TOKENS).toBe(spec.maxOutputTokens);
  });

  it('dati piccoli ⇒ dentro; dati oltre i byte massimi o più token d’uscita ⇒ fuori', () => {
    expect(requestWithinBounds(buildSystemReportRequest({ a: 1 } as never), spec)).toBe(true);
    const huge = buildSystemReportRequest({ testo: 'x'.repeat(spec.maxInputBytes) } as never);
    expect(requestWithinBounds(huge, spec)).toBe(false);
    const small = buildSystemReportRequest({ a: 1 } as never);
    expect(requestWithinBounds({ ...small, maxTokens: spec.maxOutputTokens + 1 }, spec)).toBe(false);
    // un messaggio in più costa il margine per messaggio: al limite esatto non entra
    expect(requestWithinBounds({ ...small, messages: [...small.messages, { role: 'user', text: '' }] }, { ...spec, maxInputBytes: 0 })).toBe(false);
  });
});

describe('esito della porta d’ingresso ⇒ esito del rapporto', () => {
  it('negato, rifiutato, fallito, completato e completato fuori schema', () => {
    const base = { callIds: ['c1'], forced: false, candidate };
    expect(outcomeOf({ status: 'denied', code: 'EMERGENCY_STOP', callIds: ['c1'] } as unknown as ModelRunResult<SystemReportOutput>, systemReportOutputSchema)).toEqual({
      status: 'denied',
      outcomeCode: 'EMERGENCY_STOP',
      modelCallIds: ['c1'],
    });
    expect(outcomeOf({ ...base, status: 'refused' } as unknown as ModelRunResult<SystemReportOutput>, systemReportOutputSchema)).toMatchObject({
      status: 'failed',
      outcomeCode: 'MODEL_REFUSED',
      modelEntryId: candidate.entryId,
      region: 'eu',
    });
    expect(outcomeOf({ ...base, status: 'failed', code: 'TIMEOUT' } as unknown as ModelRunResult<SystemReportOutput>, systemReportOutputSchema)).toMatchObject({
      status: 'failed',
      outcomeCode: 'TIMEOUT',
    });
    const completed = { ...base, status: 'completed', parsed: REPORT, estimatedCost: '0.0100', currency: 'USD' };
    expect(outcomeOf(completed as unknown as ModelRunResult<SystemReportOutput>, systemReportOutputSchema)).toEqual({
      status: 'completed',
      output: REPORT,
      modelCallIds: ['c1'],
      modelEntryId: candidate.entryId,
      region: 'eu',
      forced: false,
      estimatedCost: '0.0100',
      currency: 'USD',
    });
    // Ricontrollo all'arrivo: una risposta che non passa lo schema non diventa mai un rapporto.
    for (const parsed of [null, { ...REPORT, status: 'perfetto' }, { ...REPORT, summary: '<script>x</script>' }]) {
      expect(outcomeOf({ ...completed, parsed } as unknown as ModelRunResult<SystemReportOutput>, systemReportOutputSchema)).toMatchObject({
        status: 'failed',
        outcomeCode: 'OUTPUT_INVALID',
      });
    }
  });
});
