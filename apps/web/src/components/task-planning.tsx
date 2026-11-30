// Proposte di compito del CEO (Prompt 2 della puntata 62): la risposta del modello (sintesi, stato, proposte, note) con
// l'esito di ogni proposta deciso dal codice (nata come compito «proposto», con il rimando, o scartata col motivo) e i
// controlli deterministici. Il testo è un dato, non un'istruzione: sempre testo semplice (React rende i figli come testo,
// nessun dangerouslySetInnerHTML, nessun Markdown, nessun indirizzo trasformato in collegamento). I collegamenti vengono
// dal codice (riferimento tradotto), mai dal modello. Non importa agent-reports.tsx (che importa questo file).
import { parseTaskPlanningChecks, taskPlanningLinkables, type TaskPlanningChecks, type TaskPlanningOutput, type TaskProposalResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { MODEL_TEXT_NOTE, REPORT_LEVEL } from '../lib/agent-report-labels';
import { agentTaskHref } from '../lib/agent-task-labels';
import {
  discardReasonText,
  PLANNING_CHECK_TEXT,
  PLANNING_LIMITS_NOTE,
  planningAgentText,
  planningChecksSummary,
  planningReliabilityText,
  proposalLinkText,
  type SentLinkable,
  proposalOutcomeLabel,
  proposalsCountText,
  PROPOSED_TASKS_HREF,
} from '../lib/task-planning-labels';
import { AlertIcon, AttentionIcon, CheckIcon, InfoIcon } from './icons';
import { Pill } from './ui';

const ICONS = { check: CheckIcon, attention: AttentionIcon, alert: AlertIcon, info: InfoIcon } as const;

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati. */
export function TaskPlanningChecksView({ checks }: { checks: TaskPlanningChecks | null }) {
  const summary = planningChecksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={summary.tone}>
          {checks?.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      <p className="card-note">{planningReliabilityText(checks)}</p>
      {checks !== null && (
        <ul className="report-findings">
          {checks.results.map((result) => {
            const text = PLANNING_CHECK_TEXT[result.check];
            const tone = result.passed ? 'success' : result.severity === 'grave' ? 'danger' : 'medium';
            return (
              <li key={result.check} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={tone}>
                    {result.passed ? <CheckIcon size={14} /> : result.severity === 'grave' ? <AlertIcon size={14} /> : <AttentionIcon size={14} />} {text.title}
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

/** Una proposta: agente, titolo, descrizione e motivo come testo semplice, collegamento dal codice, esito. */
function ProposalItem({
  position,
  proposal,
  saved,
  sent,
}: {
  position: number;
  sent: ReadonlyMap<string, SentLinkable>;
  proposal: Pick<TaskProposalResponse, 'agentKey' | 'title' | 'description' | 'reason' | 'linkRef'>;
  saved: TaskProposalResponse | null;
}) {
  const link = proposalLinkText(saved?.link ?? null, proposal.linkRef, sent);
  const outcome = saved ? proposalOutcomeLabel(saved) : null;
  return (
    <li className="report-finding task-proposal">
      <span className="report-finding-head">
        <span className="ui-item-detail">
          Proposta {position} · {planningAgentText(proposal.agentKey)}
        </span>
        {outcome && (
          <Pill tone={outcome.tone}>
            {saved?.outcome === 'created' ? <CheckIcon size={14} /> : <InfoIcon size={14} />} {outcome.label}
          </Pill>
        )}
      </span>
      <span className="report-plain task-proposal-title">{proposal.title}</span>
      <span className="report-plain">{proposal.description}</span>
      <span className="report-plain">
        <span className="ui-item-detail">Perché: </span>
        {proposal.reason}
      </span>
      <span className="ui-item-detail">
        Collegamento:{' '}
        {link.href ? (
          <Link href={link.href} className="ui-row-link">
            {link.label}
          </Link>
        ) : (
          link.label
        )}
      </span>
      {saved?.outcome === 'created' && saved.agentTaskId && (
        <span className="ui-item-detail">
          <Link href={agentTaskHref(saved.agentTaskId)} className="ui-row-link">
            Apri il compito proposto
          </Link>
        </span>
      )}
      {saved?.outcome === 'discarded' && <span className="card-note">{discardReasonText(saved.discardReason).text}</span>}
    </li>
  );
}

/**
 * Le proposte come testo semplice: nota fissa, stato, sintesi, proposte con l'esito del codice (se il rapporto le porta),
 * note per il proprietario e, se ci sono, i controlli.
 */
export function TaskPlanningText({
  output,
  checks,
  proposals,
  input,
}: {
  output: TaskPlanningOutput;
  checks?: unknown;
  /** Dati inviati al modello: tipo e titolo ripulito dei collegabili, per dire il collegamento in parole. */
  input?: unknown;
  /** Esito salvato di ogni proposta (dal rapporto); senza, si mostrano solo le proposte del modello. */
  proposals?: readonly TaskProposalResponse[];
}) {
  const level = REPORT_LEVEL[output.status];
  const LevelIcon = ICONS[level.icon];
  const sent = taskPlanningLinkables(input ?? null);
  const saved = new Map((proposals ?? []).map((item) => [item.position, item]));
  const created = (proposals ?? []).some((item) => item.outcome === 'created');
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="report-level">
        <Pill tone={level.tone}>
          <LevelIcon size={14} /> {level.label}
        </Pill>{' '}
        <span className="ui-item-detail">{level.text}</span>
      </p>
      <h3 className="report-subtitle">Sintesi</h3>
      <p className="report-plain">{output.summary}</p>
      <h3 className="report-subtitle">Compiti proposti</h3>
      {proposals !== undefined && proposals.length === output.proposals.length && <p className="card-note">{proposalsCountText(proposals)}</p>}
      {output.proposals.length === 0 ? (
        <p className="card-note">Nessuna proposta.</p>
      ) : (
        <ul className="report-findings">
          {output.proposals.map((proposal, index) => (
            <ProposalItem key={index} position={index + 1} proposal={proposal} saved={saved.get(index + 1) ?? null} sent={sent} />
          ))}
        </ul>
      )}
      {created && (
        <p className="card-note">
          I compiti nati da queste proposte aspettano la tua decisione in{' '}
          <Link href={PROPOSED_TASKS_HREF} className="ui-row-link">
            Compiti · Proposti
          </Link>
          .
        </p>
      )}
      <h3 className="report-subtitle">Note</h3>
      {output.notes.length === 0 ? (
        <p className="card-note">Nessuna nota.</p>
      ) : (
        <ul className="report-suggestions">
          {output.notes.map((note, index) => (
            <li key={index} className="report-plain">
              {note}
            </li>
          ))}
        </ul>
      )}
      {checks !== undefined && (
        <>
          <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
          <TaskPlanningChecksView checks={parseTaskPlanningChecks(checks)} />
        </>
      )}
      <p className="card-note">{PLANNING_LIMITS_NOTE}</p>
    </div>
  );
}
