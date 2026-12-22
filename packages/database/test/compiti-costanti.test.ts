import * as contracts from '@iconweave/contracts';
import * as core from '@iconweave/core';
import { describe, expect, it } from 'vitest';

// Le costanti dei compiti e del battito (puntata 62) in `@iconweave/contracts` sono copie di quelle di core (i contratti
// non dipendono da core): questa prova le confronta, insieme ai compiti di aggiornamento nel registro dei modelli.

describe('costanti dei compiti: contratti = core', () => {
  it('origini, agenti, stati, compiti di aggiornamento, intervalli, motivi di salto, tetti', () => {
    expect([...contracts.AGENT_TASK_ORIGINS]).toEqual([...core.AGENT_TASK_ORIGINS]);
    expect([...contracts.AGENT_TASK_AGENT_KEYS]).toEqual([...core.AGENT_TASK_AGENT_KEYS]);
    expect([...contracts.AGENT_TASK_STATUSES]).toEqual([...core.AGENT_TASK_STATUSES]);
    expect([...contracts.AGENT_TASK_UPDATE_TASK_KEYS]).toEqual([...core.AGENT_TASK_UPDATE_TASK_KEYS]);
    expect([...contracts.HEARTBEAT_INTERVAL_VALUES]).toEqual([...core.HEARTBEAT_INTERVALS]);
    expect([...contracts.HEARTBEAT_SKIP_CODE_VALUES]).toEqual([...core.HEARTBEAT_SKIP_CODES]);
    expect({ ...contracts.AGENT_TASK_TEXT_LIMITS }).toEqual({ ...core.AGENT_TASK_LIMITS });
    // stati finali dello stato del messaggio (puntata 87)
    expect([...contracts.AGENT_TASK_FINAL_STATUSES]).toEqual([...core.FINAL_AGENT_TASK_STATUSES]);
  });

  it('motivi del contenuto delle proposte (puntata 105): contratti = core, e tra i motivi di scarto', () => {
    expect([...contracts.TASK_PROPOSAL_CONTENT_REASONS]).toEqual([...core.TASK_PROPOSAL_ISSUE_CODES]);
    for (const code of core.TASK_PROPOSAL_ISSUE_CODES) {
      expect(contracts.TASK_PROPOSAL_DISCARD_REASONS).toContain(code);
      expect(contracts.AGENT_TASK_SUBTASK_DISCARD_REASONS).toContain(code);
    }
  });

  it('i compiti di aggiornamento sono nel registro dei modelli e tra i rapporti, mai pianificabili', () => {
    for (const taskKey of core.AGENT_TASK_UPDATE_TASK_KEYS) {
      const task = core.findModelTask(taskKey);
      expect(task).toMatchObject({ agentKey: taskKey.split('.')[0], dataClass: 'confidential', needs: { structuredOutput: true } });
      expect(contracts.AGENT_REPORT_TASK_KEYS).toContain(taskKey);
      expect(contracts.SCHEDULABLE_REPORT_TASK_KEYS as readonly string[]).not.toContain(taskKey);
    }
  });
});
