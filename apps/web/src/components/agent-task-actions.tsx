// Email proposta dall'agente in un aggiornamento (puntata 85): destinatario solo come riferimento e ruolo (dai dati
// inviati, mai l'indirizzo dal modello), oggetto, testo e motivo come testo semplice con l'avvertenza, l'esito in parole
// dall'API (richiesta di consenso nata, in coda o scartata col motivo) e i rimandi all'email e alla richiesta. React rende
// i figli come testo: nessun dangerouslySetInnerHTML, nessun Markdown. Non importa agent-reports.tsx.
import type { AgentTaskActionProposalResponse, AgentTaskProposedEmail, OutboundAgentTaskRef } from '@iconweave/contracts';
import Link from 'next/link';
import { actionProposalSituation, agentTaskOriginNote, approvalHref, MODEL_EMAIL_WARNING, outboundEmailHref } from '../lib/agent-task-action-labels';
import { InfoIcon } from './icons';
import { Pill } from './ui';

/** Ruolo del destinatario indicato, dai dati inviati al modello (null se il riferimento non c'era). */
export function recipientRoleOf(input: unknown, ref: string): string | null {
  if (input === null || typeof input !== 'object') return null;
  const recipients = (input as { emailRecipients?: { items?: unknown } }).emailRecipients;
  const items = Array.isArray(recipients?.items) ? (recipients.items as Array<{ ref?: unknown; role?: unknown }>) : [];
  const found = items.find((item) => item.ref === ref);
  return typeof found?.role === 'string' ? found.role : null;
}

export function AgentTaskProposedEmailView({
  email,
  proposal,
  recipientRole,
}: {
  email: AgentTaskProposedEmail;
  proposal: AgentTaskActionProposalResponse | null | undefined;
  recipientRole: string | null;
}) {
  const situation = proposal ? actionProposalSituation(proposal) : null;
  return (
    <div className="report-text task-email">
      <h3 className="report-subtitle">Email proposta dall’agente</h3>
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_EMAIL_WARNING}
      </p>
      {situation ? (
        <p className="report-level">
          <Pill tone={situation.tone}>{situation.label}</Pill> <span className="ui-item-detail">{situation.text}</span>
        </p>
      ) : (
        <p className="card-note">Esito non ancora registrato: ricarica la pagina tra poco.</p>
      )}
      {proposal?.outboundEmailId && proposal.approvalId && (
        <p className="card-note">
          <Link href={approvalHref(proposal.approvalId)} className="ui-row-link">
            Apri la richiesta di consenso
          </Link>{' '}
          ·{' '}
          <Link href={outboundEmailHref(proposal.outboundEmailId)} className="ui-row-link">
            Apri l’email in uscita
          </Link>
        </p>
      )}
      <p className="report-plain">
        <span className="ui-item-detail">A: </span>
        {recipientRole ? `${email.recipientRef}, ${recipientRole}` : `${email.recipientRef} (riferimento non ricevuto dall’agente)`}
      </p>
      <p className="report-plain ui-break">
        <span className="ui-item-detail">Oggetto: </span>
        {email.subject}
      </p>
      <p className="report-plain task-email-body ui-break">{email.body}</p>
      <p className="report-plain">
        <span className="ui-item-detail">Perché la propone: </span>
        {email.reason}
      </p>
    </div>
  );
}

/**
 * Da quale compito nasce un'email (richiesta di consenso e scheda dell'email): agente, titolo del compito come testo
 * semplice, rimandi al compito e all'aggiornamento, l'avvertenza sul testo del modello.
 */
export function AgentTaskOrigin({ agentTask }: { agentTask: OutboundAgentTaskRef }) {
  const note = agentTaskOriginNote(agentTask);
  return (
    <>
      <Link href={note.href} className="mail-text">
        {note.text}
      </Link>{' '}
      {agentTask.reportId && (
        <>
          <Link href={reportHrefOf(agentTask.reportId)}>Apri l’aggiornamento che la propone</Link>.{' '}
        </>
      )}
      {MODEL_EMAIL_WARNING}
    </>
  );
}

const reportHrefOf = (id: string): string => `/rapporti/${encodeURIComponent(id)}`;
