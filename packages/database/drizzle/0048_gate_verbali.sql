-- Migrazione 0048: registro dei gate G1–G5 con i verbali di decisione del proprietario (23/11/2026, Sprint 5; baseline
-- v3.2 sezione 28, «Gate di rilascio e accettazione MVP» e «Verbale di decisione», con le prove della sezione 27).
--
-- Il codice mostra le evidenze; il proprietario firma. Un verbale è un DOCUMENTO: non cambia policy, capability, budget,
-- tetti né autonomia del CEO (regole 1, 6, 9 e 12). `allowed_capabilities` e `approved_budget_eur` sono testo e numero
-- descrittivi del verbale, mai applicati da nessuna parte.
--
-- 1. `gate_decisions`: un verbale per azienda e gate, a versioni in fila (1, 2, 3… per azienda e gate, imposte dal
--    trigger), in sola aggiunta: nessuna modifica, nessuna cancellazione. Contenuto della sezione 28: decisione
--    (`go`, `go_limited`, `no_go`), versione rilasciata, evidenze attestate dal proprietario (`attested`: per ognuna
--    codice e nota facoltativa al più 500 caratteri), evidenze del sistema non soddisfatte confermate
--    (`acknowledged_unmet`: solo codici; vuoto con un No-Go), difetti residui, capability consentite (testo), budget
--    approvato (facoltativo, > 0), durata della delega (facoltativa), owner, condizioni di revoca, data di revisione
--    (obbligatoria), condizioni per ripresentarsi (obbligatorie e non vuote SOLO con un No-Go, vietate altrimenti),
--    motivo obbligatorio, fotografia delle evidenze valutate dal server al momento della firma e la sua impronta
--    (SHA-256 esadecimale del JSON canonico, calcolata dall'API con l'hash canonico di core), autore utente della stessa
--    azienda. Data di revisione e durata della delega non prima del giorno della firma nel fuso Europe/Rome. Che i codici
--    attestati siano evidenze `owner` del gate e che quelli confermati siano esattamente le `system` non soddisfatte lo
--    controlla l'API sull'elenco chiuso di core; qui la forma.
-- 2. `audit_events`: tipo `gate_decision_recorded` (del proprietario, con il gate nei dettagli e il motivo), scritto
--    dall'API nella stessa transazione del verbale.
-- Una tabella nuova: 64.

-- Codici delle evidenze: insieme di stringhe distinte nel formato di core (`GATE_EVIDENCE_CODE_PATTERN`).
create function gate_codes_valid(value jsonb) returns boolean language plpgsql immutable as $$
begin
  if value is null or jsonb_typeof(value) <> 'array' or jsonb_array_length(value) > 50 then
    return false;
  end if;
  if exists (
    select 1 from jsonb_array_elements(value) as e(item)
    where jsonb_typeof(e.item) <> 'string' or (e.item #>> '{}') !~ '^[A-Z][A-Z0-9_]{1,39}$'
  ) then
    return false;
  end if;
  return (select count(distinct e.item #>> '{}') from jsonb_array_elements(value) as e(item)) = jsonb_array_length(value);
end $$;
--> statement-breakpoint

-- Evidenze attestate: elenco di oggetti con esattamente `code` (formato di core, distinti) e `note` (null o testo non
-- vuoto al più di 500 caratteri).
create function gate_attested_valid(value jsonb) returns boolean language plpgsql immutable as $$
begin
  if value is null or jsonb_typeof(value) <> 'array' or jsonb_array_length(value) > 50 then
    return false;
  end if;
  if exists (select 1 from jsonb_array_elements(value) as e(item) where jsonb_typeof(e.item) <> 'object') then
    return false;
  end if;
  if exists (
    select 1 from jsonb_array_elements(value) as e(item)
    where (select count(*) from jsonb_object_keys(e.item)) <> 2
      or not (e.item ? 'code' and e.item ? 'note')
      or jsonb_typeof(e.item -> 'code') <> 'string'
      or (e.item ->> 'code') !~ '^[A-Z][A-Z0-9_]{1,39}$'
      or not (
        jsonb_typeof(e.item -> 'note') = 'null'
        or (jsonb_typeof(e.item -> 'note') = 'string' and btrim(e.item ->> 'note') <> '' and char_length(e.item ->> 'note') <= 500))
  ) then
    return false;
  end if;
  return (select count(distinct e.item ->> 'code') from jsonb_array_elements(value) as e(item)) = jsonb_array_length(value);
end $$;
--> statement-breakpoint

create table gate_decisions (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references organizations(id),
  gate_key               text not null,
  version                integer not null,
  decision               text not null,
  released_version       text not null,
  attested               jsonb not null default '[]'::jsonb,
  acknowledged_unmet     jsonb not null default '[]'::jsonb,
  residual_defects       text,
  allowed_capabilities   text,
  approved_budget_eur    numeric(10, 2),
  delegation_until       date,
  owner_name             text not null,
  revocation_conditions  text,
  review_on              date not null,
  resubmit_conditions    text,
  reason                 text not null,
  evidence_snapshot      jsonb not null,
  evidence_hash          text not null,
  decided_by             uuid not null,
  decided_at             timestamptz not null default now(),
  constraint gate_decisions_organization_id_id_uq unique (organization_id, id),
  constraint gate_decisions_version_uq unique (organization_id, gate_key, version),
  constraint gate_decisions_decided_by_fkey foreign key (organization_id, decided_by) references users (organization_id, id),
  constraint gate_decisions_gate_key_ck check (gate_key in ('G1', 'G2', 'G3', 'G4', 'G5')),
  constraint gate_decisions_version_ck check (version >= 1),
  constraint gate_decisions_decision_ck check (decision in ('go', 'go_limited', 'no_go')),
  constraint gate_decisions_released_version_ck check (btrim(released_version) <> '' and char_length(released_version) <= 100),
  constraint gate_decisions_owner_name_ck check (btrim(owner_name) <> '' and char_length(owner_name) <= 200),
  constraint gate_decisions_reason_ck check (btrim(reason) <> '' and char_length(reason) <= 2000),
  constraint gate_decisions_residual_defects_ck check (
    residual_defects is null or (btrim(residual_defects) <> '' and char_length(residual_defects) <= 2000)),
  constraint gate_decisions_allowed_capabilities_ck check (
    allowed_capabilities is null or (btrim(allowed_capabilities) <> '' and char_length(allowed_capabilities) <= 2000)),
  constraint gate_decisions_revocation_conditions_ck check (
    revocation_conditions is null or (btrim(revocation_conditions) <> '' and char_length(revocation_conditions) <= 2000)),
  -- condizioni per ripresentarsi: obbligatorie e non vuote solo con un No-Go, vietate con un Go
  constraint gate_decisions_resubmit_ck check (
    (decision = 'no_go') = (resubmit_conditions is not null)
    and (resubmit_conditions is null or (btrim(resubmit_conditions) <> '' and char_length(resubmit_conditions) <= 2000))),
  constraint gate_decisions_budget_ck check (approved_budget_eur is null or approved_budget_eur > 0),
  constraint gate_decisions_attested_ck check (gate_attested_valid(attested)),
  -- con un No-Go non si conferma nulla: le evidenze non soddisfatte restano nella fotografia
  constraint gate_decisions_acknowledged_ck check (
    gate_codes_valid(acknowledged_unmet) and (decision <> 'no_go' or acknowledged_unmet = '[]'::jsonb)),
  -- `coalesce`: una chiave assente darebbe NULL, che un CHECK lascerebbe passare
  constraint gate_decisions_snapshot_ck check (coalesce(
    jsonb_typeof(evidence_snapshot) = 'object'
    and evidence_snapshot ->> 'gateKey' = gate_key
    and jsonb_typeof(evidence_snapshot -> 'facts') = 'object'
    and jsonb_typeof(evidence_snapshot -> 'evidence') = 'array', false)),
  constraint gate_decisions_hash_ck check (evidence_hash ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint

-- Sola aggiunta: nessuna modifica né cancellazione; la versione nuova è l'ultima del gate + 1 (la prima è 1); data di
-- revisione e durata della delega non prima del giorno della firma a Roma.
create function gate_decisions_guard() returns trigger language plpgsql as $$
declare
  latest integer;
  signed_on date;
begin
  if tg_op <> 'INSERT' then
    raise exception 'gate_decisions_guard: un verbale non si modifica né si cancella: se ne scrive uno nuovo';
  end if;
  select coalesce(max(version), 0) into latest from gate_decisions
    where organization_id = new.organization_id and gate_key = new.gate_key;
  if new.version <> latest + 1 then
    raise exception 'gate_decisions_guard: la versione nuova è %, non %', latest + 1, new.version using errcode = 'check_violation';
  end if;
  signed_on := (new.decided_at at time zone 'Europe/Rome')::date;
  if new.review_on < signed_on then
    raise exception 'gate_decisions_guard: la data di revisione % è prima del giorno della firma %', new.review_on, signed_on
      using errcode = 'check_violation';
  end if;
  if new.delegation_until is not null and new.delegation_until < signed_on then
    raise exception 'gate_decisions_guard: la delega scade il %, prima del giorno della firma %', new.delegation_until, signed_on
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger gate_decisions_guard before insert or update or delete on gate_decisions
  for each row execute function gate_decisions_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Audit: il verbale è un atto del proprietario
-- ---------------------------------------------------------------------------------------------------------------
alter table audit_events
  drop constraint audit_events_kind_ck,
  add constraint audit_events_kind_ck check (kind in (
    'governor_decision', 'action_result', 'reconciliation',
    'policy_changed', 'policy_change_rejected', 'emergency_stop_activated', 'emergency_stop_released',
    'approval_requested', 'approval_approved', 'approval_rejected', 'approval_revoked', 'approval_consumed',
    'approval_expired', 'approval_requeued', 'approval_presented',
    'reconciliation_requested', 'reconciliation_manual',
    'model_catalog_changed', 'model_assignment_changed', 'model_override_created', 'model_override_revoked',
    'model_budget_changed', 'agent_report_schedule_changed',
    'model_comparison_created', 'model_comparison_revealed', 'model_comparison_cancelled',
    'internal_cost_changed',
    'agent_report_verdict', 'manual_baseline_changed',
    'gate_decision_recorded')),
  add constraint audit_events_gate_decision_ck check (
    kind <> 'gate_decision_recorded' or (
      actor_kind = 'owner' and actor_user_id is not null
      and coalesce(details ->> 'gateKey' in ('G1', 'G2', 'G3', 'G4', 'G5'), false)
      and btrim(coalesce(reason, '')) <> ''));
