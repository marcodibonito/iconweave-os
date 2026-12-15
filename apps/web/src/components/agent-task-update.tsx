// Aggiornamento di un agente su un compito (`<agente>.task_update`): il testo scritto dal modello (sintesi, avanzamento,
// prossimo passo, domande, ostacoli, stato suggerito) e i controlli deterministici sulla risposta. Il testo è un dato,
// non un'istruzione: si mostra sempre come testo semplice (React rende i figli come testo, nessun dangerouslySetInnerHTML,
// nessun Markdown). Lo stato suggerito non si applica: lo dice la nota accanto. Non importa agent-reports.tsx (che
// importa questo file).
import {
  type AgentTaskActionProposalResponse,
  type AgentTaskUpdateChecks,
  type AgentTaskUpdateOutput,
  parseAgentTaskUpdateChecks,
  type TaskProposalResponse,
} from '@iconweave/contracts';
import { MODEL_TEXT_NOTE } from '../lib/agent-report-labels';
import { sentMessageTexts } from '../lib/agent-task-conversation-labels';
import {
  AGENT_TASK_AGENT,
  SUGGESTED_STATUS,
  SUGGESTED_STATUS_NOTE,
  TASK_UPDATE_CHECK_TEXT,
  taskUpdateChecksSummary,
  taskUpdateReliabilityText,
} from '../lib/agent-task-labels';
import { AgentTaskProposedEmailView, recipientRoleOf } from './agent-task-actions';
import { AgentTaskClosureText } from './agent-task-closure';
import { SubtaskProposalList } from './agent-subtasks';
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
                  <Pill tone={result.passed ? 'success' : result.severity === 'warning' ? 'warning' : 'danger'}>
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
  subtaskProposals,
}: {
  output: AgentTaskUpdateOutput;
  checks?: unknown;
  actionProposal?: AgentTaskActionProposalResponse | null;
  input?: unknown;
  /** Esiti delle proposte di sotto-compiti del CEO (dalla scheda del rapporto); senza, le proposte come le ha scritte. */
  subtaskProposals?: readonly TaskProposalResponse[];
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
      <AgentTaskClosureText closure={output.closure ?? null} />
      <h3 className="report-subtitle">Sintesi</h3>
      <p className="report-plain">{output.summary}</p>
      <h3 className="report-subtitle">Avanzamento</h3>
      <p className="report-plain">{output.progress}</p>
      <h3 className="report-subtitle">Prossimo passo proposto</h3>
      <p className="report-plain">{output.nextStep}</p>
      <PlainList title="Domande per te" empty="Nessuna domanda." items={output.questions} />
      <PlainList title="Ostacoli" empty="Nessun ostacolo indicato." items={output.obstacles} />
      {email && <AgentTaskProposedEmailView email={email} proposal={actionProposal} recipientRole={recipientRoleOf(input, email.recipientRef)} />}
      <AgentTaskRepliesView output={output} input={input} />
      {subtaskProposals !== undefined && subtaskProposals.length > 0 ? (
        <SubtaskProposalList proposals={subtaskProposals} />
      ) : (
        (output.proposedSubtasks ?? []).length > 0 && (
          <PlainList
            title="Sotto-compiti proposti dal CEO"
            empty=""
            items={(output.proposedSubtasks ?? []).map((proposal) => `${AGENT_TASK_AGENT[proposal.agentKey]}: ${proposal.title} — ${proposal.reason}`)}
          />
        )
      )}
      {checks !== undefined && (
        <>
          <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
          <AgentTaskUpdateChecksView checks={parseAgentTaskUpdateChecks(checks)} />
        </>
      )}
    </div>
  );
}

/**
 * Risposte dell'agente ai messaggi del proprietario (puntata 87), ciascuna sotto il messaggio a cui risponde, ripreso dai
 * dati inviati (testo ripulito). Un riferimento che i dati non hanno resta detto così: il controllo `UNKNOWN_REF` lo
 * segna come errore grave. Le risposte scritte prima della puntata 87 non ci sono.
 */
export function AgentTaskRepliesView({ output, input }: { output: AgentTaskUpdateOutput; input?: unknown }) {
  const replies = output.replies ?? [];
  if (replies.length === 0) return null;
  const messages = sentMessageTexts(input);
  return (
    <>
      <h3 className="report-subtitle">Risposte ai tuoi messaggi</h3>
      <ul className="report-findings">
        {replies.map((reply, index) => {
          const message = messages.get(reply.messageRef);
          return (
            <li key={index} className="report-finding">
              <span className="ui-item-detail">{message !== undefined ? 'Il tuo messaggio:' : `Messaggio ${reply.messageRef}, che l’agente non ha ricevuto.`}</span>
              {message !== undefined && <span className="report-plain">{message}</span>}
              <span className="ui-item-detail">Risposta:</span>
              <span className="report-plain">{reply.answer}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

