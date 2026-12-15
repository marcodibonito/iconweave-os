// Conversazione nel compito (puntata 87): una sola cronologia con i messaggi del proprietario e gli aggiornamenti
// dell'agente in ordine di tempo, «Rispondi» sotto ogni aggiornamento completato (il modulo mostra le domande di
// quell'aggiornamento) e la casella «Aspetto una risposta». Ogni testo, del proprietario o del modello, è testo semplice
// (React rende i figli come testo, nessun dangerouslySetInnerHTML né Markdown). La risposta dell'agente sta sotto il
// messaggio con l'avvertenza che l'ha scritta un modello e il rimando al rapporto. Rispondere non cambia nulla del
// compito. Componenti puri: li usa anche la pagina di anteprima dello stile con dati dimostrativi.
import type { AgentTaskNoteResponse, AgentTaskTimelineItem, AgentTaskTimelineUpdate } from '@iconweave/contracts';
import Link from 'next/link';
import { MODEL_TEXT_NOTE, reportHref } from '../lib/agent-report-labels';
import { CLOSURE_DECLINED_MESSAGE_TEXT, messageAnchor } from '../lib/agent-task-closure-labels';
import {
  AGENT_ANSWER_TITLE,
  EXPECTS_ANSWER_FIELD,
  EXPECTS_ANSWER_HINT,
  EXPECTS_ANSWER_LABEL,
  MESSAGE_FORM_HINT,
  messageStateOf,
  REPLY_DIALOG,
  REPLY_TO_TEXT,
  replyRecordedText,
} from '../lib/agent-task-conversation-labels';
import { formatDateTime } from '../lib/format';
import type { FormState } from '../lib/form-state';
import { originLabel } from '../lib/report-schedule-labels';
import { ReportStatusPill } from './agent-reports';
import { SubtaskProposalList } from './agent-subtasks';
import { ActionForm, CheckboxField, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField } from './form';
import { InfoIcon } from './icons';
import { Pill } from './ui';

type MessageAction = (form: FormData) => Promise<FormState | undefined>;

/** Modulo del messaggio: nuovo, o in risposta a un aggiornamento (campo nascosto e domande di quell'aggiornamento). */
export function AgentTaskMessageForm({
  action,
  replyTo,
  submitLabel = 'Invia il messaggio',
}: {
  action: MessageAction;
  replyTo?: { reportId: string; questions: readonly string[] } | undefined;
  submitLabel?: string;
}) {
  return (
    <ActionForm action={action} spec="agentTaskNote" label={replyTo ? REPLY_DIALOG.title : 'Nuovo messaggio'}>
      {replyTo && (
        <>
          <input type="hidden" name="replyToReportId" value={replyTo.reportId} />
          {replyTo.questions.length > 0 ? (
            <div className="ui-field ui-field-wide">
              <p className="ui-item-detail">Le domande di quell’aggiornamento (scritte da un modello):</p>
              <ul className="report-suggestions">
                {replyTo.questions.map((question, index) => (
                  <li key={index} className="report-plain">
                    {question}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="card-note">Quell’aggiornamento non faceva domande: puoi comunque rispondere.</p>
          )}
        </>
      )}
      <TextAreaField name="body" label={replyTo ? 'La tua risposta' : 'Nuovo messaggio'} required rows={3} maxLength={4000} hint={MESSAGE_FORM_HINT} />
      <CheckboxField name={EXPECTS_ANSWER_FIELD} label={EXPECTS_ANSWER_LABEL} hint={EXPECTS_ANSWER_HINT} />
      <FormActions>
        <SubmitButton pendingLabel="Attendi…">{submitLabel}</SubmitButton>
        {replyTo && <DialogCancel />}
      </FormActions>
    </ActionForm>
  );
}

/** Un messaggio del proprietario, con lo stato e, se c'è, la risposta dell'agente. */
export function AgentTaskMessageView({ message }: { message: AgentTaskNoteResponse }) {
  const state = messageStateOf(message.answerState);
  return (
    <div className="report-text">
      <p className="report-level">
        <span className="ui-item-detail">Tu, {formatDateTime(message.createdAt)}</span> <Pill tone={state.tone}>{state.label}</Pill>
      </p>
      {message.replyToReportId && (
        <p className="card-note">
          {message.declinesClosure ? `${CLOSURE_DECLINED_MESSAGE_TEXT}:` : REPLY_TO_TEXT}{' '}
          <Link href={reportHref(message.replyToReportId)} className="ui-row-link">
            apri l’aggiornamento
          </Link>
        </p>
      )}
      <p className="report-plain">{message.body}</p>
      {message.answer ? (
        <div className="report-text task-answer">
          <h4 className="report-subtitle">{AGENT_ANSWER_TITLE}</h4>
          <p className="report-note">
            <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
          </p>
          {message.answer.text === null ? (
            <p className="card-note">Il testo della risposta non è leggibile: apri il rapporto.</p>
          ) : (
            <p className="report-plain">{message.answer.text}</p>
          )}
          <p className="card-note">
            {formatDateTime(message.answer.answeredAt)} ·{' '}
            <Link href={reportHref(message.answer.reportId)} className="ui-row-link">
              Apri il rapporto
            </Link>
          </p>
        </div>
      ) : (
        message.answerState !== 'none' && <p className="card-note">{state.text}</p>
      )}
    </div>
  );
}

/** Un aggiornamento dell'agente nella cronologia, con le risposte ai messaggi e «Rispondi». */
export function AgentTaskTimelineUpdateView({
  update,
  agentLabel,
  replyAction,
}: {
  update: AgentTaskTimelineUpdate;
  agentLabel: string;
  replyAction: MessageAction | null;
}) {
  return (
    <div className="report-text">
      <p className="report-level">
        <span className="ui-item-detail">
          {agentLabel}, {formatDateTime(update.finishedAt ?? update.requestedAt)} · {originLabel(update.origin).label}
        </span>{' '}
        <ReportStatusPill status={update.status} />
        {update.checksPassed === false && <Pill tone="danger">Errori gravi</Pill>}
        {update.checksPassed === true && <Pill tone="success">Controlli superati</Pill>}
      </p>
      {update.summary !== null && (
        <>
          <p className="report-note">
            <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
          </p>
          <p className="report-plain">{update.summary}</p>
        </>
      )}
      {update.questions.length > 0 && (
        <>
          <h4 className="report-subtitle">Domande per te</h4>
          <ul className="report-suggestions">
            {update.questions.map((question, index) => (
              <li key={index} className="report-plain">
                {question}
              </li>
            ))}
          </ul>
        </>
      )}
      {update.replies.length > 0 && (
        <>
          <h4 className="report-subtitle">Risposte ai tuoi messaggi</h4>
          <ul className="report-suggestions">
            {update.replies.map((reply, index) => (
              <li key={index}>
                <span className="report-plain">{reply.answer}</span> <span className="ui-item-detail">{replyRecordedText(reply.recorded, update.checksPassed)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <SubtaskProposalList proposals={update.subtaskProposals} />
      <p className="card-note">
        <Link href={reportHref(update.id)} className="ui-row-link">
          Apri il rapporto completo
        </Link>
      </p>
      {replyAction && update.status === 'completed' && (
        <DialogButton label={REPLY_DIALOG.label} title={REPLY_DIALOG.title} description={REPLY_DIALOG.description}>
          <AgentTaskMessageForm action={replyAction} replyTo={{ reportId: update.id, questions: update.questions }} submitLabel="Invia la risposta" />
        </DialogButton>
      )}
    </div>
  );
}

/** La cronologia: messaggi e aggiornamenti dal più recente. `replyAction` null ⇒ compito chiuso, niente «Rispondi». */
export function AgentTaskTimeline({
  items,
  agentLabel,
  replyAction,
}: {
  items: readonly AgentTaskTimelineItem[];
  agentLabel: string;
  replyAction: MessageAction | null;
}) {
  if (items.length === 0) return <p className="card-note">Nessun messaggio e nessun aggiornamento finora.</p>;
  return (
    <ol className="report-findings task-timeline" aria-label="Conversazione nel compito">
      {items.map((item) => (
        <li
          key={`${item.kind}-${item.kind === 'message' ? item.message.id : item.update.id}`}
          id={item.kind === 'message' ? messageAnchor(item.message.id) : undefined}
          className={`report-finding task-timeline-${item.kind}`}
        >
          {item.kind === 'message' ? (
            <AgentTaskMessageView message={item.message} />
          ) : (
            <AgentTaskTimelineUpdateView update={item.update} agentLabel={agentLabel} replyAction={replyAction} />
          )}
        </li>
      ))}
    </ol>
  );
}
