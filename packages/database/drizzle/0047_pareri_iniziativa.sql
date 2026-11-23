-- Migrazione 0047: pareri sull'iniziativa (23/11/2026, Sprint 5; baseline v3.2 sezione 19, UC 03: «Il CMO valuta problema
-- e interesse potenziale; il CTO valuta fattibilità; il CFO stima investimento e sostenibilità. Il CEO formula una
-- raccomandazione con opzione di non procedere»). Quattro compiti con l'iniziativa per soggetto, chiesti solo a mano, mai
-- pianificati: `cmo.initiative_review`, `cto.initiative_review`, `cfo.initiative_review`, `ceo.initiative_recommendation`.
--
-- 1. `agent_reports_subject_ck`: l'iniziativa (colonna della 0046) è obbligatoria per il dossier e per i quattro pareri,
--    vietata per gli altri compiti (gli altri soggetti come nella 0046).
-- 2. `agent_reports_output_checks_ck`: `output_checks` obbligatorio anche per i pareri completati.
-- 3. `manual_baseline_versions_task_key_ck`: il riferimento del lavoro manuale (0041) si può dare anche per i pareri.
-- Restano invariati: `agent_reports_subject_origin_ck` (con un soggetto solo `manual`, già dalla 0046),
-- `agent_reports_active_initiative_uq` (un solo rapporto in coda o in corso per azienda, COMPITO e iniziativa: un parere
-- del CMO in corso non ferma quello del CTO), il guardiano (l'agente del compito è il prefisso della chiave) e le
-- pianificazioni e gli avvisi dei pianificati, che non ammettono questi compiti.
-- Nessuna tabella nuova: restano 63.

alter table agent_reports drop constraint agent_reports_subject_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_subject_ck check (
  (task_key = 'cmo.lead_qualification') = (lead_id is not null)
  and (task_key = 'cmo.mail_triage') = (mail_candidate_id is not null)
  and (task_key in ('cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review', 'ceo.offer_assessment')) = (opportunity_id is not null)
  and (task_key in ('rnd.initiative_dossier', 'cmo.initiative_review', 'cto.initiative_review', 'cfo.initiative_review',
                    'ceo.initiative_recommendation')) = (initiative_id is not null));
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_output_checks_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_output_checks_ck check (
  (output_checks is null or (status = 'completed' and jsonb_typeof(output_checks) = 'object'))
  and (task_key not in ('cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review',
                        'ceo.offer_assessment', 'ceo.evening_report', 'cfo.commentary', 'rnd.weekly_review',
                        'rnd.initiative_dossier', 'cmo.initiative_review', 'cto.initiative_review', 'cfo.initiative_review',
                        'ceo.initiative_recommendation')
       or status <> 'completed' or output_checks is not null));
--> statement-breakpoint
alter table manual_baseline_versions drop constraint manual_baseline_versions_task_key_ck;
--> statement-breakpoint
alter table manual_baseline_versions add constraint manual_baseline_versions_task_key_ck check (task_key in (
  'cto.system_report', 'ceo.briefing', 'cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate',
  'cfo.offer_review', 'ceo.offer_assessment', 'ceo.evening_report', 'cfo.commentary', 'rnd.weekly_review',
  'rnd.initiative_dossier', 'cmo.initiative_review', 'cto.initiative_review', 'cfo.initiative_review',
  'ceo.initiative_recommendation'));
