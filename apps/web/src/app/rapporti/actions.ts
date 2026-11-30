'use server';

// Server Action dei rapporti degli agenti: inoltra all'API con il cookie del proprietario. Il rapporto lo scrive il
// worker, chiamando il modello dalla porta d'ingresso dei modelli: qui si chiede soltanto di accodarlo.
import type { AgentReportResponse, AgentReportScheduleResponse, SchedulableReportTaskKey } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../lib/api-data';
import { BRIEFING_TASK, EVENING_TASK, reportTask, SYSTEM_REPORT_TASK, WEEKLY_REVIEW_TASK } from '../../lib/agent-report-labels';
import { PLANNING_TASK } from '../../lib/task-planning-labels';
import { prepare } from '../../lib/crm-forms';
import { type FormState, success } from '../../lib/form-state';
import { REPORT_SCHEDULE_FIELDS, reportScheduleSpec, scheduleAnchor } from '../../lib/report-schedule-labels';
import { REPORT_TASK_CARD_PARAM } from '../../lib/report-task-card';
import { refreshPages } from '../../lib/submit';

/** Il compito non arriva dal browser: ogni compito ha la sua azione, con il compito scritto qui. */
async function requestReport(taskKey: SchedulableReportTaskKey): Promise<FormState> {
  const result = await apiSend<AgentReportResponse>('/agent-reports', 'POST', { taskKey }, { fields: [] });
  // Anche un rifiuto (per esempio un rapporto già in corso) ricarica la pagina: la verifica preventiva lo mostra.
  refreshPages();
  if (!result.ok) return result.state;
  return success(reportTask(taskKey).queued);
}

/** Briefing del mattino del CEO, chiesto a mano. */
export async function requestBriefing(): Promise<FormState> {
  return requestReport(BRIEFING_TASK);
}

/** Proposte di compito del CEO, chieste a mano (da `/rapporti` e da `/compiti`). */
export async function requestTaskPlanning(): Promise<FormState> {
  return requestReport(PLANNING_TASK);
}

/** Rapporto della sera del CEO, chiesto a mano. */
export async function requestEveningReport(): Promise<FormState> {
  return requestReport(EVENING_TASK);
}

/** Rassegna settimanale della ricerca, chiesta a mano. */
export async function requestWeeklyReview(): Promise<FormState> {
  return requestReport(WEEKLY_REVIEW_TASK);
}

/** Rapporto tecnico del CTO. */
export async function requestSystemReport(): Promise<FormState> {
  return requestReport(SYSTEM_REPORT_TASK);
}

/**
 * Versione nuova della pianificazione (`PUT /agent-reports/schedules/{compito}`): il compito è scritto qui, non arriva
 * dal browser. Salvata ⇒ la pagina si ricarica con l'esito; versione cambiata altrove ⇒ ricarica con l'avviso; accensione
 * bloccata (tetto, agente, modello) ⇒ il motivo in cima al modulo.
 */
async function saveSchedule(taskKey: SchedulableReportTaskKey, form: FormData): Promise<FormState> {
  const prepared = prepare(reportScheduleSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<AgentReportScheduleResponse>(`/agent-reports/schedules/${encodeURIComponent(taskKey)}`, 'PUT', prepared.input, {
    fields: REPORT_SCHEDULE_FIELDS,
  });
  // Il compito nell'indirizzo riapre la sua scheda (l'ancora non arriva al server).
  const anchor = `&${REPORT_TASK_CARD_PARAM}=${encodeURIComponent(taskKey)}#${scheduleAnchor(taskKey)}`;
  if (!result.ok) {
    if (result.code !== 'AGENT_REPORT_SCHEDULE_VERSION_CONFLICT') return result.state;
    refreshPages();
    redirect(`/rapporti?esito=pianificazione-in-conflitto${anchor}`);
  }
  refreshPages();
  redirect(`/rapporti?esito=${result.data.enabled ? 'pianificazione-accesa' : 'pianificazione-spenta'}${anchor}`);
}

/** Pianificazione del briefing del mattino. */
export async function saveBriefingSchedule(form: FormData): Promise<FormState> {
  return saveSchedule(BRIEFING_TASK, form);
}

/** Pianificazione delle proposte di compito del CEO. */
export async function saveTaskPlanningSchedule(form: FormData): Promise<FormState> {
  return saveSchedule(PLANNING_TASK, form);
}

/** Pianificazione del rapporto della sera del CEO. */
export async function saveEveningReportSchedule(form: FormData): Promise<FormState> {
  return saveSchedule(EVENING_TASK, form);
}

/** Pianificazione del rapporto tecnico del CTO. */
export async function saveSystemReportSchedule(form: FormData): Promise<FormState> {
  return saveSchedule(SYSTEM_REPORT_TASK, form);
}

/** Pianificazione della rassegna settimanale della ricerca. */
export async function saveWeeklyReviewSchedule(form: FormData): Promise<FormState> {
  return saveSchedule(WEEKLY_REVIEW_TASK, form);
}
