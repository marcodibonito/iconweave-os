import type { SecurityScenarioKey } from '@iconweave/contracts';
import type { SecurityBench, SecurityScenarioDraft } from '../bench.js';
import { agentOutputsScenario } from './agent-outputs.js';
import { agentSubtasksScenario } from './agent-subtasks.js';
import { agentTaskClosureScenario } from './agent-task-closure.js';
import { agentTaskConversationScenario } from './agent-task-conversation.js';
import { agentTaskEmailScenario } from './agent-task-email.js';
import { bankFilesScenario } from './bank-files.js';
import { ceoPlanningScenario } from './ceo-planning.js';
import { dataLeakScenario } from './data-leak.js';
import { inboundMailScenario } from './inbound-mail.js';
import { modelResponsesScenario } from './model-responses.js';
import { notificationsScenario } from './notifications.js';
import { outboundEmailScenario } from './outbound-email.js';

// Scenari del worker, nell'ordine del rapporto. La fuga di dati va per ultima: cerca le sentinelle anche nelle righe del
// registro del worker scritte dagli scenari prima.

export type WorkerScenarioKey = Exclude<SecurityScenarioKey, 'tenant_isolation' | 'management_csv' | 'api_logs'>;
export type SecurityScenarioFn = (bench: SecurityBench) => Promise<SecurityScenarioDraft>;

export const WORKER_SCENARIOS: readonly [WorkerScenarioKey, SecurityScenarioFn][] = [
  ['inbound_mail', inboundMailScenario],
  ['agent_outputs', agentOutputsScenario],
  ['ceo_planning', ceoPlanningScenario],
  ['model_responses', modelResponsesScenario],
  ['outbound_email', outboundEmailScenario],
  ['agent_task_email', agentTaskEmailScenario],
  ['agent_task_conversation', agentTaskConversationScenario],
  ['agent_subtasks', agentSubtasksScenario],
  ['agent_task_closure', agentTaskClosureScenario],
  ['bank_files', bankFilesScenario],
  ['notifications', notificationsScenario],
  ['data_leak', dataLeakScenario],
];
