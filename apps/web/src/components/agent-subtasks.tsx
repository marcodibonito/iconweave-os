// Sotto-compiti tra agenti (puntata 88): la sezione «Sotto-compiti» della scheda di un compito (figli con agente, stato,
// spesa e rimando; totale della famiglia; «Crea un sotto-compito»), il rimando al compito principale nella scheda di un
// figlio e le proposte di sotto-compiti del CEO con l'esito. Solo presentazione dei dati dell'API; titoli e testi sono
// testo semplice, mai markup. La tabella segue `.ui-card-table` (a schede sotto 56rem di riquadro).
import type { AgentTaskDetailResponse, AgentTaskStatus, TaskProposalResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { MODEL_TEXT_NOTE } from '../lib/agent-report-labels';
import {
  CHILD_NOTE,
  childCountsText,
  closeWithOpenChildrenText,
  isOpenChild,
  childrenListHref,
  FAMILY_SPENDING_NOTE,
  newSubtaskHref,
  parentHref,
  subtaskProposalOutcome,
  SUBTASKS_NOTE,
} from '../lib/agent-subtask-labels';
import { AGENT_TASK_AGENT, AGENT_TASK_STATUS, agentTaskHref, euro } from '../lib/agent-task-labels';
import { formatDateTime } from '../lib/format';
import { InfoIcon, PlusIcon } from './icons';
import { ButtonLink, Pill } from './ui';

/** Nella scheda di un figlio: a quale compito appartiene. */
export function AgentTaskParentView({ task }: { task: Pick<AgentTaskDetailResponse, 'parent'> }) {
  if (task.parent === null) return null;
  const status = AGENT_TASK_STATUS[task.parent.status];
  return (
    <div className="report-text">
      <p className="report-plain">
        <span className="ui-item-detail">Sotto-compito di: </span>
        <Link href={parentHref(task.parent.id)} className="ui-row-link">
          {task.parent.title}
        </Link>{' '}
        <span className="ui-item-detail">({AGENT_TASK_AGENT[task.parent.agentKey]})</span> <Pill tone={status.tone}>{status.label}</Pill>
      </p>
      <p className="card-note">{CHILD_NOTE}</p>
    </div>
  );
}

/** La sezione «Sotto-compiti» di un compito principale. */
export function AgentSubtasksView({ task }: { task: Pick<AgentTaskDetailResponse, 'id' | 'parent' | 'children' | 'childCounts' | 'familySpending' | 'canHaveChildren' | 'spending'> }) {
  if (task.parent !== null) return <AgentTaskParentView task={task} />;
  const counts = childCountsText(task.childCounts);
  return (
    <div className="report-text">
      <p className="card-note">{SUBTASKS_NOTE}</p>
      {task.children.length === 0 ? (
        <p className="card-note">Nessun sotto-compito.</p>
      ) : (
        <>
          {counts && (
            <p className="report-plain">
              {counts}.{' '}
              <Link href={childrenListHref(task.id)} className="ui-row-link">
                Vedili nell’elenco dei compiti
              </Link>
            </p>
          )}
          <div className="ui-table-wrap ui-card-table">
            <table className="ui-table">
              <caption className="sr-only">Sotto-compiti di questo compito</caption>
              <thead>
                <tr>
                  <th scope="col">Sotto-compito</th>
                  <th scope="col">Agente</th>
                  <th scope="col">Stato</th>
                  <th scope="col" className="ui-num">
                    Speso
                  </th>
                  <th scope="col">Ultimo aggiornamento</th>
                </tr>
              </thead>
              <tbody>
                {task.children.map((child) => {
                  const status = AGENT_TASK_STATUS[child.status];
                  return (
                    <tr key={child.id}>
                      <td data-label="Sotto-compito" className="ui-cell-item">
                        <Link href={agentTaskHref(child.id)} className="ui-row-link">
                          {child.title}
                        </Link>
                        {child.openedByDelegation && (
                          <span className="ui-cell-detail">
                            <Pill tone="accent">Aperto dal CEO con una delega</Pill>
                          </span>
                        )}
                      </td>
                      <td data-label="Agente">{AGENT_TASK_AGENT[child.agentKey]}</td>
                      <td data-label="Stato">
                        <Pill tone={status.tone}>{status.label}</Pill>
                      </td>
                      <td data-label="Speso" className="ui-num">
                        {euro(child.spending.chargedEur)}
                        {Number(child.spending.reservedEur) > 0 && <span className="ui-cell-detail">prenotato {euro(child.spending.reservedEur)}</span>}
                      </td>
                      <td data-label="Ultimo aggiornamento">{child.lastUpdate ? formatDateTime(child.lastUpdate.finishedAt ?? child.lastUpdate.requestedAt) : 'Nessuno'}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" data-label="Totale">
                    Questo compito e i suoi sotto-compiti
                  </th>
                  <td data-label="Agente">—</td>
                  <td data-label="Stato">—</td>
                  <td data-label="Speso" className="ui-num">
                    {euro(task.familySpending.chargedEur)}
                    {Number(task.familySpending.reservedEur) > 0 && <span className="ui-cell-detail">prenotato {euro(task.familySpending.reservedEur)}</span>}
                  </td>
                  <td data-label="Ultimo aggiornamento">—</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="card-note">
            Solo questo compito: {euro(task.spending.chargedEur)}. {FAMILY_SPENDING_NOTE}
          </p>
        </>
      )}
      {task.canHaveChildren ? (
        <div className="ui-button-row">
          <ButtonLink href={newSubtaskHref(task.id)} size="sm">
            <PlusIcon size={16} /> Crea un sotto-compito
          </ButtonLink>
        </div>
      ) : (
        <p className="card-note">Il compito è chiuso: non riceve sotto-compiti nuovi.</p>
      )}
    </div>
  );
}

/** Proposte di sotto-compiti di un aggiornamento del CEO, con l'esito deciso dal codice (mai dal modello). */
export function SubtaskProposalList({ proposals }: { proposals: readonly TaskProposalResponse[] }) {
  if (proposals.length === 0) return null;
  return (
    <>
      <h4 className="report-subtitle">Sotto-compiti proposti dal CEO</h4>
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE} L’esito lo decide il codice: crea la proposta, la scarta col motivo o, con una tua delega, la apre.
      </p>
      <ul className="report-findings">
        {proposals.map((proposal) => {
          const outcome = subtaskProposalOutcome(proposal);
          return (
            <li key={proposal.id} className="report-finding">
              <span className="report-finding-head">
                <Pill tone={outcome.tone}>{outcome.label}</Pill> <span className="ui-item-detail">{AGENT_TASK_AGENT[proposal.agentKey]}</span>
              </span>
              <span className="report-plain">{proposal.title}</span>
              <span className="report-plain">
                <span className="ui-item-detail">Perché: </span>
                {proposal.reason}
              </span>
              <span className="card-note">
                {outcome.text}
                {proposal.agentTaskId && (
                  <>
                    {' '}
                    <Link href={agentTaskHref(proposal.agentTaskId)} className="ui-row-link">
                      Apri il sotto-compito
                    </Link>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Nella conferma di chiusura o annullamento di un padre: quali sotto-compiti restano aperti (non si chiudono da soli). */
export function OpenChildrenNotice({ task, to }: { task: Pick<AgentTaskDetailResponse, 'children'>; to: AgentTaskStatus }) {
  const open = task.children.filter(isOpenChild);
  const text = closeWithOpenChildrenText(to, open.length);
  if (text === null) return null;
  return (
    <div className="ui-notice ui-notice-info" role="status">
      <p>{text}</p>
      <ul className="report-suggestions">
        {open.map((child) => (
          <li key={child.id} className="report-plain">
            {child.title} <span className="ui-item-detail">({AGENT_TASK_AGENT[child.agentKey]}, {AGENT_TASK_STATUS[child.status].label.toLowerCase()})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
