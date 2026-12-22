// Compiti proposti dal CEO in `/compiti` (Prompt 2 della puntata 62): il gruppo «Proposti dal CEO» in cima, con per
// ognuno agente, titolo, motivo della proposta come testo semplice, collegamento e rimando al rapporto che l'ha proposto,
// e i due comandi del proprietario: «Accetta» (con la scelta esplicita del battito nella conferma) e «Rifiuta» (con il
// motivo obbligatorio). Le transizioni le decide l'API; qui solo i moduli. Senza proposte, una frase e il rimando alla
// richiesta. Il riquadro «Chiedi proposte al CEO» riprende la verifica preventiva e il pulsante di `/rapporti`.
import type { AgentReportPreflightResponse, AgentTaskResponse, PolicyLimitsResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { parentHref } from '../lib/agent-subtask-labels';
import type { FormState } from '../lib/form-state';
import { reportHref, reportTask } from '../lib/agent-report-labels';
import { AGENT_TASK_AGENT, agentTaskHref, LINK_KIND, notOpenedText } from '../lib/agent-task-labels';
import { formatDateTime } from '../lib/format';
import {
  ACCEPT_CONFIRM,
  HEARTBEAT_CHOICE_HINT,
  HEARTBEAT_OPTIONS,
  PLANNING_LIMITS_NOTE,
  PLANNING_TASK,
  PROPOSAL_ISSUES_NOTE,
  PROPOSED_GROUP_ANCHOR,
  proposalIssueText,
  REJECT_CONFIRM,
} from '../lib/task-planning-labels';
import { reportTaskCardHref } from '../lib/report-task-card';
import { taskProposalCapText } from '../lib/task-proposal-cap-labels';
import { ReportPreflight, ReportRequestButton } from './agent-reports';
import { CollapsibleCard } from './collapsible-card';
import { AgentTaskEmailForm } from './agent-task-email-form';
import { ActionForm, CheckboxField, DialogButton, DialogCancel, FormActions, SelectField, SubmitButton, TextAreaField } from './form';
import { EMAIL_PERMISSION_FIELD, EMAIL_PERMISSION_HINT, EMAIL_PERMISSION_LABEL } from '../lib/agent-task-action-labels';
import { Card, Notice, Pill } from './ui';

type TaskAction = (id: string, form: FormData) => Promise<FormState>;

function AcceptButton({ task, action }: { task: AgentTaskResponse; action: TaskAction }) {
  return (
    <DialogButton label="Accetta" variant="primary" title="Accettare il compito proposto?" description={ACCEPT_CONFIRM}>
      <AgentTaskEmailForm action={action.bind(null, task.id)} spec="agentTaskAccept" label={`Accetta «${task.title}»`} previous={false}>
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

function RejectButton({ task, action }: { task: AgentTaskResponse; action: TaskAction }) {
  return (
    <DialogButton label="Rifiuta" variant="ghost" title="Rifiutare il compito proposto?" description={REJECT_CONFIRM}>
      <ActionForm action={action.bind(null, task.id)} spec="agentTaskTransition" label={`Rifiuta «${task.title}»`}>
        <input type="hidden" name="to" value="rejected" />
        <input type="hidden" name="expectedVersion" value={String(task.version)} />
        <TextAreaField name="reason" label="Motivo" required rows={3} maxLength={500} hint="Resta nella storia del compito." />
        <FormActions>
          <SubmitButton pendingLabel="Attendi…">Rifiuta il compito</SubmitButton>
          <DialogCancel />
        </FormActions>
      </ActionForm>
    </DialogButton>
  );
}

/**
 * Avvisi su una proposta del CEO ancora in attesa (puntata 105), dall'API: le stesse regole che scartano le proposte nuove,
 * calcolate adesso. Non bloccano: «Accetta» resta disponibile. Frasi e titoli sono testo semplice.
 */
export function ProposalIssues({ task }: { task: Pick<AgentTaskResponse, 'proposalIssues'> }) {
  const issues = task.proposalIssues;
  if (issues === null || issues.length === 0) return null;
  return (
    <div className="proposal-issues">
      <Notice tone="info">
        {issues.length === 1 ? 'Da guardare prima di decidere:' : `${issues.length} cose da guardare prima di decidere:`}
      </Notice>
      <ul className="proposal-issues-list">
        {issues.map((issue, index) => {
          const { text, quote, taskId } = proposalIssueText(issue);
          return (
            <li key={`${issue.code}-${index}`} className="report-plain">
              {taskId !== null ? (
                <>
                  {text}:{' '}
                  <Link href={agentTaskHref(taskId)} className="ui-row-link">
                    «{quote}»
                  </Link>
                  .
                </>
              ) : (
                <>
                  {text}
                  {quote !== null && <span className="ui-item-detail"> Frase trovata: «{quote}».</span>}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="card-note">{PROPOSAL_ISSUES_NOTE}</p>
    </div>
  );
}

/** Un compito proposto: dati della proposta e comandi. */
function ProposedTaskItem({ task, accept, reject }: { task: AgentTaskResponse; accept: TaskAction; reject: TaskAction }) {
  const notOpened = notOpenedText(task);
  return (
    <li className="proposed-task">
      <div className="proposed-task-head">
        <Pill tone="accent">{AGENT_TASK_AGENT[task.agentKey]}</Pill>
        <Link href={agentTaskHref(task.id)} className="ui-row-link proposed-task-title">
          {task.title}
        </Link>
      </div>
      {task.description && <p className="report-plain">{task.description}</p>}
      {task.proposedBy && (
        <p className="report-plain">
          <span className="ui-item-detail">Perché lo propone: </span>
          {task.proposedBy.reason}
        </p>
      )}
      <ProposalIssues task={task} />
      {notOpened && <p className="card-note">{notOpened}</p>}
      <p className="ui-item-detail">
        {task.parentTaskId !== null && (
          <>
            <Link href={parentHref(task.parentTaskId)} className="ui-row-link">
              Sotto-compito: apri il compito principale
            </Link>
            {' · '}
          </>
        )}
        {task.link && (
          <>
            {LINK_KIND[task.link.kind].label}:{' '}
            <Link href={LINK_KIND[task.link.kind].href(task.link.id)} className="ui-row-link">
              {task.link.title ?? 'senza titolo'}
            </Link>
            {' · '}
          </>
        )}
        Proposto il {formatDateTime(task.createdAt)}
        {task.proposedBy && (
          <>
            {' · '}
            <Link href={reportHref(task.proposedBy.reportId)} className="ui-row-link">
              Rapporto che lo propone
            </Link>
          </>
        )}
      </p>
      <div className="ui-button-row">
        <AcceptButton task={task} action={accept} />
        <RejectButton task={task} action={reject} />
      </div>
    </li>
  );
}

/** Il gruppo «Proposti dal CEO»: sempre in cima a `/compiti`, anche con i filtri. */
export function ProposedTasksGroup({
  tasks,
  total,
  failed,
  accept,
  reject,
  limits,
}: {
  tasks: readonly AgentTaskResponse[];
  total: number;
  failed: boolean;
  accept: TaskAction;
  reject: TaskAction;
  limits: Pick<PolicyLimitsResponse, 'dailyTaskProposalCap' | 'dailyTaskProposalCapIsProposed'> | null;
}) {
  return (
    <Card title="Proposti dal CEO" id={PROPOSED_GROUP_ANCHOR}>
      {failed ? (
        <Notice tone="error">Non riesco a leggere ora i compiti proposti: ricarica la pagina tra poco.</Notice>
      ) : tasks.length === 0 ? (
        <p className="card-note">Nessun compito proposto dal CEO aspetta la tua decisione.</p>
      ) : (
        <>
          <p className="card-note">
            {total === 1 ? 'Un compito proposto aspetta' : `${total} compiti proposti aspettano`} la tua decisione: finché non lo accetti, l’agente non ci lavora.
            {total > tasks.length && ` Qui i ${tasks.length} più recenti; gli altri con il filtro «Proposto».`}
          </p>
          <ul className="proposed-tasks">
            {tasks.map((task) => (
              <ProposedTaskItem key={task.id} task={task} accept={accept} reject={reject} />
            ))}
          </ul>
        </>
      )}
      {limits && <p className="card-note">{taskProposalCapText(limits)}</p>}
    </Card>
  );
}

/** «Chiedi proposte al CEO»: chiusa per difetto, aperta da sola con una richiesta in corso o una verifica non riuscita. */
export function TaskPlanningRequestCard({
  preflight,
  action,
}: {
  preflight: AgentReportPreflightResponse | null;
  action: (form: FormData) => Promise<FormState | undefined>;
}) {
  const task = reportTask(PLANNING_TASK);
  const pending = preflight?.pending ?? null;
  return (
    <CollapsibleCard
      title="Chiedi proposte al CEO"
      defaultOpen={preflight === null || pending !== null}
      status={
        preflight === null ? (
          <Pill tone="danger">Verifica non riuscita</Pill>
        ) : pending ? (
          <Pill tone="medium">{pending.status === 'queued' ? 'Proposte in coda' : 'Proposte in preparazione'}</Pill>
        ) : (
          <Pill tone={preflight.canStart ? 'success' : 'neutral'}>{preflight.canStart ? 'Può partire' : 'Richiesta spenta'}</Pill>
        )
      }
    >
      <p className="card-note">{task.intro}</p>
      {preflight ? (
        <>
          <ReportPreflight preflight={preflight} />
          <div className="report-request">
            <ReportRequestButton preflight={preflight} action={action} />
          </div>
          {pending && (
            <p className="card-note" role="status">
              <Link href={reportHref(pending.id)} className="ui-row-link">
                Segui il rapporto in corso
              </Link>
              : la pagina si aggiorna da sola.
            </p>
          )}
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe le proposte: riprova più tardi.</Notice>
      )}
      <p className="card-note">{PLANNING_LIMITS_NOTE}</p>
      <p className="card-note">
        Pianificazione e storico delle proposte in{' '}
        <Link href={reportTaskCardHref(PLANNING_TASK)} className="ui-row-link">
          Rapporti
        </Link>
        .
      </p>
    </CollapsibleCard>
  );
}
