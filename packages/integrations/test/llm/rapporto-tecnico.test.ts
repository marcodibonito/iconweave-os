import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import {
  AGENT_REPORT_TASK_KEYS,
  SYSTEM_REPORT_GOVERNOR_RULE_CODES,
  SYSTEM_REPORT_MODEL_ERROR_CODES,
  systemReportOutputSchema,
} from '@iconweave/contracts';
import { findModelTask, MODEL_CALL_INTERRUPTED_CODE } from '@iconweave/core';
import { RULE_CODES } from '@iconweave/governor';
import { zodResponseFormat } from 'openai/helpers/zod';
import { describe, expect, it } from 'vitest';
import { LLM_ERROR_CODES } from '../../src/index.js';

// Rapporto tecnico del CTO: le copie dei codici in `@iconweave/contracts` (che non dipende da governor né da
// integrations) restano uguali agli originali, e lo schema della risposta si traduce negli schemi dei fornitori.

describe('codici chiusi del rapporto tecnico', () => {
  it('copie uguali agli originali del Governor e dei fornitori di modelli', () => {
    expect([...SYSTEM_REPORT_GOVERNOR_RULE_CODES].sort()).toEqual([...RULE_CODES].sort());
    // più il codice delle chiamate chiuse come interrotte dal sistema (puntata 110), che nessun adattatore produce
    expect([...SYSTEM_REPORT_MODEL_ERROR_CODES].sort()).toEqual([...LLM_ERROR_CODES, MODEL_CALL_INTERRUPTED_CODE].sort());
    expect(LLM_ERROR_CODES as readonly string[]).not.toContain(MODEL_CALL_INTERRUPTED_CODE);
  });

  it('ogni compito dei rapporti è un compito del registro con risposta strutturata', () => {
    for (const key of AGENT_REPORT_TASK_KEYS) expect(findModelTask(key)?.needs.structuredOutput).toBe(true);
  });
});

describe('schema della risposta verso i fornitori', () => {
  it('Anthropic e i compatibili OpenAI lo traducono senza errori', () => {
    expect(() => zodOutputFormat(systemReportOutputSchema)).not.toThrow();
    const format = zodResponseFormat(systemReportOutputSchema, 'risposta');
    expect(format.json_schema.schema).toMatchObject({ type: 'object', additionalProperties: false });
  });
});
