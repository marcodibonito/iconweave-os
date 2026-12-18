// Domande di un agente a cui il proprietario non ha ancora risposto (puntata 98): il riquadro in cima alla scheda del
// compito, un campo per domanda e una nota. Le domande le ha scritte un modello: testo semplice, sempre (React rende i
// figli come testo, nessun dangerouslySetInnerHTML né Markdown), e al server torna solo il numero della domanda, mai il suo
// testo. Componenti puri: li usa anche la pagina di anteprima dello stile con dati dimostrativi.
import type { AgentTaskDetailResponse, AgentTaskOpenQuestionsResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { MODEL_TEXT_NOTE, reportHref } from '../lib/agent-report-labels';
import { deadlineText } from '../lib/agent-task-labels';
import { ANSWER_HINT, ANSWER_LABEL, answerField, COMMANDS_ANCHOR, OVERDUE_LABEL, OVERDUE_NOTE, QUESTIONS_INTRO, questionsHeartbeatText } from '../lib/agent-task-questions-labels';
import { formatDate, formatDateTime } from '../lib/format';
import type { FormState } from '../lib/form-state';
import { ActionForm, FormActions, type ServerFormAction, SubmitButton, TextAreaField } from './form';
import { InfoIcon } from './icons';
import { Notice } from './ui';

/** Il riquadro `#domande`. `initialState` serve solo all'anteprima dello stile. */
export function AgentTaskQuestionsView({
  questions,
  heartbeat,
  action,
  initialState,
}: {
  questions: AgentTaskOpenQuestionsResponse;
  heartbeat: Pick<AgentTaskDetailResponse['heartbeat'], 'active' | 'waitsForAnswers'>;
  action: ServerFormAction;
  initialState?: FormState;
}) {
  return (
    <div className="report-text">
      <p className="card-note">{QUESTIONS_INTRO}</p>
      <p className="card-note">{questionsHeartbeatText(heartbeat)}</p>
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="card-note">
        Chieste il {formatDateTime(questions.askedAt)} ·{' '}
        <Link href={reportHref(questions.reportId)} className="ui-row-link">
          Apri l’aggiornamento che le fa
        </Link>
      </p>
      <ActionForm action={action} spec="agentTaskQuestionsAnswer" label="Rispondi alle domande dell’agente" {...(initialState ? { initialState } : {})}>
        <input type="hidden" name="reportId" value={questions.reportId} />
        {questions.questions.map((question, index) => (
          <div key={index} className="ui-field ui-field-wide" role="group" aria-label={`Domanda ${index + 1}`}>
            <p className="report-plain">
              <strong>{index + 1}.</strong> {question}
            </p>
            <TextAreaField name={answerField(index)} label={ANSWER_LABEL(index + 1)} rows={2} maxLength={4000} {...(index === 0 ? { hint: ANSWER_HINT } : {})} />
          </div>
        ))}
        <TextAreaField name="note" label="Nota (facoltativa)" rows={2} maxLength={4000} />
        <FormActions>
          <SubmitButton pendingLabel="Attendi…">Invia le risposte</SubmitButton>
        </FormActions>
      </ActionForm>
    </div>
  );
}

/** Scadenza passata di un compito ancora aperto: il fatto e dove si cambia la data. */
export function AgentTaskOverdueNotice({ task }: { task: Pick<AgentTaskDetailResponse, 'overdue' | 'deadline' | 'daysToDeadline' | 'editable'> }) {
  if (!task.overdue || task.deadline === null) return null;
  return (
    <Notice tone="info">
      <strong>{OVERDUE_LABEL}</strong>: era il {formatDate(task.deadline)} ({deadlineText(task.daysToDeadline)}). {OVERDUE_NOTE}{' '}
      {task.editable && (
        <Link href={`#${COMMANDS_ANCHOR}`} className="ui-row-link">
          Vai a «Modifica» per cambiare la data
        </Link>
      )}
    </Notice>
  );
}
