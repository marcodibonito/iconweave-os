-- Migrazione 0045: rassegna settimanale della ricerca (22/11/2026, Sprint 5; baseline v3.2 sezione 8, Head of R&D:
-- «Lunedì e incarichi del CEO»; sezione 19: fatti, inferenze e ipotesi distinti; sezione 31: Sprint 5 «Ricerca
-- settimanale»). Compito `rnd.weekly_review`, primo compito dell'agente R&D (`rnd`, registrato dalla 0020): senza
-- soggetto, chiesto a mano o pianificato.
--
-- 1. `agent_report_schedules_task_key_ck`: il compito si può pianificare (come il briefing, il rapporto della sera e il
--    rapporto tecnico del CTO).
-- 2. `agent_report_schedule_turns_skip_ck`: un turno pianificato si salta anche con `NOTHING_TO_REVIEW` (nessuna
--    iniziativa aperta né chiusa negli ultimi sette giorni: la rassegna non parte e lo dice).
-- 3. `notifications_report_ck`: gli avvisi dei rapporti pianificati (`agent_report_ready`, `agent_report_failed`)
--    ammettono il compito; il resto del vincolo (stato, motivo a codici chiusi) è quello della 0039, invariato.
-- 4. `agent_reports_output_checks_ck`: `output_checks` obbligatorio anche per la rassegna completata (controlli
--    deterministici di numeri, azioni, riferimenti, rischi e ipotesi).
-- 5. `manual_baseline_versions_task_key_ck`: il riferimento del lavoro manuale (0041) si può dare anche per la rassegna.
-- Il resto vale già per ogni compito senza soggetto: nessun soggetto (`agent_reports_subject_ck`), un solo rapporto in coda
-- o in corso per azienda e compito (`agent_reports_active_uq`), al più un pianificato al giorno (`agent_reports_scheduled_uq`),
-- l'agente del compito nel guardiano (prima parte della chiave = `rnd`). I guardiani non elencano i compiti: non cambiano.
-- Nessuna tabella nuova: restano 63.

alter table agent_report_schedules drop constraint agent_report_schedules_task_key_ck;
--> statement-breakpoint
alter table agent_report_schedules add constraint agent_report_schedules_task_key_ck
  check (task_key in ('ceo.briefing', 'cto.system_report', 'ceo.evening_report', 'rnd.weekly_review'));
--> statement-breakpoint
alter table agent_report_schedule_turns drop constraint agent_report_schedule_turns_skip_ck;
--> statement-breakpoint
alter table agent_report_schedule_turns add constraint agent_report_schedule_turns_skip_ck check (
  skip_code is null or skip_code in ('BUDGET_NOT_SET', 'EMERGENCY_STOP', 'REPORT_PENDING', 'AGENT_MISSING', 'NOTHING_TO_REVIEW'));
--> statement-breakpoint
alter table notifications drop constraint notifications_report_ck;
--> statement-breakpoint
alter table notifications add constraint notifications_report_ck check (
  (kind in ('agent_report_ready', 'agent_report_failed')) = (report_task_key is not null)
  and (report_task_key is null or report_task_key in ('ceo.briefing', 'cto.system_report', 'ceo.evening_report', 'rnd.weekly_review'))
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
                        'ceo.offer_assessment', 'ceo.evening_report', 'cfo.commentary', 'rnd.weekly_review')
       or status <> 'completed' or output_checks is not null));
--> statement-breakpoint
alter table manual_baseline_versions drop constraint manual_baseline_versions_task_key_ck;
--> statement-breakpoint
alter table manual_baseline_versions add constraint manual_baseline_versions_task_key_ck check (task_key in (
  'cto.system_report', 'ceo.briefing', 'cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate',
  'cfo.offer_review', 'ceo.offer_assessment', 'ceo.evening_report', 'cfo.commentary', 'rnd.weekly_review'));
