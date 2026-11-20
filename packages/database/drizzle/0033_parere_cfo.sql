-- Migrazione 0033: parere del CFO sull'offerta di una trattativa (20/11/2026, Sprint 3; baseline sezione 17, UC 01: «il
-- CFO verifica costi diretti, margine e ipotesi»).
--
-- `agent_reports.opportunity_id` anche per il parere del CFO (`cfo.offer_review`): obbligatoria per quel compito come per
-- `cmo.offer_draft` e `cto.offer_estimate`, vietata per gli altri; `output_checks` obbligatorio anche per il parere
-- completato. Il resto vale già per ogni compito con una trattativa: mai pianificato (`agent_reports_subject_origin_ck`
-- della 0029), un solo rapporto in coda o in corso per azienda, compito e trattativa (`agent_reports_active_opportunity_uq`
-- della 0029, già per compito), la trattativa nell'identità del rapporto (guardiano della 0029), l'agente del compito
-- (`cfo`, registrato dalla 0005) e le chiamate dello stesso agente e compito (guardiano). Il guardiano non elenca i
-- compiti: non cambia.
-- Nessuna tabella nuova: 57.

alter table agent_reports drop constraint agent_reports_subject_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_subject_ck check (
  (task_key = 'cmo.lead_qualification') = (lead_id is not null)
  and (task_key = 'cmo.mail_triage') = (mail_candidate_id is not null)
  and (task_key in ('cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review')) = (opportunity_id is not null));
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_output_checks_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_output_checks_ck check (
  (output_checks is null or (status = 'completed' and jsonb_typeof(output_checks) = 'object'))
  and (task_key not in ('cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review')
       or status <> 'completed' or output_checks is not null));
