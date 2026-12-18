'use server';

// Server Actions dei compiti degli agenti e del battito: inoltrano all'API con il cookie del proprietario, dopo il
// controllo con gli schemi dei contratti. Transizioni, motivi e versioni li decide l'API; qui solo il rimando con l'esito
// (valori noti) quando la pagina va ricaricata. La richiesta di un aggiornamento si limita ad accodarlo: lo scrive il
// worker, chiamando il modello dell'agente; l'aggiornamento non cambia il compito.
import {
  AGENT_TASK_STATUSES,
  type AgentReportResponse,
  type AgentTaskDetailResponse,
  type AgentTaskHeartbeatResponse,
  type AgentTaskNoteResponse,
  isAgentTaskUpdateTaskKey,
} from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { reportTask } from '../../lib/agent-report-labels';
import { agentTaskAcceptSpec, agentTaskClosureAcceptSpec, agentTaskClosureDeclineSpec, agentTaskCreateSpec, agentTaskFieldOf, agentTaskHeartbeatSpec, agentTaskNoteSpec, agentTaskQuestionsAnswerSpec, agentTaskTakeOverSpec, agentTaskTransitionSpec, agentTaskUpdateSpec, questionsFieldOf } from '../../lib/agent-task-forms';
import { AGENT_TASK_STATUS, agentTaskHref, HEARTBEAT_HREF } from '../../lib/agent-task-labels';
import { apiSend } from '../../lib/api-data';
import { text } from '../../lib/crm-forms';
import { type FormState, formError, success } from '../../lib/form-state';
import { refreshPages, submitForm } from '../../lib/submit';
import { PLANNING_TASK } from '../../lib/task-planning-labels';

const REPLY_NOT_ALLOWED_TEXT = 'Si risponde solo a un aggiornamento completato di questo compito: ricarica la pagina e riprova.';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Conflitti che chiedono di ricaricare la scheda: versione cambiata o compito chiuso nel frattempo. */
function taskConflict(id: string, code: string | undefined, closed: 'non-modificabile' | 'chiuso' | null): void {
  const esito = code === 'AGENT_TASK_VERSION_CONFLICT' ? 'versione-cambiata' : closed && (code === 'AGENT_TASK_NOT_EDITABLE' || code === 'AGENT_TASK_CLOSED') ? closed : null;
  if (!esito) return;
  refreshPages();
  redirect(`${agentTaskHref(id)}?esito=${esito}`);
}

export async function createAgentTask(form: FormData): Promise<FormState> {
  const result = await submitForm<AgentTaskDetailResponse>(agentTaskCreateSpec, form, '/tasks', 'POST', agentTaskFieldOf);
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`${agentTaskHref(result.data.id)}?esito=creato`);
}

export async function updateAgentTask(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<AgentTaskDetailResponse>(agentTaskUpdateSpec, form, `/tasks/${encodeURIComponent(id)}`, 'PATCH', agentTaskFieldOf);
  if (!result.ok) {
    taskConflict(id, result.code, 'non-modificabile');
    return result.state;
  }
  refreshPages();
  redirect(`${agentTaskHref(id)}?esito=salvato`);
}

/** Cambio di stato: lo stato di arrivo arriva dal campo nascosto del comando, la versione da quella mostrata. */
export async function transitionAgentTask(id: string, form: FormData): Promise<FormState> {
  const to = text(form, 'to');
  if (!(AGENT_TASK_STATUSES as readonly string[]).includes(to)) return formError('Stato non valido.');
  const result = await submitForm<AgentTaskDetailResponse>(agentTaskTransitionSpec, form, `/tasks/${encodeURIComponent(id)}/transitions`, 'POST');
  if (!result.ok) {
    taskConflict(id, result.code, null);
    return result.state;
  }
  refreshPages();
  return success(`Compito ora «${AGENT_TASK_STATUS[result.data.status].label}».`);
}

/**
 * Accettazione di un compito proposto dal CEO, con la scelta del battito (da `/compiti` e dalla scheda). L'API rifiuta
 * la scelta del battito fuori da `proposed → open`.
 */
export async function acceptProposedTask(id: string, form: FormData): Promise<FormState> {
  if (!UUID.test(id)) return formError('Compito non valido.');
  const result = await submitForm<AgentTaskDetailResponse>(agentTaskAcceptSpec, form, `/tasks/${encodeURIComponent(id)}/transitions`, 'POST');
  if (!result.ok) {
    taskConflict(id, result.code, null);
    return result.state;
  }
  refreshPages();
  return success(`Compito accettato: ora è aperto, con il battito ${result.data.heartbeatEnabled ? 'acceso' : 'spento'}.`);
}

/** «Prendi in carico» un compito aperto dal CEO con una delega: irreversibile, la conferma è nella scheda. */
export async function takeOverAgentTask(id: string, form: FormData): Promise<FormState> {
  if (!UUID.test(id)) return formError('Compito non valido.');
  const result = await submitForm<AgentTaskDetailResponse>(agentTaskTakeOverSpec, form, `/tasks/${encodeURIComponent(id)}/take-over`, 'POST');
  if (!result.ok) {
    taskConflict(id, result.code, 'chiuso');
    const esito = result.code === 'AGENT_TASK_ALREADY_TAKEN_OVER' ? 'gia-preso-in-carico' : result.code === 'AGENT_TASK_NOT_DELEGATED' ? 'senza-delega' : null;
    if (esito === null) return result.state;
    refreshPages();
    redirect(`${agentTaskHref(id)}?esito=${esito}`);
  }
  refreshPages();
  redirect(`${agentTaskHref(id)}?esito=preso-in-carico`);
}

/** Richiesta di proposte di compito al CEO da `/compiti` (la stessa strada di `/rapporti`). */
export async function requestTaskPlanningFromTasks(): Promise<FormState> {
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey: PLANNING_TASK }, { fields: [] });
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(PLANNING_TASK).queued);
}

export async function addAgentTaskNote(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<AgentTaskNoteResponse>(agentTaskNoteSpec, form, `/tasks/${encodeURIComponent(id)}/notes`, 'POST');
  if (!result.ok) {
    taskConflict(id, result.code, 'chiuso');
    // Il campo dell'aggiornamento è nascosto: il rifiuto si dice in cima al modulo (puntata 87).
    if (result.code === 'AGENT_TASK_REPLY_NOT_ALLOWED') return formError(REPLY_NOT_ALLOWED_TEXT);
    return result.state;
  }
  refreshPages();
  return success('Messaggio aggiunto.');
}

/**
 * Decisione sulla chiusura proposta (puntata 91): proposta e versione sono quelle mostrate. Se nel frattempo la proposta non
 * aspetta più o il compito è cambiato si ricarica la scheda e lo si dice, senza riprovare.
 */
async function decideClosure(id: string, form: FormData, decision: 'accept' | 'decline'): Promise<FormState> {
  if (!UUID.test(id)) return formError('Compito non valido.');
  const path = `/tasks/${encodeURIComponent(id)}/closure/${decision}`;
  const result =
    decision === 'accept'
      ? await submitForm<AgentTaskDetailResponse>(agentTaskClosureAcceptSpec, form, path, 'POST')
      : await submitForm<AgentTaskDetailResponse>(agentTaskClosureDeclineSpec, form, path, 'POST');
  if (!result.ok) {
    taskConflict(id, result.code, 'chiuso');
    const esito = result.code === 'AGENT_TASK_CLOSURE_NOT_PENDING' ? 'chiusura-non-in-attesa' : result.code === 'AGENT_TASK_TRANSITION_NOT_ALLOWED' ? 'chiusura-bloccato' : null;
    if (esito === null) return result.state;
    refreshPages();
    redirect(`${agentTaskHref(id)}?esito=${esito}`);
  }
  refreshPages();
  redirect(`${agentTaskHref(id)}?esito=${decision === 'accept' ? 'chiusura-accettata' : 'chiusura-rimandata'}`);
}

export async function acceptAgentTaskClosure(id: string, form: FormData): Promise<FormState> {
  return decideClosure(id, form, 'accept');
}

export async function declineAgentTaskClosure(id: string, form: FormData): Promise<FormState> {
  return decideClosure(id, form, 'decline');
}

/**
 * Risposte alle domande dell'agente (puntata 98), un solo messaggio composto dal server. Se quelle domande non aspettano più
 * (risposta già data, aggiornamento più recente, chiusura proposta) si ricarica la scheda e lo si dice, senza riprovare.
 */
export async function answerAgentTaskQuestions(id: string, form: FormData): Promise<FormState> {
  if (!UUID.test(id)) return formError('Compito non valido.');
  const result = await submitForm<AgentTaskNoteResponse>(agentTaskQuestionsAnswerSpec, form, `/tasks/${encodeURIComponent(id)}/questions/answer`, 'POST', questionsFieldOf(form));
  if (!result.ok) {
    taskConflict(id, result.code, 'chiuso');
    if (result.code !== 'AGENT_TASK_QUESTIONS_NOT_OPEN') return result.state;
    refreshPages();
    redirect(`${agentTaskHref(id)}?esito=domande-non-aperte`);
  }
  refreshPages();
  redirect(`${agentTaskHref(id)}?esito=risposte-inviate`);
}

/** «Chiedi un aggiornamento adesso»: il compito è quello della scheda, l'agente quello di adesso (legati con `bind`). */
export async function requestAgentTaskUpdate(id: string, taskKey: string): Promise<FormState> {
  if (!UUID.test(id) || !isAgentTaskUpdateTaskKey(taskKey)) return formError('Compito non valido.');
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey, agentTaskId: id }, { fields: [] });
  // Anche un rifiuto (un aggiornamento già in corso, il compito chiuso nel frattempo) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(taskKey).queued);
}

export async function saveAgentTaskHeartbeat(form: FormData): Promise<FormState> {
  const result = await submitForm<AgentTaskHeartbeatResponse>(agentTaskHeartbeatSpec, form, '/tasks/heartbeat', 'PUT');
  if (!result.ok) {
    if (result.code === 'AGENT_TASK_HEARTBEAT_VERSION_CONFLICT') {
      refreshPages();
      redirect(`${HEARTBEAT_HREF}?esito=battito-cambiato`);
    }
    return result.state;
  }
  refreshPages();
  redirect(`${HEARTBEAT_HREF}?esito=battito-salvato`);
}
