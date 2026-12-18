import { describe, expect, it } from 'vitest';
import {
  type AgentTaskNoticeFacts,
  DEFAULT_NOTIFICATION_SETTINGS,
  deliverableNotices,
  HEARTBEAT_SKIP_CODES,
  HEARTBEAT_SKIP_RESOLVER,
  HEARTBEAT_STOPPED_CODES,
  HEARTBEAT_STOPPED_NOTICE_MINUTES,
  kindDisabled,
  messageContent,
  NOTIFICATION_KIND_GROUP,
  NOTIFICATION_LINK_PATH,
  type NotificationFacts,
  type NotificationKind,
  notificationText,
  planNotifications,
  romeInstant,
  stillRelevant,
} from '../src/index.js';

// Avvisi Telegram dei compiti degli agenti (puntata 92): motivi del battito, chiavi, testi, superati.

const T1 = '11111111-1111-4111-8111-111111111111';
const R1 = '22222222-2222-4222-8222-222222222222';
const R2 = '33333333-3333-4333-8333-333333333333';
const S1 = '44444444-4444-4444-8444-444444444444';
const SINCE = new Date('2026-12-15T08:00:00.123Z');
const KINDS = ['task_proposal_pending', 'task_closure_pending', 'task_questions_open', 'task_heartbeat_stopped'] as const satisfies readonly NotificationKind[];
const NOW = romeInstant('2026-12-15', 10 * 60);

const tasks: AgentTaskNoticeFacts = { proposedTaskIds: [T1], closureReportIds: [R1], questionReportIds: [R2], stoppedHeartbeats: [{ skipId: S1, since: SINCE }] };
const facts = (agentTasks?: AgentTaskNoticeFacts): NotificationFacts => ({
  pendingApprovalIds: [], uncertainActions: [], failedRuns: [], emergencyStopEvents: [], digest: null, ...(agentTasks ? { agentTasks } : {}),
});
const plan = (agentTasks?: AgentTaskNoticeFacts, existing: string[] = [], settings = DEFAULT_NOTIFICATION_SETTINGS, now = NOW) =>
  planNotifications({ facts: facts(agentTasks), existingKeys: new Set(existing), settings, now });

describe('motivi del battito fermo', () => {
  it('ogni motivo di salto è classificato; avvisano solo quelli che toglie il proprietario e che nessuno segnala', () => {
    expect(Object.keys(HEARTBEAT_SKIP_RESOLVER).sort()).toEqual([...HEARTBEAT_SKIP_CODES].sort());
    expect([...HEARTBEAT_STOPPED_CODES].sort()).toEqual([
      'AGENT_BUDGET_TOO_LOW', 'AGENT_MISSING', 'BUDGET_NOT_SET', 'CALL_BUDGET_EXCEEDED', 'COST_NOT_COMPUTABLE', 'DELEGATION_NOT_VALID', 'MODEL_NOT_ASSIGNED', 'TASK_BUDGET_REACHED',
      'UPDATES_FAILING',
    ]);
    // «un'ora» nel testo è questa costante.
    expect(HEARTBEAT_STOPPED_NOTICE_MINUTES).toBe(60);
  });
});

describe('avvisi dei compiti', () => {
  it('una chiave per fatto, una volta sola; il battito per episodio', () => {
    const drafts = plan(tasks);
    const keys = [`task-proposal:${T1}`, `task-closure:${R1}`, `task-questions:${R2}`, `task-heartbeat:${S1}:${SINCE.getTime()}`];
    expect(drafts.map((d) => [d.kind, d.key, d.subjectId, d.status])).toEqual([
      ['task_proposal_pending', keys[0], T1, 'pending'],
      ['task_closure_pending', keys[1], R1, 'pending'],
      ['task_questions_open', keys[2], R2, 'pending'],
      ['task_heartbeat_stopped', keys[3], S1, 'pending'],
    ]);
    expect(plan(tasks, keys)).toEqual([]);
    const later = { ...tasks, stoppedHeartbeats: [{ skipId: S1, since: new Date(SINCE.getTime() + 1) }] };
    expect(plan(later, keys).map((d) => d.key)).toEqual([`task-heartbeat:${S1}:${SINCE.getTime() + 1}`]);
    expect(plan()).toEqual([]);
  });

  it('gruppo spegnibile; di notte aspettano le 07:00', () => {
    const off = { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: { ...DEFAULT_NOTIFICATION_SETTINGS.enabled, agent_tasks: false } };
    expect(DEFAULT_NOTIFICATION_SETTINGS.enabled.agent_tasks).toBe(true);
    expect(plan(tasks, [], off).every((d) => d.status === 'skipped')).toBe(true);
    const night = romeInstant('2026-12-15', 22 * 60);
    const drafts = plan(tasks, [], DEFAULT_NOTIFICATION_SETTINGS, night);
    for (const kind of KINDS) {
      expect(NOTIFICATION_KIND_GROUP[kind]).toBe('agent_tasks');
      expect(kindDisabled(kind, off)).toBe(true);
    }
    expect(new Set(drafts.map((d) => d.dueAt.toISOString()))).toEqual(new Set([romeInstant('2026-12-16', 7 * 60).toISOString()]));
    expect(deliverableNotices(drafts.map((d, i) => ({ id: String(i), kind: d.kind, dueAt: d.dueAt })), night, DEFAULT_NOTIFICATION_SETTINGS)).toEqual([]);
  });

  it('decisi, risposti o ripartiti ⇒ superati; il battito si riconosce dalla chiave, non dalla riga', () => {
    const notices = plan(tasks).map((d) => ({ kind: d.kind, subjectId: d.subjectId, key: d.key }));
    const none: AgentTaskNoticeFacts = { proposedTaskIds: [], closureReportIds: [], questionReportIds: [], stoppedHeartbeats: [] };
    for (const notice of notices) {
      expect(stillRelevant(notice, facts(tasks)), notice.kind).toBe(true);
      expect(stillRelevant(notice, facts(none)), notice.kind).toBe(false);
      expect(stillRelevant(notice, facts()), notice.kind).toBe(false);
    }
    const stopped = notices[3] as (typeof notices)[number];
    expect(stillRelevant(stopped, facts({ ...none, stoppedHeartbeats: [{ skipId: S1, since: new Date(SINCE.getTime() + 1) }] }))).toBe(false);
    expect(stillRelevant({ kind: 'task_heartbeat_stopped', subjectId: S1 }, facts(tasks))).toBe(false);
  });

  it('T08 · testi fissi, singolare e plurale, con i soli rimandi costanti', () => {
    const text = (count: number) =>
      notificationText(messageContent(KINDS.flatMap((kind) => Array.from({ length: count }, (_, i) => ({ kind, subjectId: `${i}-<b>titolo</b>`, digest: null })))), 'https://os.example.it');
    expect(text(1).split('\n')).toEqual([
      'Iconweave OS',
      'Un compito proposto aspetta la tua decisione. https://os.example.it/compiti',
      'Una chiusura proposta aspetta la tua decisione. https://os.example.it/compiti?chiusura=true',
      'In un compito ci sono domande che aspettano una tua risposta. https://os.example.it/compiti?domande=true',
      "Il battito di un compito è fermo da almeno un'ora: riparte solo con un tuo intervento. https://os.example.it/impostazioni/battito",
    ]);
    expect(text(3).split('\n')).toEqual([
      'Iconweave OS',
      '3 compiti proposti aspettano la tua decisione. https://os.example.it/compiti',
      '3 chiusure proposte aspettano la tua decisione. https://os.example.it/compiti?chiusura=true',
      'In 3 compiti ci sono domande che aspettano una tua risposta. https://os.example.it/compiti?domande=true',
      "Il battito di 3 compiti è fermo da almeno un'ora: riparte solo con un tuo intervento. https://os.example.it/impostazioni/battito",
    ]);
    // I soli indirizzi con un filtro sono questi due, scritti per intero.
    expect(Object.values(NOTIFICATION_LINK_PATH).filter((path) => path.includes('?')).sort()).toEqual(['/compiti?chiusura=true', '/compiti?domande=true']);
  });
});
