// Chiusura proposta dall'agente (puntata 91): il riquadro in cima alla scheda del compito con i risultati, i riferimenti ai
// dati che li mostrano, che cosa resta aperto e gli avvisi, più le due decisioni del proprietario («Chiudi il compito» con
// conferma, «Non ancora» con il motivo obbligatorio). Il testo l'ha scritto un modello: è un dato, sempre testo semplice
// (React rende i figli come testo, nessun dangerouslySetInnerHTML né Markdown). Lo stato arriva dall'API. Componenti puri:
// li usa anche la pagina di anteprima dello stile con dati dimostrativi.
import type { AgentTaskClosureResponse, AgentTaskDetailResponse, AgentTaskUpdateOutput } from '@iconweave/contracts';
import Link from 'next/link';
import { MODEL_TEXT_NOTE, reportHref } from '../lib/agent-report-labels';
import {
  CLOSURE_ACCEPT,
  CLOSURE_BLOCKED_TEXT,
  CLOSURE_DECLINE,
  closureInFull,
  closureRefLink,
  closureStateOf,
  closureWarningText,
} from '../lib/agent-task-closure-labels';
import { formatDateTime } from '../lib/format';
import { OpenChildrenNotice } from './agent-subtasks';
import { ActionForm, DialogButton, DialogCancel, FormActions, type ServerFormAction, SubmitButton, TextAreaField } from './form';
import { AlertIcon, InfoIcon } from './icons';
import { Pill } from './ui';

function LeftOpen({ items }: { items: readonly string[] }) {
  return (
    <>
      <h3 className="report-subtitle">Che cosa resta aperto, secondo l’agente</h3>
      {items.length === 0 ? (
        <p className="card-note">Nulla, secondo l’agente.</p>
      ) : (
        <ul className="report-suggestions">
          {items.map((item, index) => (
            <li key={index} className="report-plain">
              {item}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

type ClosureFormProps<Task> = { task: Task; closure: Pick<AgentTaskClosureResponse, 'reportId'>; action: ServerFormAction };

/** Conferma di «Chiudi il compito»: i sotto-compiti ancora aperti sono elencati, come nel cambio di stato a mano. */
export function ClosureAcceptForm({ task, closure, action }: ClosureFormProps<Pick<AgentTaskDetailResponse, 'version' | 'children'>>) {
  return (
    <ActionForm action={action} spec="agentTaskClosureAccept" label={CLOSURE_ACCEPT.label}>
      <OpenChildrenNotice task={task} to="done" />
      <input type="hidden" name="reportId" value={closure.reportId} />
      <input type="hidden" name="expectedVersion" value={String(task.version)} />
      <FormActions>
        <SubmitButton pendingLabel="Attendi…">{CLOSURE_ACCEPT.label}</SubmitButton>
        <DialogCancel />
      </FormActions>
    </ActionForm>
  );
}

/** «Non ancora»: che cosa manca, obbligatorio. */
export function ClosureDeclineForm({ task, closure, action }: ClosureFormProps<Pick<AgentTaskDetailResponse, 'version'>>) {
  return (
    <ActionForm action={action} spec="agentTaskClosureDecline" label={CLOSURE_DECLINE.label}>
      <input type="hidden" name="reportId" value={closure.reportId} />
      <input type="hidden" name="expectedVersion" value={String(task.version)} />
      <TextAreaField name="reason" label="Che cosa manca" required rows={3} maxLength={4000} />
      <FormActions>
        <SubmitButton pendingLabel="Attendi…">Rimanda la chiusura</SubmitButton>
        <DialogCancel />
      </FormActions>
    </ActionForm>
  );
}

/** Il riquadro `#chiusura` della scheda: proposta, stato e, se aspetta, le due decisioni. */
export function AgentTaskClosureView({
  task,
  closure,
  accept,
  decline,
}: {
  task: Pick<AgentTaskDetailResponse, 'id' | 'version' | 'children'>;
  closure: AgentTaskClosureResponse;
  accept: ServerFormAction;
  decline: ServerFormAction;
}) {
  const state = closureStateOf(closure.state);
  const pending = closure.state === 'pending';
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={state.tone}>{state.label}</Pill>{' '}
        <span className="ui-item-detail">
          proposta il {formatDateTime(closure.finishedAt ?? closure.requestedAt)}
          {closure.decidedAt && `, decisa il ${formatDateTime(closure.decidedAt)}`}
        </span>{' '}
        <Link href={reportHref(closure.reportId)} className="ui-row-link">
          Apri l’aggiornamento che la propone
        </Link>
      </p>
      <p className="card-note">{state.text}</p>
      {closure.declineReason !== null && (
        <p className="report-plain">
          <span className="ui-item-detail">Che cosa manca, scritto da te: </span>
          {closure.declineReason}
        </p>
      )}
      {closureInFull(closure) && (
        <>
          <p className="report-note">
            <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
          </p>
          <h3 className="report-subtitle">Che cosa risulta fatto, secondo l’agente</h3>
          <ol className="report-findings">
            {closure.results.map((result, index) => (
              <li key={index} className="report-finding">
                <span className="report-plain">{result.text}</span>
                <span className="ui-item-detail">
                  Si appoggia a:{' '}
                  {result.refs.map((ref, position) => {
                    const target = closureRefLink(ref, task.id);
                    return (
                      <span key={ref.ref}>
                        {position > 0 && '; '}
                        {target.href === null ? (
                          target.label
                        ) : (
                          <Link href={target.href} className="ui-row-link">
                            {target.label}
                          </Link>
                        )}
                      </span>
                    );
                  })}
                </span>
              </li>
            ))}
          </ol>
          <LeftOpen items={closure.leftOpen} />
          {closure.warnings.length > 0 && (
            <ul className="report-findings" aria-label="Avvisi">
              {closure.warnings.map((warning) => (
                <li key={warning} className="report-finding">
                  <span className="report-finding-head">
                    <Pill tone="warning">
                      <AlertIcon size={14} /> Avviso
                    </Pill>
                  </span>
                  <span className="report-plain">{closureWarningText(warning)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {pending && !closure.canAccept && <p className="card-note">{CLOSURE_BLOCKED_TEXT}</p>}
      {pending && (
        <div className="ui-button-row">
          {closure.canAccept && (
            <DialogButton label={CLOSURE_ACCEPT.label} variant="primary" title={CLOSURE_ACCEPT.title} description={CLOSURE_ACCEPT.description}>
              <ClosureAcceptForm task={task} closure={closure} action={accept} />
            </DialogButton>
          )}
          <DialogButton label={CLOSURE_DECLINE.label} variant="secondary" title={CLOSURE_DECLINE.title} description={CLOSURE_DECLINE.description}>
            <ClosureDeclineForm task={task} closure={closure} action={decline} />
          </DialogButton>
        </div>
      )}
    </div>
  );
}

/** La chiusura come l'ha scritta il modello, dentro il testo dell'aggiornamento: solo lettura, riferimenti come testo. */
export function AgentTaskClosureText({ closure }: { closure: AgentTaskUpdateOutput['closure'] }) {
  if (!closure) return null;
  return (
    <>
      <h3 className="report-subtitle">Chiusura proposta: che cosa risulta fatto</h3>
      <ul className="report-suggestions">
        {closure.results.map((result, index) => (
          <li key={index} className="report-plain">
            {result.text} <span className="ui-item-detail">({result.refs.join(', ')})</span>
          </li>
        ))}
      </ul>
      <LeftOpen items={closure.leftOpen} />
    </>
  );
}
