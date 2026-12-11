// Aggiornamento di un agente su un compito (`<agente>.task_update`): il testo scritto dal modello (sintesi, avanzamento,
// prossimo passo, domande, ostacoli, stato suggerito) e i controlli deterministici sulla risposta. Il testo è un dato,
// non un'istruzione: si mostra sempre come testo semplice (React rende i figli come testo, nessun dangerouslySetInnerHTML,
// nessun Markdown). Lo stato suggerito non si applica: lo dice la nota accanto. Non importa agent-reports.tsx (che
// importa questo file).
import { type AgentTaskActionProposalResponse, type AgentTaskUpdateChecks, type AgentTaskUpdateOutput, parseAgentTaskUpdateChecks } from '@iconweave/contracts';
import { MODEL_TEXT_NOTE } from '../lib/agent-report-labels';
import {
  SUGGESTED_STATUS,
  SUGGESTED_STATUS_NOTE,
  TASK_UPDATE_CHECK_TEXT,
  taskUpdateChecksSummary,
  taskUpdateReliabilityText,
} from '../lib/agent-task-labels';
import { AgentTaskProposedEmailView, recipientRoleOf } from './agent-task-actions';
import { AlertIcon, CheckIcon, InfoIcon } from './icons';
import { Pill } from './ui';

export function AgentTaskUpdateChecksView({ checks }: { checks: AgentTaskUpdateChecks | null }) {
  const summary = taskUpdateChecksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={summary.tone}>
          {checks?.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      <p className="card-note">{taskUpdateReliabilityText(checks)}</p>
      {checks !== null && (
        <ul className="report-findings">
          {checks.results.map((result) => {
            const text = TASK_UPDATE_CHECK_TEXT[result.check];
            return (
              <li key={result.check} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={result.passed ? 'success' : 'danger'}>
                    {result.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {text.title}
                  </Pill>
                </span>
                <span className="report-plain">
                  {result.passed
                    ? text.passed
                    : `${text.failed} ${result.details.join(', ')}${result.count > result.details.length ? ` e altri ${result.count - result.details.length}` : ''}`}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PlainList({ title, empty, items }: { title: string; empty: string; items: readonly string[] }) {
  return (
    <>
      <h3 className="report-subtitle">{title}</h3>
      {items.length === 0 ? (
        <p className="card-note">{empty}</p>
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

/**
 * L'aggiornamento come testo semplice, con lo stato suggerito (mai applicato), l'email proposta con il suo esito (se
 * c'è) e, se ci sono, i controlli del codice. Gli aggiornamenti scritti prima della puntata 85 non hanno `proposedEmail`.
 */
export function AgentTaskUpdateText({
  output,
  checks,
  actionProposal,
  input,
}: {
  output: AgentTaskUpdateOutput;
  checks?: unknown;
  actionProposal?: AgentTaskActionProposalResponse | null;
  input?: unknown;
}) {
  const suggested = SUGGESTED_STATUS[output.suggestedStatus];
  const email = output.proposedEmail ?? null;
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="report-level">
        <Pill tone={suggested.tone}>Stato suggerito: {suggested.label}</Pill> <span className="ui-item-detail">{suggested.text}</span>
      </p>
      <p className="card-note">{SUGGESTED_STATUS_NOTE}</p>
      <p className="report-plain">{output.suggestedStatusReason}</p>
      <h3 className="report-subtitle">Sintesi</h3>
      <p className="report-plain">{output.summary}</p>
      <h3 className="report-subtitle">Avanzamento</h3>
      <p className="report-plain">{output.progress}</p>
      <h3 className="report-subtitle">Prossimo passo proposto</h3>
      <p className="report-plain">{output.nextStep}</p>
      <PlainList title="Domande per te" empty="Nessuna domanda." items={output.questions} />
      <PlainList title="Ostacoli" empty="Nessun ostacolo indicato." items={output.obstacles} />
      {email && <AgentTaskProposedEmailView email={email} proposal={actionProposal} recipientRole={recipientRoleOf(input, email.recipientRef)} />}
      {checks !== undefined && (
        <>
          <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
          <AgentTaskUpdateChecksView checks={parseAgentTaskUpdateChecks(checks)} />
        </>
      )}
    </div>
  );
}
