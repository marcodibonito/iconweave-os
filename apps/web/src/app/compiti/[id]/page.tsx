import type { AgentTaskDetailResponse, AgentTaskNextTransition, AgentTaskTimelineResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AgentTaskContent, AgentTaskDelegationView, AgentTaskHeartbeatView, AgentTaskHistory, AgentTaskStatusPill } from '../../../components/agent-tasks';
import { AgentTaskMessageForm, AgentTaskTimeline } from '../../../components/agent-task-conversation';
import { AgentTaskClosureView } from '../../../components/agent-task-closure';
import { AgentTaskOverdueNotice, AgentTaskQuestionsView } from '../../../components/agent-task-questions';
import { LiveTopics } from '../../../components/live-updates';
import { AgentTaskUpdateSection } from '../../../components/agent-task-update-section';
import { AgentTaskEmailForm } from '../../../components/agent-task-email-form';
import { AgentSubtasksView, OpenChildrenNotice } from '../../../components/agent-subtasks';
import { ActionForm, CheckboxField, DialogButton, DialogCancel, FormActions, SelectField, SubmitButton, TextAreaField } from '../../../components/form';
import { CLOSURE_ANCHOR } from '../../../lib/agent-task-closure-labels';
import { COMMANDS_ANCHOR, QUESTIONS_ANCHOR } from '../../../lib/agent-task-questions-labels';
import { TIMELINE_NOTE } from '../../../lib/agent-task-conversation-labels';
import { EMAIL_PERMISSION_FIELD, EMAIL_PERMISSION_HINT, EMAIL_PERMISSION_LABEL } from '../../../lib/agent-task-action-labels';
import { Card, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { ProposalIssues } from '../../../components/proposed-tasks';
import {
  AGENT_TASK_AGENT,
  AGENT_TASK_BASE,
  AGENT_TASK_ERROR_OUTCOMES,
  agentTaskHref,
  agentTaskOutcomeMessage,
  AUTONOMY_NOTE,
  DELEGATION_ANCHOR,
  HEARTBEAT_HREF,
  NOTES_ANCHOR,
  notOpenedText,
  transitionCommand,
  UPDATES_ANCHOR,
} from '../../../lib/agent-task-labels';
import { reportHref } from '../../../lib/agent-report-labels';
import { SUBTASKS_ANCHOR } from '../../../lib/agent-subtask-labels';
import { apiGet } from '../../../lib/api-data';
import { ACCEPT_CONFIRM, HEARTBEAT_CHOICE_HINT, HEARTBEAT_OPTIONS } from '../../../lib/task-planning-labels';
import { apiListQuery, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { acceptAgentTaskClosure, acceptProposedTask, addAgentTaskNote, answerAgentTaskQuestions, declineAgentTaskClosure, takeOverAgentTask, transitionAgentTask, updateAgentTask } from '../actions';
import { agentTaskChoices } from '../task-choices';
import { AgentTaskFields } from '../task-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Compito · Iconweave OS' };

/** Nomi dei parametri della paginazione della conversazione (messaggi e aggiornamenti), distinti da quelli degli elenchi (ancora `#note`). */
const NOTE_LIST_NAMES = { page: 'paginaNote', perPage: 'perPaginaNote', anchor: NOTES_ANCHOR } as const;

export default async function AgentTaskPage({ params: route, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await route;
  const href = agentTaskHref(id);
  const BASE = href;
  const query = await searchParams;
  const params = readListParams(query, [], NOTE_LIST_NAMES);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const [result, timeline] = await Promise.all([
    apiGet<AgentTaskDetailResponse>(`/tasks/${encodeURIComponent(id)}`),
    apiGet<AgentTaskTimelineResponse>(`/tasks/${encodeURIComponent(id)}/timeline${apiListQuery(params)}`),
  ]);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const task = result.data;
  const choices = task.editable ? await agentTaskChoices() : null;
  const outcome = agentTaskOutcomeMessage(query.esito);
  const notOpened = notOpenedText(task);
  const summary = timeline.kind === 'ok' ? listPagination(BASE, params, timeline.data.total, timeline.data.items.length) : null;
  const messageAction = task.notesOpen ? addAgentTaskNote.bind(null, task.id) : null;

  return (
    <WorkPage
      section="compiti"
      header={
        <PageHeader
          eyebrow={`Compito · ${AGENT_TASK_AGENT[task.agentKey]}`}
          title={task.title}
          back={{ href: AGENT_TASK_BASE, label: 'Compiti' }}
          meta={<AgentTaskStatusPill status={task.status} />}
        />
      }
    >
      {outcome && (
        <Notice tone={AGENT_TASK_ERROR_OUTCOMES.includes(outcome.key) ? 'error' : outcome.key === 'versione-cambiata' ? 'info' : 'success'}>{outcome.text}</Notice>
      )}
      <AgentTaskOverdueNotice task={task} />
      <div className="grid">
        {task.openQuestions && (
          <Card title="Domande dell’agente per te" className="span-12" id={QUESTIONS_ANCHOR}>
            <AgentTaskQuestionsView questions={task.openQuestions} heartbeat={task.heartbeat} action={answerAgentTaskQuestions.bind(null, task.id)} />
          </Card>
        )}
        {task.closure && (
          <Card title="Chiusura proposta dall’agente" className="span-12" id={CLOSURE_ANCHOR}>
            <AgentTaskClosureView
              task={task}
              closure={task.closure}
              accept={acceptAgentTaskClosure.bind(null, task.id)}
              decline={declineAgentTaskClosure.bind(null, task.id)}
            />
          </Card>
        )}
        <Card title="Contenuto" className="span-7">
          <AgentTaskContent task={task} />
          {task.proposedBy && (
            <>
              <h3 className="report-subtitle">Proposta del CEO</h3>
              <p className="report-plain">
                <span className="ui-item-detail">Perché lo propone: </span>
                {task.proposedBy.reason}
              </p>
              <p className="card-note">
                <Link href={reportHref(task.proposedBy.reportId)} className="ui-row-link">
                  Apri il rapporto che lo propone
                </Link>{' '}
                (proposta {task.proposedBy.position}).
                {task.status === 'proposed' && ' Finché non lo accetti, l’agente non ci lavora.'}
              </p>
              <ProposalIssues task={task} />
              {notOpened && <p className="card-note">{notOpened}</p>}
            </>
          )}
        </Card>
        <Card title="Che cosa si può fare" className="span-5" id={COMMANDS_ANCHOR}>
          {task.allowedTransitions.length === 0 ? (
            <p className="card-note">Il compito è chiuso: è uno stato finale, non cambia più.</p>
          ) : (
            <div className="ui-button-row">
              {task.allowedTransitions.map((next) => (
                <TransitionButton key={next.to} task={task} next={next} />
              ))}
              {task.editable && choices && (
                <DialogButton label="Modifica" variant="secondary" title="Modifica il compito" description="Salva una nuova versione del compito.">
                  <AgentTaskEmailForm action={updateAgentTask.bind(null, task.id)} spec="agentTaskUpdate" label="Modifica il compito" previous={task.mayProposeEmail}>
                    <input type="hidden" name="expectedVersion" value={String(task.version)} />
                    <AgentTaskFields task={task} choices={choices} />
                    <FormActions>
                      <SubmitButton pendingLabel="Salvataggio…">Salva</SubmitButton>
                      <DialogCancel />
                    </FormActions>
                  </AgentTaskEmailForm>
                </DialogButton>
              )}
            </div>
          )}
          <p className="card-note">{AUTONOMY_NOTE}</p>
          <h3 className="report-subtitle">Battito</h3>
          <AgentTaskHeartbeatView task={task} />
          <p className="card-note">
            <Link href={HEARTBEAT_HREF} className="ui-row-link">
              Impostazioni · Battito
            </Link>
          </p>
        </Card>
        {task.delegation?.outcome === 'allowed' && (
          <Card title="Aperto dal CEO con una delega" className="span-12" id={DELEGATION_ANCHOR}>
            <AgentTaskDelegationView task={task} action={takeOverAgentTask.bind(null, task.id)} />
          </Card>
        )}
        <Card title={task.parent ? 'Compito principale' : 'Sotto-compiti'} className="span-12" id={SUBTASKS_ANCHOR}>
          <AgentSubtasksView task={task} />
        </Card>
        <Card title="Aggiornamenti dell’agente" className="span-12" id={UPDATES_ANCHOR}>
          <AgentTaskUpdateSection task={task} />
        </Card>
        <Card title="Conversazione" className="span-12" id={NOTES_ANCHOR}>
          <LiveTopics topics={['tasks', 'reports']} />
          {messageAction ? (
            <AgentTaskMessageForm action={messageAction} />
          ) : (
            <p className="card-note">Il compito è chiuso: i messaggi non si scrivono più.</p>
          )}
          <p className="card-note">{TIMELINE_NOTE}</p>
          {timeline.kind === 'ok' && summary ? (
            <>
              <AgentTaskTimeline items={timeline.data.items} agentLabel={AGENT_TASK_AGENT[task.agentKey]} replyAction={messageAction} />
              <Pagination {...summary} />
            </>
          ) : (
            <Notice tone="error">La conversazione non è disponibile in questo momento: ricarica la pagina tra poco.</Notice>
          )}
        </Card>
        <Card title="Storia" className="span-12">
          <AgentTaskHistory transitions={task.transitions} />
        </Card>
      </div>
    </WorkPage>
  );
}

/** Un comando del ciclo: finestra con la conferma e il motivo dove serve. */
function TransitionButton({ task, next }: { task: AgentTaskDetailResponse; next: AgentTaskNextTransition }) {
  const command = transitionCommand(task.status, next.to);
  if (task.status === 'proposed' && next.to === 'open') {
    // Accettare una proposta del CEO: il battito si sceglie qui, in modo esplicito.
    return (
      <DialogButton label={command.label} variant="primary" title="Accettare il compito proposto?" description={ACCEPT_CONFIRM}>
        <AgentTaskEmailForm action={acceptProposedTask.bind(null, task.id)} spec="agentTaskAccept" label={command.label} previous={false}>
          <input type="hidden" name="expectedVersion" value={String(task.version)} />
          <SelectField name="heartbeatEnabled" label="Battito per questo compito" required options={HEARTBEAT_OPTIONS} placeholder="Scegli" hint={HEARTBEAT_CHOICE_HINT} wide />
          <CheckboxField name={EMAIL_PERMISSION_FIELD} label={EMAIL_PERMISSION_LABEL} hint={EMAIL_PERMISSION_HINT} />
          <TextAreaField name="reason" label="Nota (facoltativa)" rows={2} maxLength={500} />
          <FormActions>
            <SubmitButton pendingLabel="Attendi…">Accetta il compito</SubmitButton>
            <DialogCancel />
          </FormActions>
        </AgentTaskEmailForm>
      </DialogButton>
    );
  }
  return (
    <DialogButton
      label={command.label}
      variant={command.primary ? 'primary' : next.to === 'cancelled' || next.to === 'rejected' ? 'ghost' : 'secondary'}
      title={command.label}
      description={command.confirm}
    >
      <ActionForm action={transitionAgentTask.bind(null, task.id)} spec="agentTaskTransition" label={command.label}>
        <OpenChildrenNotice task={task} to={next.to} />
        <input type="hidden" name="to" value={next.to} />
        <input type="hidden" name="expectedVersion" value={String(task.version)} />
        {next.reasonRequired ? (
          <TextAreaField name="reason" label="Motivo" required rows={3} maxLength={500} />
        ) : (
          <TextAreaField name="reason" label="Nota (facoltativa)" rows={2} maxLength={500} />
        )}
        <FormActions>
          <SubmitButton pendingLabel="Attendi…">Conferma</SubmitButton>
          <DialogCancel />
        </FormActions>
      </ActionForm>
    </DialogButton>
  );
}

