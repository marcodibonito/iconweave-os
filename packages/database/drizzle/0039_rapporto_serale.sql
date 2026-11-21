-- Migrazione 0039: rapporto della sera del CEO (21/11/2026, Sprint 2; baseline sezione 8, CEO AI: «Briefing 07:30, report
-- 19:00»). Compito `ceo.evening_report`, gemello del briefing del mattino: senza soggetto, chiesto a mano o pianificato.
--
-- 1. `agent_report_schedules_task_key_ck`: il compito si può pianificare (come `ceo.briefing` e `cto.system_report`).
-- 2. `notifications_report_ck`: gli avvisi dei rapporti pianificati (`agent_report_ready`, `agent_report_failed`) ammettono
--    il compito; il resto del vincolo (stato, motivo a codici chiusi) è quello della 0025, invariato.
-- 3. `agent_reports_output_checks_ck`: `output_checks` obbligatorio anche per il rapporto della sera completato (controlli
--    deterministici di numeri e azioni), come per la qualificazione e i compiti sulle trattative.
-- Il resto vale già per ogni compito senza soggetto: nessun soggetto (`agent_reports_subject_ck`), un solo rapporto in coda o
-- in corso per azienda e compito (`agent_reports_active_uq`), al più un pianificato al giorno (`agent_reports_scheduled_uq`),
-- l'agente del compito (`ceo`, registrato dalla 0020) nel guardiano, i turni per azienda, compito e giorno. I guardiani non
-- elencano i compiti: non cambiano.
-- Nessuna tabella nuova: restano 58.

alter table agent_report_schedules drop constraint agent_report_schedules_task_key_ck;
--> statement-breakpoint
alter table agent_report_schedules add constraint agent_report_schedules_task_key_ck
  check (task_key in ('ceo.briefing', 'cto.system_report', 'ceo.evening_report'));
--> statement-breakpoint
alter table notifications drop constraint notifications_report_ck;
--> statement-breakpoint
alter table notifications add constraint notifications_report_ck check (
  (kind in ('agent_report_ready', 'agent_report_failed')) = (report_task_key is not null)
  and (report_task_key is null or report_task_key in ('ceo.briefing', 'cto.system_report', 'ceo.evening_report'))
  and (report_level is null or (kind = 'agent_report_ready' and report_level in ('ok', 'attention', 'critical')))
  and ((kind = 'agent_report_failed') = (report_reason is not null))
  and (report_reason is null or report_reason in (
    'budget', 'emergency_stop', 'model', 'region', 'provider', 'output', 'expired', 'input', 'other')));
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_output_checks_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_output_checks_ck check (
  (output_checks is null or (status = 'completed' and jsonb_typeof(output_checks) = 'object'))
  and (task_key not in ('cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review',
                        'ceo.offer_assessment', 'ceo.evening_report')
       or status <> 'completed' or output_checks is not null));
