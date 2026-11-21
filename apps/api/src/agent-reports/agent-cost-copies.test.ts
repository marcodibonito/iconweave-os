import {
  AGENT_COST_REASON_CODE_VALUES,
  AGENT_REPORT_VERDICT_NOTE_MAX,
  AGENT_REPORT_VERDICT_VALUES,
  MANUAL_BASELINE_MAX_MINUTES,
  MANUAL_BASELINE_TEXT_MAX,
} from '@iconweave/contracts';
import {
  AGENT_COST_REASON_CODES,
  AGENT_REPORT_VERDICT_NOTE_MAX as CORE_NOTE_MAX,
  AGENT_REPORT_VERDICTS,
  MANUAL_BASELINE_MAX_MINUTES as CORE_MAX_MINUTES,
  MANUAL_BASELINE_TEXT_MAX as CORE_TEXT_MAX,
} from '@iconweave/core';
import { describe, expect, it } from 'vitest';

// I contratti non dipendono da core: le costanti del costo degli agenti sono copie, e questa prova le tiene uguali.
describe('copie delle costanti del costo degli agenti', () => {
  it('esiti del giudizio, motivi degli indicatori e limiti uguali a quelli di core', () => {
    expect([...AGENT_REPORT_VERDICT_VALUES]).toEqual([...AGENT_REPORT_VERDICTS]);
    expect([...AGENT_COST_REASON_CODE_VALUES]).toEqual([...AGENT_COST_REASON_CODES]);
    expect(MANUAL_BASELINE_MAX_MINUTES).toBe(CORE_MAX_MINUTES);
    expect(MANUAL_BASELINE_TEXT_MAX).toBe(CORE_TEXT_MAX);
    expect(AGENT_REPORT_VERDICT_NOTE_MAX).toBe(CORE_NOTE_MAX);
  });
});
