-- Migrazione 0026: confronto tra modelli per la decisione D03 (18/11/2026; scheda D03, raccomandazione punti 2–4;
-- baseline sezione 21). Il proprietario sceglie da due a quattro voci del catalogo e i casi (dati inventati, classe
-- `public`), fissa il tetto del confronto e conferma; il worker chiama ogni voce sugli stessi ingressi dalla porta dei
-- modelli, con la voce scelta e senza riserva; il proprietario vota alla cieca e poi scopre i nomi. D03 resta aperta.
--
-- 1. `model_comparisons`: il confronto. Nasce `queued` con voci e righe nella stessa transazione (controllo differito a
--    fine transazione: da 2 a 4 voci, etichette A, B… in fila, una riga per voce × caso × ingresso). Transizioni
--    queued → running | finished | cancelled, running → finished | cancelled; `finished` solo senza righe da fare o in
--    corso, `cancelled` solo senza righe da fare. Casi, tetto, costo massimo, raccolta (versione e impronta), ragionamento
--    e autore non cambiano mai. Un confronto finito o annullato cambia una sola volta: la scoperta dei nomi
--    (`revealed_at`, `revealed_by`); «prima dei voti» (`revealed_early`) lo calcola il trigger, mai chi scrive.
-- 2. `model_comparison_entries`: le voci con l'etichetta cieca (ordine casuale scelto alla creazione), la versione della
--    voce del catalogo in quel momento e il costo massimo stimato. Immutabili, solo durante la creazione.
-- 3. `model_comparison_items`: una riga per (confronto, voce, caso, ingresso), unica. Transizioni pending → running |
--    cancelled; running → completed | failed | denied | refused | skipped. Al più una riga in corso per confronto
--    (indice unico parziale): un lavoro fa una chiamata alla volta. Una riga finita è immutabile. Risposta salvata solo
--    se completata, un oggetto JSON di al più 64 KiB.
-- 4. `model_comparison_votes`: un voto per riga completata, versioni in fila (compare-and-set), voti interi 1–5 per
--    criterio (i criteri giusti li controlla l'API sul registro dei casi), nota facoltativa; `after_reveal` lo scrive il
--    trigger. Nessuna cancellazione.
-- 5. `model_calls`: attribuzione delle chiamate del confronto. `comparison_item_id` (chiave composta verso la riga,
--    unico: al più una chiamata per riga, quindi nessun nuovo tentativo), `agent_key = 'benchmark'`, `agent_id` e
--    `assignment_id` nulli (non è il lavoro di un agente e non tocca le assegnazioni), `task_key = 'benchmark.<caso>'`
--    (mai un compito assegnabile), classe `public`, tentativo 1, nessuna forzatura. Il trigger vuole la riga in corso e
--    la stessa voce; sotto il lock consultivo della porta dei modelli ricontrolla il tetto del confronto (speso più
--    prenotato delle chiamate del confronto più la prenotazione nuova). Il tetto di spesa generale (0024) vale lo stesso.
-- 6. `audit_events`: `model_comparison_created`, `model_comparison_revealed`, `model_comparison_cancelled`, del
--    proprietario.
-- Quattro tabelle nuove: 54.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Confronti
-- ---------------------------------------------------------------------------------------------------------------

-- Casi: chiavi note (`BENCHMARK_CASE_KEYS` di @iconweave/contracts, controllato da una prova), da 1 a 5, senza doppioni.
create function model_comparison_case_keys_valid(keys text[]) returns boolean language sql immutable as $$
  select keys is not null
    and array_ndims(keys) = 1
    and cardinality(keys) between 1 and 5
    and array_position(keys, null) is null
    and keys <@ array['lead_qualification', 'offer_draft', 'mail_triage', 'source_synthesis', 'financial_review']::text[]
    and (select count(distinct k) from unnest(keys) as k) = cardinality(keys)
$$;
--> statement-breakpoint

create table model_comparisons (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  status          text not null default 'queued',
  case_keys       text[] not null,
  -- tetto del confronto deciso dal proprietario (100 € è solo proposto)
  cap_eur         numeric(12, 2) not null,
  -- costo massimo stimato alla creazione: somma dei costi massimi delle chiamate, ognuna al centesimo per eccesso
  max_cost_eur    numeric(14, 4) not null,
  suite_version   text not null,
  -- impronta SHA-256 della raccolta dei casi (istruzioni, ingressi, schemi, griglie)
  suite_hash      text not null,
  effort          text not null,
  created_by      uuid not null,
  created_at      timestamptz not null default now(),
  started_at      timestamptz,
  finished_at     timestamptz,
  cancelled_by    uuid,
  revealed_at     timestamptz,
  revealed_by     uuid,
  revealed_early  boolean,
  constraint model_comparisons_organization_id_id_uq unique (organization_id, id),
  constraint model_comparisons_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint model_comparisons_cancelled_by_fkey foreign key (organization_id, cancelled_by) references users (organization_id, id),
  constraint model_comparisons_revealed_by_fkey foreign key (organization_id, revealed_by) references users (organization_id, id),
  constraint model_comparisons_status_ck check (status in ('queued', 'running', 'finished', 'cancelled')),
  constraint model_comparisons_case_keys_ck check (model_comparison_case_keys_valid(case_keys)),
  constraint model_comparisons_cap_ck check (cap_eur > 0 and cap_eur <= 10000),
  constraint model_comparisons_max_cost_ck check (max_cost_eur >= 0),
  constraint model_comparisons_suite_ck check (
    suite_version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}\.[0-9]{1,3}$' and suite_hash ~ '^[0-9a-f]{64}$'),
  constraint model_comparisons_effort_ck check (effort in ('low', 'medium', 'high', 'xhigh', 'max')),
  constraint model_comparisons_started_ck check ((status = 'queued') = (started_at is null) or status in ('finished', 'cancelled')),
  constraint model_comparisons_finished_ck check ((status in ('finished', 'cancelled')) = (finished_at is not null)),
  constraint model_comparisons_cancelled_ck check ((status = 'cancelled') = (cancelled_by is not null)),
  constraint model_comparisons_revealed_ck check (
    (revealed_at is null) = (revealed_by is null) and (revealed_at is null) = (revealed_early is null)),
  constraint model_comparisons_times_ck check (
    (started_at is null or started_at >= created_at)
    and (finished_at is null or finished_at >= coalesce(started_at, created_at))
    and (revealed_at is null or revealed_at >= created_at))
);
--> statement-breakpoint
create index model_comparisons_recent_idx on model_comparisons (organization_id, created_at desc);
--> statement-breakpoint
create index model_comparisons_open_idx on model_comparisons (organization_id) where status in ('queued', 'running');
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Voci del confronto, con l'etichetta cieca
-- ---------------------------------------------------------------------------------------------------------------
create table model_comparison_entries (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  comparison_id   uuid not null,
  entry_id        uuid not null,
  label           text not null,
  -- versione della voce del catalogo alla creazione (prezzi e capacità di quel momento)
  entry_version   integer not null,
  max_cost_eur    numeric(14, 4) not null,
  constraint model_comparison_entries_organization_id_id_uq unique (organization_id, id),
  constraint model_comparison_entries_comparison_id_uq unique (organization_id, comparison_id, id),
  constraint model_comparison_entries_label_uq unique (comparison_id, label),
  constraint model_comparison_entries_entry_uq unique (comparison_id, entry_id),
  constraint model_comparison_entries_comparison_id_fkey
    foreign key (organization_id, comparison_id) references model_comparisons (organization_id, id),
  constraint model_comparison_entries_entry_id_fkey
    foreign key (organization_id, entry_id) references model_catalog_entries (organization_id, id),
  constraint model_comparison_entries_label_ck check (label in ('A', 'B', 'C', 'D')),
  constraint model_comparison_entries_version_ck check (entry_version >= 1),
  constraint model_comparison_entries_max_cost_ck check (max_cost_eur >= 0)
);
--> statement-breakpoint

-- Solo durante la creazione (confronto in coda, nessuna riga partita), voce del catalogo attiva e nella versione
-- dichiarata. Poi niente cambia e niente si cancella.
create function model_comparison_entries_guard() returns trigger language plpgsql as $$
declare
  comparison_status text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'model_comparison_entries_guard: le voci di un confronto non cambiano né si cancellano';
  end if;
  select c.status into comparison_status from model_comparisons c
    where c.organization_id = new.organization_id and c.id = new.comparison_id;
  if comparison_status is distinct from 'queued' or exists (
       select 1 from model_comparison_items i
       where i.organization_id = new.organization_id and i.comparison_id = new.comparison_id and i.status <> 'pending') then
    raise exception 'model_comparison_entries_guard: le voci si aggiungono solo alla creazione del confronto' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from model_catalog_entries e
                 where e.organization_id = new.organization_id and e.id = new.entry_id and e.active
                   and e.version = new.entry_version) then
    raise exception 'model_comparison_entries_guard: la voce del catalogo non è attiva o non è in quella versione'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_comparison_entries_guard before insert or update or delete on model_comparison_entries
  for each row execute function model_comparison_entries_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Righe: voce × caso × ingresso
-- ---------------------------------------------------------------------------------------------------------------
create table model_comparison_items (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id),
  comparison_id       uuid not null,
  comparison_entry_id uuid not null,
  case_key            text not null,
  input_key           text not null,
  -- ordine di esecuzione (caso, ingresso, etichetta)
  position            integer not null,
  status              text not null default 'pending',
  outcome_code        text,
  started_at          timestamptz,
  finished_at         timestamptz,
  lease_until         timestamptz,
  -- risposta strutturata validata con lo schema del caso: un dato da leggere, mai un'istruzione
  output              jsonb,
  constraint model_comparison_items_organization_id_id_uq unique (organization_id, id),
  constraint model_comparison_items_run_uq unique (comparison_id, comparison_entry_id, case_key, input_key),
  constraint model_comparison_items_position_uq unique (comparison_id, position),
  constraint model_comparison_items_comparison_id_fkey
    foreign key (organization_id, comparison_id) references model_comparisons (organization_id, id),
  -- la voce è dello stesso confronto
  constraint model_comparison_items_entry_fkey
    foreign key (organization_id, comparison_id, comparison_entry_id)
    references model_comparison_entries (organization_id, comparison_id, id),
  constraint model_comparison_items_case_ck check (
    case_key in ('lead_qualification', 'offer_draft', 'mail_triage', 'source_synthesis', 'financial_review')),
  constraint model_comparison_items_input_ck check (input_key in ('a', 'b')),
  constraint model_comparison_items_position_ck check (position >= 0),
  constraint model_comparison_items_status_ck check (
    status in ('pending', 'running', 'completed', 'failed', 'denied', 'refused', 'skipped', 'cancelled')),
  -- codice d'esito per ogni riga finita senza risposta, mai sulle altre
  constraint model_comparison_items_outcome_ck check (
    (status in ('failed', 'denied', 'refused', 'skipped', 'cancelled')) = (outcome_code is not null)
    and (outcome_code is null or outcome_code ~ '^[A-Z][A-Z0-9_]{0,59}$')),
  constraint model_comparison_items_started_ck check (
    (status in ('pending', 'cancelled')) = (started_at is null)),
  constraint model_comparison_items_finished_ck check (
    (status in ('pending', 'running')) = (finished_at is null)),
  constraint model_comparison_items_lease_ck check ((status = 'running') = (lease_until is not null)),
  constraint model_comparison_items_times_ck check (
    (finished_at is null or started_at is null or finished_at >= started_at)
    and (lease_until is null or lease_until > started_at)),
  constraint model_comparison_items_output_ck check (
    (status = 'completed') = (output is not null)
    and (output is null or (jsonb_typeof(output) = 'object' and octet_length(output::text) <= 65536)))
);
--> statement-breakpoint
-- Una sola chiamata alla volta per confronto.
create unique index model_comparison_items_running_uq on model_comparison_items (comparison_id) where status = 'running';
--> statement-breakpoint
create index model_comparison_items_lease_idx on model_comparison_items (lease_until) where status = 'running';
--> statement-breakpoint
create index model_comparison_items_pending_idx on model_comparison_items (comparison_id, position) where status = 'pending';
--> statement-breakpoint

create function model_comparison_items_guard() returns trigger language plpgsql as $$
declare
  comparison model_comparisons%rowtype;
begin
  if tg_op = 'DELETE' then
    raise exception 'model_comparison_items_guard: una riga del confronto non si cancella';
  end if;
  select * into comparison from model_comparisons c
    where c.organization_id = new.organization_id and c.id = new.comparison_id;
  if tg_op = 'INSERT' then
    if new.status <> 'pending' then
      raise exception 'model_comparison_items_guard: una riga nasce pending, non %', new.status using errcode = 'check_violation';
    end if;
    if comparison.status is distinct from 'queued' or comparison.started_at is not null then
      raise exception 'model_comparison_items_guard: le righe si aggiungono solo alla creazione del confronto'
        using errcode = 'check_violation';
    end if;
    if not (new.case_key = any (comparison.case_keys)) then
      raise exception 'model_comparison_items_guard: il caso % non è tra quelli del confronto', new.case_key
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if old.status not in ('pending', 'running') then
    raise exception 'model_comparison_items_guard: la riga è già finita (%) e non cambia', old.status;
  end if;
  if not ((old.status = 'pending' and new.status in ('running', 'cancelled'))
          or (old.status = 'running' and new.status in ('running', 'completed', 'failed', 'denied', 'refused', 'skipped'))) then
    raise exception 'model_comparison_items_guard: transizione % → % non ammessa', old.status, new.status;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.comparison_id <> old.comparison_id
     or new.comparison_entry_id <> old.comparison_entry_id or new.case_key <> old.case_key
     or new.input_key <> old.input_key or new.position <> old.position then
    raise exception 'model_comparison_items_guard: l''identità della riga non cambia';
  end if;
  if old.status = 'running' and new.started_at is distinct from old.started_at then
    raise exception 'model_comparison_items_guard: l''inizio della riga non cambia';
  end if;
  -- Una riga parte solo con il confronto in coda o in corso; il rinnovo del lease resta ammesso.
  if old.status = 'pending' and new.status = 'running' and comparison.status not in ('queued', 'running') then
    raise exception 'model_comparison_items_guard: il confronto è % e non fa partire righe', comparison.status
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_comparison_items_guard before insert or update or delete on model_comparison_items
  for each row execute function model_comparison_items_guard();
--> statement-breakpoint

-- Regole del confronto (dopo la creazione delle tabelle delle righe, che le usano).
create function model_comparisons_guard() returns trigger language plpgsql as $$
declare
  unvoted boolean;
begin
  if tg_op = 'DELETE' then
    raise exception 'model_comparisons_guard: un confronto non si cancella';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'queued' or new.started_at is not null or new.revealed_at is not null or new.cancelled_by is not null then
      raise exception 'model_comparisons_guard: un confronto nasce in coda, non partito né scoperto' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.case_keys <> old.case_keys
     or new.cap_eur <> old.cap_eur or new.max_cost_eur <> old.max_cost_eur or new.suite_version <> old.suite_version
     or new.suite_hash <> old.suite_hash or new.effort <> old.effort or new.created_by <> old.created_by
     or new.created_at <> old.created_at then
    raise exception 'model_comparisons_guard: casi, tetto, costo massimo, raccolta e autore non cambiano';
  end if;
  if old.revealed_at is not null and (new.revealed_at is distinct from old.revealed_at
     or new.revealed_by is distinct from old.revealed_by or new.revealed_early is distinct from old.revealed_early) then
    raise exception 'model_comparisons_guard: i nomi si scoprono una volta sola';
  end if;
  if old.status in ('finished', 'cancelled') and (new.status <> old.status or new.started_at is distinct from old.started_at
     or new.finished_at is distinct from old.finished_at or new.cancelled_by is distinct from old.cancelled_by) then
    raise exception 'model_comparisons_guard: il confronto è finito (%): cambia solo la scoperta dei nomi', old.status;
  end if;
  if new.status <> old.status then
    if not ((old.status = 'queued' and new.status in ('running', 'finished', 'cancelled'))
            or (old.status = 'running' and new.status in ('finished', 'cancelled'))) then
      raise exception 'model_comparisons_guard: transizione % → % non ammessa', old.status, new.status;
    end if;
    if old.status = 'running' and new.started_at is distinct from old.started_at then
      raise exception 'model_comparisons_guard: l''inizio del confronto non cambia';
    end if;
    if new.status = 'finished' and exists (
         select 1 from model_comparison_items i
         where i.organization_id = new.organization_id and i.comparison_id = new.id and i.status in ('pending', 'running')) then
      raise exception 'model_comparisons_guard: il confronto ha ancora righe da fare o in corso' using errcode = 'check_violation';
    end if;
    if new.status = 'cancelled' and exists (
         select 1 from model_comparison_items i
         where i.organization_id = new.organization_id and i.comparison_id = new.id and i.status = 'pending') then
      raise exception 'model_comparisons_guard: prima si annullano le righe da fare' using errcode = 'check_violation';
    end if;
  elsif old.status = 'running' and new.started_at is distinct from old.started_at then
    raise exception 'model_comparisons_guard: l''inizio del confronto non cambia';
  end if;
  -- Scoperta dei nomi: «prima dei voti» lo decide il database, non chi scrive.
  if old.revealed_at is null and new.revealed_at is not null then
    select exists (
      select 1 from model_comparison_items i
      where i.organization_id = new.organization_id and i.comparison_id = new.id and i.status = 'completed'
        and not exists (select 1 from model_comparison_votes v
                        where v.organization_id = i.organization_id and v.item_id = i.id)) into unvoted;
    new.revealed_early := new.status not in ('finished', 'cancelled') or unvoted
      or exists (select 1 from model_comparison_items i
                 where i.organization_id = new.organization_id and i.comparison_id = new.id and i.status in ('pending', 'running'));
  end if;
  return new;
end $$;
--> statement-breakpoint

-- Completezza alla fine della transazione che crea il confronto o gli aggiunge voci o righe: da 2 a 4 voci con le
-- etichette in fila (A, B…), una riga per voce × caso × ingresso (due ingressi per caso) e nient'altro, costo massimo
-- uguale alla somma di quello delle voci. Scatta (differito) all'inserimento in ognuna delle tre tabelle.
create function model_comparisons_complete_check() returns trigger language plpgsql as $$
declare
  target_id uuid;
  comparison model_comparisons%rowtype;
  entry_count integer;
  label_count integer;
  item_count integer;
  entries_cost numeric;
begin
  -- `new.comparison_id` non esiste sulla riga del confronto: si legge come JSON, valido per le tre tabelle
  if tg_table_name = 'model_comparisons' then
    target_id := new.id;
  else
    target_id := (to_jsonb(new) ->> 'comparison_id')::uuid;
  end if;
  select * into comparison from model_comparisons c where c.organization_id = new.organization_id and c.id = target_id;
  select count(*), coalesce(sum(max_cost_eur), 0) into entry_count, entries_cost
    from model_comparison_entries e where e.organization_id = comparison.organization_id and e.comparison_id = comparison.id;
  -- etichette distinte (indice unico) e tutte entro la n-esima lettera: quindi A, B… senza buchi
  select count(*) into label_count
    from model_comparison_entries e
    where e.organization_id = comparison.organization_id and e.comparison_id = comparison.id and ascii(e.label) - 64 <= entry_count;
  if entry_count < 2 or entry_count > 4 or label_count <> entry_count then
    raise exception 'model_comparisons_complete_check: un confronto ha da 2 a 4 voci con le etichette in fila (ne ha %)', entry_count
      using errcode = 'check_violation';
  end if;
  select count(*) into item_count from model_comparison_items i
    where i.organization_id = comparison.organization_id and i.comparison_id = comparison.id;
  if item_count <> entry_count * 2 * cardinality(comparison.case_keys)
     or exists (
       select 1 from model_comparison_entries e
       cross join unnest(comparison.case_keys) as k(case_key)
       cross join (values ('a'), ('b')) as n(input_key)
       where e.organization_id = comparison.organization_id and e.comparison_id = comparison.id
         and not exists (select 1 from model_comparison_items i
                         where i.comparison_id = comparison.id and i.comparison_entry_id = e.id
                           and i.case_key = k.case_key and i.input_key = n.input_key)) then
    raise exception 'model_comparisons_complete_check: manca una riga voce × caso × ingresso, o ce n''è una di troppo'
      using errcode = 'check_violation';
  end if;
  if entries_cost <> comparison.max_cost_eur then
    raise exception 'model_comparisons_complete_check: il costo massimo non è la somma di quello delle voci' using errcode = 'check_violation';
  end if;
  return null;
end $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Voti alla cieca
-- ---------------------------------------------------------------------------------------------------------------

-- Voti: oggetto con da 1 a 20 criteri dal nome corto, valori interi da 1 a 5.
create function model_comparison_scores_valid(scores jsonb) returns boolean language sql immutable as $$
  select scores is not null and jsonb_typeof(scores) = 'object'
    and (select count(*) from jsonb_object_keys(scores)) between 1 and 20
    and not exists (
      select 1 from jsonb_each(scores) as s(key, value)
      where s.key !~ '^[a-z][a-z0-9_]{0,39}$' or jsonb_typeof(s.value) <> 'number'
         or s.value::text !~ '^[1-5]$')
$$;
--> statement-breakpoint

create table model_comparison_votes (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  item_id         uuid not null,
  scores          jsonb not null,
  note            text,
  version         integer not null,
  after_reveal    boolean not null default false,
  voted_by        uuid not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint model_comparison_votes_organization_id_id_uq unique (organization_id, id),
  constraint model_comparison_votes_item_uq unique (organization_id, item_id),
  constraint model_comparison_votes_item_id_fkey
    foreign key (organization_id, item_id) references model_comparison_items (organization_id, id),
  constraint model_comparison_votes_voted_by_fkey foreign key (organization_id, voted_by) references users (organization_id, id),
  constraint model_comparison_votes_scores_ck check (model_comparison_scores_valid(scores)),
  constraint model_comparison_votes_note_ck check (note is null or (btrim(note) <> '' and char_length(note) <= 2000)),
  constraint model_comparison_votes_version_ck check (version >= 1),
  constraint model_comparison_votes_times_ck check (updated_at >= created_at)
);
--> statement-breakpoint

-- Si vota solo una riga con la risposta; la prima versione è 1, ogni modifica la successiva; riga e autore della prima
-- volta non cambiano; `after_reveal` lo scrive il trigger (nomi già scoperti al momento del voto). Nessuna cancellazione.
create function model_comparison_votes_guard() returns trigger language plpgsql as $$
declare
  item_status text;
  revealed timestamptz;
begin
  if tg_op = 'DELETE' then
    raise exception 'model_comparison_votes_guard: un voto non si cancella';
  end if;
  select i.status, c.revealed_at into item_status, revealed
    from model_comparison_items i
    join model_comparisons c on c.organization_id = i.organization_id and c.id = i.comparison_id
    where i.organization_id = new.organization_id and i.id = new.item_id;
  if item_status is distinct from 'completed' then
    raise exception 'model_comparison_votes_guard: si vota solo una risposta arrivata' using errcode = 'check_violation';
  end if;
  new.after_reveal := revealed is not null;
  if tg_op = 'INSERT' then
    if new.version <> 1 then
      raise exception 'model_comparison_votes_guard: la prima versione è 1, non %', new.version using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.item_id <> old.item_id
     or new.created_at <> old.created_at then
    raise exception 'model_comparison_votes_guard: la riga votata non cambia';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'model_comparison_votes_guard: la versione nuova è %, non %', old.version + 1, new.version using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_comparison_votes_guard before insert or update or delete on model_comparison_votes
  for each row execute function model_comparison_votes_guard();
--> statement-breakpoint

create trigger model_comparisons_guard before insert or update or delete on model_comparisons
  for each row execute function model_comparisons_guard();
--> statement-breakpoint
create constraint trigger model_comparisons_complete_check after insert on model_comparisons
  deferrable initially deferred
  for each row execute function model_comparisons_complete_check();
--> statement-breakpoint
create constraint trigger model_comparison_entries_complete_check after insert on model_comparison_entries
  deferrable initially deferred
  for each row execute function model_comparisons_complete_check();
--> statement-breakpoint
create constraint trigger model_comparison_items_complete_check after insert on model_comparison_items
  deferrable initially deferred
  for each row execute function model_comparisons_complete_check();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Chiamate del confronto nel registro dei modelli
-- ---------------------------------------------------------------------------------------------------------------
alter table model_calls
  add column comparison_item_id uuid,
  add constraint model_calls_comparison_item_id_fkey
    foreign key (organization_id, comparison_item_id) references model_comparison_items (organization_id, id),
  drop constraint model_calls_target_ck,
  -- una chiamata partita ha sempre compito, voce, strada, modello, regione e tentativo; e l'agente con l'assegnazione,
  -- oppure (confronto) nessuno dei due e la riga del confronto
  add constraint model_calls_target_ck check (
    status = 'denied' or (data_class is not null and entry_id is not null and route is not null and model_id is not null
      and region is not null and attempt is not null
      and ((agent_id is not null and assignment_id is not null)
           or (comparison_item_id is not null and agent_id is null and assignment_id is null)))),
  -- attribuzione del confronto: la chiave `benchmark` e i compiti `benchmark.<caso>` esistono solo con la riga, e la
  -- riga vuole quella chiave, nessun agente né assegnazione né forzatura, dati pubblici, primo e unico tentativo
  add constraint model_calls_benchmark_ck check (
    (comparison_item_id is not null) = (agent_key = 'benchmark')
    and (comparison_item_id is not null) = (task_key like 'benchmark.%')
    and (comparison_item_id is null or (
      task_key ~ '^benchmark\.[a-z][a-z0-9_]{0,39}$' and agent_id is null and assignment_id is null and override_id is null
      and (data_class is null or data_class = 'public') and (attempt is null or attempt = 1))));
--> statement-breakpoint
-- Al più una chiamata per riga del confronto: nessun nuovo tentativo, nessuna riserva.
create unique index model_calls_comparison_item_uq on model_calls (comparison_item_id) where comparison_item_id is not null;
--> statement-breakpoint

-- Inserimento di una chiamata del confronto: riga in corso, stessa voce e stesso caso; se parte con una prenotazione,
-- sotto il lock consultivo della porta dei modelli, speso più prenotato delle chiamate del confronto più la nuova
-- prenotazione entro il tetto del confronto. Poi la riga del confronto non cambia.
create function model_calls_comparison_guard() returns trigger language plpgsql as $$
declare
  item record;
  committed numeric;
begin
  if tg_op = 'UPDATE' then
    if new.comparison_item_id is distinct from old.comparison_item_id then
      raise exception 'model_calls_comparison_guard: la riga del confronto di una chiamata non cambia';
    end if;
    return new;
  end if;
  if new.comparison_item_id is null then
    return new;
  end if;
  select i.status, i.case_key, i.comparison_id, e.entry_id, c.cap_eur into item
    from model_comparison_items i
    join model_comparison_entries e on e.organization_id = i.organization_id and e.id = i.comparison_entry_id
    join model_comparisons c on c.organization_id = i.organization_id and c.id = i.comparison_id
    where i.organization_id = new.organization_id and i.id = new.comparison_item_id;
  if item.status is distinct from 'running' then
    raise exception 'model_calls_comparison_guard: la riga del confronto non è in corso' using errcode = 'check_violation';
  end if;
  if new.task_key <> 'benchmark.' || item.case_key or (new.entry_id is not null and new.entry_id <> item.entry_id) then
    raise exception 'model_calls_comparison_guard: caso o voce diversi da quelli della riga' using errcode = 'check_violation';
  end if;
  if new.status = 'started' and coalesce(new.reserved_eur, 0) > 0 then
    perform pg_advisory_xact_lock(hashtext('iconweave:model-budget:' || new.organization_id::text));
    select coalesce(sum(case when m.status = 'started' then coalesce(m.reserved_eur, 0) else coalesce(m.cost_eur, 0) end), 0)
      into committed
      from model_calls m
      join model_comparison_items i on i.organization_id = m.organization_id and i.id = m.comparison_item_id
      where m.organization_id = new.organization_id and i.comparison_id = item.comparison_id;
    if committed + new.reserved_eur > item.cap_eur then
      raise exception 'model_calls_comparison_guard: prenotazione oltre il tetto del confronto' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_calls_comparison_guard before insert or update on model_calls
  for each row execute function model_calls_comparison_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Audit: creazione, scoperta e annullamento sono atti del proprietario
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
    'model_comparison_created', 'model_comparison_revealed', 'model_comparison_cancelled')),
  add constraint audit_events_model_comparison_ck check (
    kind not in ('model_comparison_created', 'model_comparison_revealed', 'model_comparison_cancelled') or actor_kind = 'owner');
