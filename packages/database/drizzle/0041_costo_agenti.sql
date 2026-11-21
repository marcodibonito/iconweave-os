-- Migrazione 0041: giudizio del proprietario sui rapporti degli agenti e riferimento manuale per compito (21/11/2026,
-- Sprint 4; baseline sezione 26, indicatori «Cost per accepted task», «Task success rate», «Rework rate» e «Human
-- intervention rate»; Sprint 4: «costo per task confrontato con la baseline manuale»).
--
-- 1. `agent_report_verdicts`: il giudizio del proprietario su un rapporto completato (accettato, da rifare, scartato),
--    con una nota facoltativa (al più 500 caratteri), in sola aggiunta: il giudizio si cambia scrivendo una versione
--    nuova (1, 2, 3… per rapporto, imposte dal trigger) e vale l'ultima; la storia resta. Solo su un rapporto
--    `completed` della stessa azienda (chiave esterna composta), autore utente della stessa azienda. Nessuna modifica,
--    nessuna cancellazione. È un atto del proprietario: nessun agente scrive qui (la tabella non ha un agente).
-- 2. `manual_baseline_versions`: quanto costerebbe a mano un risultato di un compito dei rapporti, dichiarato dal
--    proprietario, a versioni in sola aggiunta per azienda e compito (1, 2, 3…, dal trigger): minuti per risultato
--    (interi, tra 1 e 6000, preparazione, revisione e rilavorazione comprese), costo orario facoltativo (> 0,
--    `numeric(10,2)`, solo EUR), descrizione del campione e del periodo misurato e motivo obbligatori (al più 500
--    caratteri), autore della stessa azienda. Nessun valore predefinito né proposto: senza una versione il confronto con
--    il lavoro manuale non si calcola e lo si dice (`BASELINE_NOT_SET`).
-- 3. `audit_events`: tipi `agent_report_verdict` (del proprietario, con il rapporto nei dettagli; la nota, se c'è, nel
--    motivo) e `manual_baseline_changed` (del proprietario, con il motivo obbligatorio), scritti dall'API nella stessa
--    transazione della riga.
-- Gli indicatori li calcola il codice alla lettura (`agent-cost-rules.ts` di core), mai salvati.
-- Due tabelle nuove: 60.

create table agent_report_verdicts (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  report_id        uuid not null,
  version          integer not null,
  verdict          text not null,
  note             text,
  decided_by       uuid not null,
  decided_at       timestamptz not null default now(),
  constraint agent_report_verdicts_organization_id_id_uq unique (organization_id, id),
  constraint agent_report_verdicts_version_uq unique (organization_id, report_id, version),
  constraint agent_report_verdicts_report_id_fkey foreign key (organization_id, report_id) references agent_reports (organization_id, id),
  constraint agent_report_verdicts_decided_by_fkey foreign key (organization_id, decided_by) references users (organization_id, id),
  constraint agent_report_verdicts_version_ck check (version >= 1),
  constraint agent_report_verdicts_verdict_ck check (verdict in ('accepted', 'rework', 'rejected')),
  constraint agent_report_verdicts_note_ck check (note is null or (btrim(note) <> '' and char_length(note) <= 500))
);
--> statement-breakpoint

-- Sola aggiunta, solo su un rapporto completato; la versione nuova è l'ultima del rapporto + 1 (la prima è 1). Il
-- rapporto si legge `for share`: un rapporto finito non cambia più (guardiano della 0023), quindi lo stato letto vale.
create function agent_report_verdicts_guard() returns trigger language plpgsql as $$
declare
  report_status text;
  latest integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_report_verdicts_guard: un giudizio non si modifica né si cancella: se ne scrive uno nuovo';
  end if;
  select r.status into report_status from agent_reports r
    where r.organization_id = new.organization_id and r.id = new.report_id for share;
  if report_status is distinct from 'completed' then
    raise exception 'agent_report_verdicts_guard: si giudica solo un rapporto completato, non %', coalesce(report_status, '?')
      using errcode = 'check_violation';
  end if;
  select coalesce(max(version), 0) into latest from agent_report_verdicts
    where organization_id = new.organization_id and report_id = new.report_id;
  if new.version <> latest + 1 then
    raise exception 'agent_report_verdicts_guard: la versione nuova è %, non %', latest + 1, new.version using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_report_verdicts_guard before insert or update or delete on agent_report_verdicts
  for each row execute function agent_report_verdicts_guard();
--> statement-breakpoint

create table manual_baseline_versions (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  task_key            text not null,
  version             integer not null,
  minutes_per_result  integer not null,
  hourly_cost         numeric(10, 2),
  currency            char(3) not null default 'EUR',
  sample              text not null,
  reason              text not null,
  created_by          uuid not null,
  created_at          timestamptz not null default now(),
  constraint manual_baseline_versions_organization_id_id_uq unique (organization_id, id),
  constraint manual_baseline_versions_version_uq unique (organization_id, task_key, version),
  constraint manual_baseline_versions_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint manual_baseline_versions_version_ck check (version >= 1),
  constraint manual_baseline_versions_task_key_ck check (task_key in (
    'cto.system_report', 'ceo.briefing', 'cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cto.offer_estimate',
    'cfo.offer_review', 'ceo.offer_assessment', 'ceo.evening_report', 'cfo.commentary')),
  constraint manual_baseline_versions_minutes_ck check (minutes_per_result between 1 and 6000),
  constraint manual_baseline_versions_hourly_cost_ck check (hourly_cost is null or hourly_cost > 0),
  constraint manual_baseline_versions_currency_ck check (currency = 'EUR'),
  constraint manual_baseline_versions_sample_ck check (btrim(sample) <> '' and char_length(sample) <= 500),
  constraint manual_baseline_versions_reason_ck check (btrim(reason) <> '' and char_length(reason) <= 500)
);
--> statement-breakpoint

-- Sola aggiunta: nessuna modifica né cancellazione; la versione nuova è l'ultima del compito + 1 (la prima è 1).
create function manual_baseline_versions_guard() returns trigger language plpgsql as $$
declare
  latest integer;
begin
  if tg_op <> 'INSERT' then
    raise exception 'manual_baseline_versions_guard: una versione del riferimento manuale non si modifica né si cancella';
  end if;
  select coalesce(max(version), 0) into latest from manual_baseline_versions
    where organization_id = new.organization_id and task_key = new.task_key;
  if new.version <> latest + 1 then
    raise exception 'manual_baseline_versions_guard: la versione nuova è %, non %', latest + 1, new.version using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger manual_baseline_versions_guard before insert or update or delete on manual_baseline_versions
  for each row execute function manual_baseline_versions_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Audit: giudizio e riferimento manuale sono atti del proprietario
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
    'internal_cost_changed',
    'agent_report_verdict', 'manual_baseline_changed')),
  add constraint audit_events_agent_report_verdict_ck check (kind <> 'agent_report_verdict' or actor_kind = 'owner'),
  add constraint audit_events_manual_baseline_ck check (
    kind <> 'manual_baseline_changed' or (actor_kind = 'owner' and btrim(coalesce(reason, '')) <> ''));
