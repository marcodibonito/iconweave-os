// Compiti degli agenti e battito (migrazione 0060): tabella dell'elenco, contenuto della scheda, storia, note, riepiloghi
// del battito. Solo presentazione dei dati dell'API, con le parole di `lib/agent-task-labels.ts`; ogni testo scritto dal
// proprietario è testo semplice, mai markup. Le tabelle seguono `.ui-card-table` (a schede con le etichette sotto
// 56rem; l'elenco dei compiti sotto 72rem, `.task-table`).
import type {
  AgentTaskAgentKey,
  AgentTaskDetailResponse,
  AgentTaskHeartbeatResponse,
  AgentTaskHeartbeatVersionResponse,
  AgentTaskNoteResponse,
  AgentTaskResponse,
  AgentTaskStatus,
  AgentTaskTransitionResponse,
  AgentTaskUpdateFailures,
} from '@iconweave/contracts';
import Link from 'next/link';
import { Fragment } from 'react';
import { childCountsText, childrenListHref, parentHref } from '../lib/agent-subtask-labels';
import { CLOSURE_ANCHOR, CLOSURE_HISTORY_TEXT, CLOSURE_PENDING_LABEL } from '../lib/agent-task-closure-labels';
import { QUESTIONS_OPEN_LABEL, waitingMessagesText } from '../lib/agent-task-conversation-labels';
import { OVERDUE_LABEL, QUESTIONS_ANCHOR } from '../lib/agent-task-questions-labels';
import { reportHref } from '../lib/agent-report-labels';
import { failuresWaitText, updateFailuresText } from '../lib/agent-task-failure-labels';
import { permissionText } from '../lib/agent-task-action-labels';
import {
  AGENT_TASK_AGENT,
  AGENT_TASK_STATUS,
  agentTaskHref,
  agentTaskOriginText,
  deadlineText,
  ESTIMATE_NOTE,
  euro,
  type HeartbeatSkipText,
  intervalText,
  LINK_KIND,
  skipText,
  TAKE_OVER_CONFIRM,
} from '../lib/agent-task-labels';
import { delegationHoldText } from '../lib/delegation-codes';
import { DELEGATIONS_HREF } from '../lib/delegation-labels';
import { formatDate, formatDateTime } from '../lib/format';
import { centsText } from '../lib/governance-labels';
import { originLabel } from '../lib/report-schedule-labels';
import { ActionForm, type ServerFormAction, SubmitButton } from './form';
import { DataList, Pill } from './ui';

export function AgentTaskStatusPill({ status }: { status: AgentTaskStatus }) {
  const label = AGENT_TASK_STATUS[status];
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

function LinkView({ link }: { link: AgentTaskResponse['link'] }) {
  if (!link) return <>—</>;
  const kind = LINK_KIND[link.kind];
  return (
    <>
      {kind.label}:{' '}
      <Link href={kind.href(link.id)} className="ui-row-link">
        {link.title ?? 'senza titolo'}
      </Link>
    </>
  );
}

function SpendingView({ spending }: { spending: AgentTaskResponse['spending'] }) {
  return (
    <>
      {euro(spending.chargedEur)} addebitati, {euro(spending.reservedEur)} prenotati
      {spending.maxCostEur !== null && <> su un tetto di {euro(spending.maxCostEur)}</>}
      {spending.reached && (
        <>
          {' '}
          <Pill tone="danger">Tetto raggiunto</Pill>
        </>
      )}
    </>
  );
}

/** Elenco dei compiti: titolo, agente con l'origine sotto, stato con il battito sotto, scadenza, spesa, ultimo
 * aggiornamento. Sei colonne e la forma a schede fino a 72rem di riquadro (`.task-table`): a nessuna larghezza la tabella
 * scorre di lato. */
export function AgentTaskTable({ items }: { items: readonly AgentTaskResponse[] }) {
  return (
    <div className="ui-table-wrap ui-card-table task-table">
      <table className="ui-table">
        <caption className="sr-only">Compiti degli agenti, dal più recente</caption>
        <thead>
          <tr>
            <th scope="col">Compito</th>
            <th scope="col">Agente</th>
            <th scope="col">Stato</th>
            <th scope="col">Scadenza</th>
            <th scope="col" className="ui-num">
              Speso
            </th>
            <th scope="col">Ultimo aggiornamento</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const due = deadlineText(item.daysToDeadline);
            return (
              <tr key={item.id}>
                <td data-label="Compito" className="ui-cell-item">
                  <Link href={agentTaskHref(item.id)} className="ui-row-link">
                    {item.title}
                  </Link>
                  {item.link && (
                    <span className="ui-cell-detail">
                      {LINK_KIND[item.link.kind].label}: {item.link.title ?? 'senza titolo'}
                    </span>
                  )}
                  {item.closurePending && (
                    <span className="ui-cell-detail">
                      <Link href={`${agentTaskHref(item.id)}#${CLOSURE_ANCHOR}`} className="ui-row-link">
                        <Pill tone="accent">{CLOSURE_PENDING_LABEL}</Pill>
                      </Link>
                    </span>
                  )}
                  {item.questionsOpen && (
                    <span className="ui-cell-detail">
                      <Link href={`${agentTaskHref(item.id)}#${QUESTIONS_ANCHOR}`} className="ui-row-link">
                        <Pill tone="warning">{QUESTIONS_OPEN_LABEL}</Pill>
                      </Link>
                    </span>
                  )}
                  {waitingMessagesText(item.waitingMessages) && (
                    <span className="ui-cell-detail">
                      <Pill tone="warning">{waitingMessagesText(item.waitingMessages)}</Pill>
                    </span>
                  )}
                  {item.parentTaskId !== null && (
                    <span className="ui-cell-detail">
                      <Link href={parentHref(item.parentTaskId)} className="ui-row-link">
                        Sotto-compito: apri il compito principale
                      </Link>
                    </span>
                  )}
                  {childCountsText(item.childCounts) && (
                    <span className="ui-cell-detail">
                      <Link href={childrenListHref(item.id)} className="ui-row-link">
                        {childCountsText(item.childCounts)}
                      </Link>
                    </span>
                  )}
                </td>
                <td data-label="Agente">
                  {AGENT_TASK_AGENT[item.agentKey]}
                  <span className="ui-cell-detail">
                    {item.delegation?.outcome === 'allowed' ? <Pill tone="accent">{agentTaskOriginText(item)}</Pill> : agentTaskOriginText(item)}
                  </span>
                </td>
                <td data-label="Stato">
                  <AgentTaskStatusPill status={item.status} />
                  <span className="ui-cell-detail">
                    {item.delegation?.hold ? <Pill tone="warning">Battito fermo: {delegationHoldText(item.delegation.hold).label.toLowerCase()}</Pill> : `Battito ${item.heartbeatEnabled ? 'acceso' : 'spento'}`}
                  </span>
                </td>
                <td data-label="Scadenza">
                  {item.deadline ? formatDate(item.deadline) : '—'}
                  {item.overdue ? (
                    <span className="ui-cell-detail">
                      <Pill tone="danger">{due ?? OVERDUE_LABEL}</Pill>
                    </span>
                  ) : (
                    due && item.deadline && <span className="ui-cell-detail">{due}</span>
                  )}
                </td>
                <td data-label="Speso" className="ui-num">
                  {euro(item.spending.chargedEur)}
                  {item.spending.reached && (
                    <span className="ui-cell-detail">
                      <Pill tone="danger">Tetto raggiunto</Pill>
                    </span>
                  )}
                </td>
                <td data-label="Ultimo aggiornamento">
                  {item.lastUpdate ? (
                    <Link href={reportHref(item.lastUpdate.id)} className="ui-row-link">
                      {formatDateTime(item.lastUpdate.requestedAt)}
                    </Link>
                  ) : (
                    'Nessuno'
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Contenuto della scheda: descrizione come testo semplice e i dati del compito. */
export function AgentTaskContent({ task }: { task: AgentTaskDetailResponse }) {
  const due = deadlineText(task.daysToDeadline);
  return (
    <>
      <p className="report-plain">{task.description}</p>
      <DataList
        items={[
          { label: 'Agente', value: AGENT_TASK_AGENT[task.agentKey] },
          { label: 'Origine', value: agentTaskOriginText(task) },
          { label: 'Scadenza', value: task.deadline ? `${formatDate(task.deadline)}${due ? ` (${due})` : ''}` : 'Nessuna' },
          { label: 'Collegato a', value: <LinkView link={task.link} /> },
          { label: 'Spesa dei modelli', value: <SpendingView spending={task.spending} /> },
          { label: 'Battito del compito', value: task.heartbeatEnabled ? 'Acceso' : 'Spento' },
          { label: 'Può proporre email', value: permissionText(task.mayProposeEmail) },
          { label: 'Creato', value: formatDateTime(task.createdAt) },
          { label: 'Versione', value: String(task.version) },
        ]}
      />
    </>
  );
}

/** Compito aperto dal CEO con una delega: delega e tetto impegnato, perché il battito è fermo, «Prendi in carico». */
export function AgentTaskDelegationView({ task, action }: { task: Pick<AgentTaskResponse, 'delegation' | 'version'>; action: ServerFormAction }) {
  const { delegation } = task;
  if (delegation?.outcome !== 'allowed') return null;
  const hold = delegation.hold ? delegationHoldText(delegation.hold) : null;
  return (
    <>
      <p className="card-note">Questo compito l’ha aperto il CEO da solo, entro la delega che gli avevi concesso: non l’hai accettato tu.</p>
      <DataList
        items={[
          { label: 'Aperto il', value: formatDateTime(delegation.usedAt) },
          { label: 'Impegnato nel plafond', value: `${centsText(delegation.committedCents)}, il tetto del compito all’apertura` },
          {
            label: 'Delega',
            value: (
              <Link href={DELEGATIONS_HREF} className="ui-row-link">
                Versione {delegation.policyVersion} della policy
              </Link>
            ),
          },
          ...(delegation.takenOver ? [{ label: 'Preso in carico', value: formatDateTime(delegation.takenOver.at) }] : []),
        ]}
      />
      {hold && (
        <p className="delegation-state">
          <Pill tone="warning">Battito fermo: {hold.label.toLowerCase()}</Pill> <span>{hold.text} Resta fermo finché non lo prendi in carico.</span>
        </p>
      )}
      {delegation.canTakeOver && (
        <>
          <p className="card-note">Prenderlo in carico non si annulla: da lì non dipende più dalla delega e valgono le regole dei compiti tuoi.</p>
          <ActionForm action={action} spec="agentTaskTakeOver" label="Prendi in carico il compito" confirm={TAKE_OVER_CONFIRM}>
            <input type="hidden" name="expectedVersion" value={String(task.version)} />
            <SubmitButton variant={hold ? 'primary' : 'secondary'} pendingLabel="Attendi…">
              {TAKE_OVER_CONFIRM.confirmLabel}
            </SubmitButton>
          </ActionForm>
        </>
      )}
    </>
  );
}

/** Pagine dove si toglie il motivo di un salto. */
function HeartbeatSkipLinks({ links }: { links: HeartbeatSkipText['links'] }) {
  return links.map((link, index) => (
    <Fragment key={link.href}>
      {index > 0 && ' · '}
      <Link href={link.href} className="ui-row-link">
        {link.label}
      </Link>
    </Fragment>
  ));
}

/** Quanti errori di fila, l'ultimo motivo in parole e il rimando al rapporto (puntata 96). */
function UpdateFailuresView({ failures, agentKey }: { failures: AgentTaskUpdateFailures; agentKey: AgentTaskAgentKey }) {
  const text = updateFailuresText(failures, agentKey);
  return (
    <>
      <strong>{text.count}</strong>, l’ultimo il {formatDateTime(failures.lastAt)}. {text.reason}{' '}
      <Link href={text.reportHref} className="ui-row-link">
        Apri l’ultimo non riuscito
      </Link>
    </>
  );
}

/** Battito di questo compito: acceso per l'azienda, attivo qui, prossimo giro, ultimo salto col motivo. */
export function AgentTaskHeartbeatView({ task }: { task: AgentTaskDetailResponse }) {
  const { heartbeat } = task;
  const skip = heartbeat.skip ? skipText(heartbeat.skip.code) : null;
  const failures = (heartbeat.active && heartbeat.failures) || null;
  let state: string;
  const hold = task.delegation?.hold ?? null;
  if (hold !== null && task.heartbeatEnabled) state = `Fermo: ${delegationHoldText(hold).text} Riparte solo se prendi in carico il compito o se la delega torna valida.`;
  else if (!heartbeat.companyEnabled) state = 'Il battito dell’azienda è spento: gli aggiornamenti partono solo se li chiedi.';
  else if (!task.heartbeatEnabled) state = `Il battito dell’azienda è acceso (${intervalText(heartbeat.interval)}), ma per questo compito è spento.`;
  else if (!heartbeat.active) state = 'Il battito non guarda questo compito: solo i compiti aperti o in corso.';
  else if (failures?.stopped) state = `Acceso (${intervalText(heartbeat.interval)}), ma fermo su questo compito per gli errori: nessun prossimo giro finché non fai qualcosa.`;
  else if (heartbeat.waitsForAnswers) state = `Acceso (${intervalText(heartbeat.interval)}), ma aspetta le tue risposte: nessun prossimo giro finché non rispondi alle domande o modifichi il compito.`;
  else state = `Acceso, ${intervalText(heartbeat.interval)}.${heartbeat.nextAt ? ` Prossimo giro dal ${formatDateTime(heartbeat.nextAt)}.` : ''}`;
  return (
    <>
      <p className="card-note">{state}</p>
      {failures && (
        <p className="card-note">
          <UpdateFailuresView failures={failures} agentKey={task.agentKey} />
          {!failures.stopped && <> {failuresWaitText(failures.count)}</>}
        </p>
      )}
      {skip && heartbeat.skip && heartbeat.active && (
        <p className="card-note">
          <Pill tone="warning">Saltato: {skip.label}</Pill> <span className="ui-item-detail">dal {formatDateTime(heartbeat.skip.since)}</span> {skip.text} <HeartbeatSkipLinks links={skip.links} />
        </p>
      )}
    </>
  );
}

function transitionText(transition: AgentTaskTransitionResponse): string {
  const to = AGENT_TASK_STATUS[transition.toStatus].label;
  return transition.fromStatus === null ? `Creato come «${to}»` : `Da «${AGENT_TASK_STATUS[transition.fromStatus].label}» a «${to}»`;
}

/** Storia dei cambi di stato, dalla creazione. */
export function AgentTaskHistory({ transitions }: { transitions: readonly AgentTaskTransitionResponse[] }) {
  return (
    <ol className="ui-plain-list" aria-label="Storia dei cambi di stato">
      {transitions.map((transition) => (
        <li key={transition.id}>
          <strong>{transitionText(transition)}</strong>
          <span className="ui-cell-detail">
            {formatDateTime(transition.createdAt)} · {transition.actorAgentKey ? `agente ${transition.actorAgentKey.toUpperCase()}` : 'da te'} · versione {transition.version}
          </span>
          {transition.closureReportId && (
            <span className="ui-cell-detail">
              {CLOSURE_HISTORY_TEXT}:{' '}
              <Link href={reportHref(transition.closureReportId)} className="ui-row-link">
                apri l’aggiornamento
              </Link>
            </span>
          )}
          {transition.reason && <span className="ui-cell-detail">Motivo: {transition.reason}</span>}
        </li>
      ))}
    </ol>
  );
}

/** Note del proprietario, dalla più recente: testo semplice. */
export function AgentTaskNotes({ notes }: { notes: readonly AgentTaskNoteResponse[] }) {
  if (notes.length === 0) return <p className="card-note">Nessuna nota.</p>;
  return (
    <ul className="report-findings" aria-label="Note">
      {notes.map((note) => (
        <li key={note.id} className="report-finding">
          <span className="report-finding-head">
            <span className="ui-item-detail">{formatDateTime(note.createdAt)}</span>
          </span>
          <span className="report-plain">{note.body}</span>
        </li>
      ))}
    </ul>
  );
}

/** Stato del battito dell'azienda in poche righe. */
export function HeartbeatStatus({ heartbeat }: { heartbeat: AgentTaskHeartbeatResponse }) {
  return (
    <DataList
      items={[
        {
          label: 'Stato',
          value: heartbeat.enabled ? <Pill tone="success">Acceso, {intervalText(heartbeat.interval)}</Pill> : <Pill tone="neutral">Spento</Pill>,
        },
        { label: 'Versione', value: heartbeat.version === 0 ? 'Mai impostato' : String(heartbeat.version) },
        { label: 'Ultimo cambio', value: heartbeat.createdAt ? formatDateTime(heartbeat.createdAt) : '—' },
        { label: 'Motivo', value: heartbeat.reason ?? '—' },
        { label: 'Compiti guardati', value: String(heartbeat.activeTasks) },
      ]}
    />
  );
}

/** Stima informativa del mese: battiti rimasti, costo massimo per compito, totale. */
export function HeartbeatEstimate({ heartbeat }: { heartbeat: AgentTaskHeartbeatResponse }) {
  const { estimate } = heartbeat;
  if (estimate.interval === null) return <p className="card-note">Con il battito spento non c’è nulla da stimare.</p>;
  return (
    <>
      <p className="card-note">
        <strong>
          Fino a {estimate.monthEur === null ? 'una cifra non calcolabile' : euro(estimate.monthEur)} nel resto del mese
        </strong>{' '}
        ({estimate.beatsPerTask} battiti per compito, {intervalText(estimate.interval)}).
      </p>
      <p className="card-note">{ESTIMATE_NOTE}</p>
      {estimate.tasks.length > 0 && (
        <div className="ui-table-wrap ui-card-table">
          <table className="ui-table">
            <caption className="sr-only">Costo massimo di un aggiornamento per compito</caption>
            <thead>
              <tr>
                <th scope="col">Compito</th>
                <th scope="col">Agente</th>
                <th scope="col" className="ui-num">
                  Costo massimo di un aggiornamento
                </th>
              </tr>
            </thead>
            <tbody>
              {estimate.tasks.map((task) => (
                <tr key={task.taskId}>
                  <td data-label="Compito" className="ui-cell-item">
                    <Link href={agentTaskHref(task.taskId)} className="ui-row-link">
                      {task.title}
                    </Link>
                  </td>
                  <td data-label="Agente">{AGENT_TASK_AGENT[task.agentKey]}</td>
                  {/* Il testo «non calcolabile» non è un numero: senza `ui-num` va a capo nella forma a schede. */}
                  <td data-label="Costo massimo di un aggiornamento" className={task.maxCostEur === null ? undefined : 'ui-num'}>
                    {task.maxCostEur === null ? 'non calcolabile (manca il modello o il tetto, o la voce del modello non ha un costo massimo)' : euro(task.maxCostEur)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** Compiti saltati dal battito, col motivo e il rimando che lo risolve. */
export function HeartbeatSkipped({ skipped }: { skipped: AgentTaskHeartbeatResponse['skipped'] }) {
  if (skipped.length === 0) return <p className="card-note">Nessun compito saltato.</p>;
  return (
    <ul className="report-findings" aria-label="Compiti saltati">
      {skipped.map((item) => {
        const text = skipText(item.code);
        return (
          <li key={item.taskId} className="report-finding">
            <span className="report-finding-head">
              <Pill tone="warning">{text.label}</Pill>
              <Link href={agentTaskHref(item.taskId)} className="ui-row-link">
                {item.title}
              </Link>
              <span className="ui-item-detail">
                {AGENT_TASK_AGENT[item.agentKey]} · dal {formatDateTime(item.since)}
              </span>
            </span>
            <span className="report-plain">
              {text.text} <HeartbeatSkipLinks links={text.links} />
            </span>
            {item.failures && (
              <span className="report-plain">
                <UpdateFailuresView failures={item.failures} agentKey={item.agentKey} />
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Versioni del battito, dalla più recente. */
export function HeartbeatVersions({ versions }: { versions: readonly AgentTaskHeartbeatVersionResponse[] }) {
  if (versions.length === 0) return <p className="card-note">Il battito non è mai stato impostato: è spento.</p>;
  return (
    <ol className="ui-plain-list" aria-label="Versioni del battito">
      {versions.map((version) => (
        <li key={version.id}>
          <strong>
            Versione {version.version}: {version.enabled ? `acceso, ${intervalText(version.interval)}` : 'spento'}
          </strong>
          <span className="ui-cell-detail">{formatDateTime(version.createdAt)}</span>
          <span className="ui-cell-detail">Motivo: {version.reason}</span>
        </li>
      ))}
    </ol>
  );
}

/** Origine di un aggiornamento in parole (a mano o dal battito). */
export const updateOriginLabel = (origin: string): string => originLabel(origin).label;
