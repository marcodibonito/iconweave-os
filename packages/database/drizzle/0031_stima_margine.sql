-- Migrazione 0031: costo giornaliero interno e stima del CTO su una trattativa (19/11/2026, Sprint 3; baseline sezione
-- 17, UC 01: «CMO qualifica, CTO stima, CFO margine»).
--
-- 1. `internal_cost_versions`: costo di una giornata di lavoro di una persona e soglia di margine, dichiarati dal
--    proprietario, in sola aggiunta, a versioni in fila (1, 2, 3…) imposte dal trigger: costo in euro (> 0,
--    `numeric(10,2)`), valuta solo EUR per ora, soglia in percentuale tra 0 e 100, motivo obbligatorio (al più 500
--    caratteri), autore (utente della stessa azienda). Nessuna modifica, nessuna cancellazione; nessun valore
--    predefinito: senza una versione il margine non si calcola. Il margine lo calcola il codice alla lettura, mai salvato.
-- 2. `audit_events`: tipo `internal_cost_changed`, del proprietario, con il motivo.
-- 3. `agent_reports.opportunity_id` anche per la stima del CTO (`cto.offer_estimate`): obbligatoria per quel compito
--    come per `cmo.offer_draft`, vietata per gli altri; `output_checks` obbligatorio anche per la stima completata. Un
--    solo rapporto in coda o in corso per azienda, compito e trattativa: l'indice `agent_reports_active_opportunity_uq`
--    della 0029 è già per compito, e il guardiano della 0029 tiene già la trattativa nell'identità del rapporto.
-- Una tabella nuova: 57.

create table internal_cost_versions (
  id                        uuid primary key default gen_random_uuid(),
  organization_id           uuid not null references organizations(id),
  version                   integer not null,
  daily_cost                numeric(10, 2) not null,
  currency                  char(3) not null default 'EUR',
  margin_threshold_percent  numeric(5, 2) not null,
  reason                    text not null,
  created_by                uuid not null,
  created_at                timestamptz not null default now(),
  constraint internal_cost_versions_organization_id_id_uq unique (organization_id, id),
  constraint internal_cost_versions_version_uq unique (organization_id, version),
  constraint internal_cost_versions_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint internal_cost_versions_version_ck check (version >= 1),
  constraint internal_cost_versions_daily_cost_ck check (daily_cost > 0),
  constraint internal_cost_versions_currency_ck check (currency = 'EUR'),
  constraint internal_cost_versions_threshold_ck check (margin_threshold_percent >= 0 and margin_threshold_percent <= 100),
  constraint internal_cost_versions_reason_ck check (btrim(reason) <> '' and char_length(reason) <= 500)
);
--> statement-breakpoint

-- Sola aggiunta: nessuna modifica né cancellazione; la versione nuova è l'ultima + 1 (la prima è 1).
create function internal_cost_versions_guard() returns trigger language plpgsql as $$
declare
  latest integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'internal_cost_versions_guard: una versione del costo interno non si modifica né si cancella';
  end if;
  select coalesce(max(version), 0) into latest from internal_cost_versions where organization_id = new.organization_id;
  if new.version <> latest + 1 then
    raise exception 'internal_cost_versions_guard: la versione nuova è %, non %', latest + 1, new.version using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger internal_cost_versions_guard before insert or update or delete on internal_cost_versions
  for each row execute function internal_cost_versions_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Audit: il costo interno è un atto del proprietario, con il motivo
-- ---------------------------------------------------------------------------------------------------------------
alter table audit_events
  drop constraint audit_events_kind_ck,
  add constraint audit_events_kind_ck check (kind in (
    'governor_decision', 'action_result', 'reconciliation',
    'policy_changed', 'policy_change_rejected', 'emergency_stop_activated', 'emergency_stop_released',
    'approval_requested', 'approval_approved', 'approval_rejected', 'approval_revoked', 'approval_consumed',
    'approval_expired', 'approval_requeued',
    'reconciliation_requested', 'reconciliation_manual',
    'model_catalog_changed', 'model_assignment_changed', 'model_override_created', 'model_override_revoked',
    'model_budget_changed', 'agent_report_schedule_changed',
    'model_comparison_created', 'model_comparison_revealed', 'model_comparison_cancelled',
    'internal_cost_changed')),
  add constraint audit_events_internal_cost_ck check (
    kind <> 'internal_cost_changed' or (actor_kind = 'owner' and btrim(coalesce(reason, '')) <> ''));
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Stima del CTO: la trattativa come soggetto del rapporto
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_reports drop constraint agent_reports_subject_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_subject_ck check (
  (task_key = 'cmo.lead_qualification') = (lead_id is not null)
  and (task_key = 'cmo.mail_triage') = (mail_candidate_id is not null)
  and (task_key in ('cmo.offer_draft', 'cto.offer_estimate')) = (opportunity_id is not null));
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_output_checks_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_output_checks_ck check (
  (output_checks is null or (status = 'completed' and jsonb_typeof(output_checks) = 'object'))
  and (task_key not in ('cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate')
       or status <> 'completed' or output_checks is not null));
