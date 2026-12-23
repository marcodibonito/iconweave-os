-- Migrazione 0084: chiamate a un modello rimaste aperte (22/12/2026, Sprint 6, Prompt 1 della puntata 106; baseline
-- sezioni 7, 23 e 26; regole 1, 4 e 6). Nessuna tabella nuova: 98. Nessuna riga già salvata cambia: le chiamate rimaste
-- aperte prima di oggi le chiude il giro periodico del worker (`closeInterruptedModelCalls`), non questa migrazione.
--
-- Una riga di `model_calls` nasce `started` e la chiude solo la porta dei modelli quando la chiamata torna. Se il worker si
-- ferma durante la chiamata (arresto, crash, lease scaduto) la riga resta `started` per sempre, anche se il rapporto a cui
-- appartiene è chiuso `WORKER_STOPPED`, `WORKER_LOST` o `LEASE_EXPIRED`: «in corso» nel registro, «ancora prenotato» nel
-- costo degli agenti e nel consuntivo, e la sua prenotazione occupa il tetto di spesa del mese.
--
-- 1. Codice nuovo `INTERRUPTED` (stato `failed`, nessuno stato nuovo; `model_calls_error_code_ck` ammette già ogni codice
--    in maiuscolo): la chiamata è stata chiusa perché il lavoro a cui apparteneva si è fermato. Esito incerto senza token:
--    `cost_eur` = `reserved_eur` (tutta la prenotazione, come dopo `TIMEOUT`), token e costo stimato nulli. Speso più
--    prenotato del mese e del giorno restano uguali prima e dopo la chiusura (prima contava la prenotazione della riga
--    `started`, dopo il suo `cost_eur`, che vale uguale): il tetto non si allarga e nulla si conta due volte. Per questo
--    la chiusura non prende il lock consultivo del tetto (`iconweave:model-budget:<azienda>`): i guardiani del tetto
--    (0024, 0071) e dei tetti di compito, catena e confronto controllano solo l'inserimento.
-- 2. `model_calls_guard` rifatto (copia esatta della 0020 con un controllo in più): una chiusura con `INTERRUPTED` è
--    ammessa SOLO se il rapporto collegato non è più `queued` o `running`, oppure la riga di confronto collegata non è più
--    `pending` o `running`, oppure la chiamata non ha padrone ed è partita da più di `model_call_orphan_after_minutes()`
--    minuti (`MODEL_CALL_ORPHAN_AFTER_MINUTES` di @iconweave/core, confrontata da una prova), sull'ora del database. Una
--    riga chiusa non si riapre (già così dalla 0020).
-- 3. `agent_reports_close_interrupted_calls` (AFTER UPDATE): quando un rapporto esce da `queued` o `running`, da qualunque
--    strada (esito normale, eccezione del runner, `WORKER_STOPPED`, `WORKER_LOST`, `LEASE_EXPIRED`, `QUEUE_EXPIRED`,
--    `CHAIN_CANCELLED`, rifiuti), nella stessa transazione chiude come interrotte le sue chiamate ancora `started`. Scatta
--    dopo `agent_reports_calls_fill` (BEFORE), che le ha già aggiunte a `model_call_ids`. Ora di chiusura = quella del
--    rapporto (mai prima della partenza della chiamata). Nel percorso normale la porta ha già chiuso la chiamata prima
--    del rapporto e il trigger non trova nulla.
-- 4. `model_comparison_items_close_interrupted_calls` (AFTER UPDATE): lo stesso quando una riga del confronto esce da
--    `pending` o `running`.
-- 5. Compare-and-set: ogni chiusura (porta dei modelli, trigger, giro) vale solo `where status = 'started'`. Se la chiamata
--    vera torna dopo la chiusura, la porta non trova la riga aperta, non riscrive e lo dice nel registro, senza dati.
--
-- Lock: la transazione che chiude il rapporto ha già la sua riga e prende le righe delle sue chiamate; la porta che
-- chiude una chiamata prende solo quella riga e, per i codici diversi da `INTERRUPTED`, non legge il rapporto; una
-- chiamata nuova sullo stesso rapporto legge il rapporto `for share` (0067) e aspetta la chiusura, poi è rifiutata. Nessun
-- ciclo d'attesa.

create function model_call_orphan_after_minutes() returns integer language sql immutable as $$ select 120 $$;
--> statement-breakpoint

create or replace function model_calls_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'model_calls_guard: il registro delle chiamate non si cancella';
  end if;
  if tg_op = 'INSERT' then
    if new.status not in ('started', 'denied') then
      raise exception 'model_calls_guard: una chiamata nasce started o denied, non %', new.status using errcode = 'check_violation';
    end if;
    if new.status = 'started' and (new.input_tokens is not null or new.estimated_cost is not null) then
      raise exception 'model_calls_guard: una chiamata appena partita non ha token né costo' using errcode = 'check_violation';
    end if;
    if new.override_id is not null and not exists (
         select 1 from model_data_class_overrides o
         where o.organization_id = new.organization_id and o.id = new.override_id
           and o.agent_id = new.agent_id and o.task_key = new.task_key and o.entry_id = new.entry_id) then
      raise exception 'model_calls_guard: la forzatura non è di questa terna agente–compito–voce' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if old.status <> 'started' then
    raise exception 'model_calls_guard: la chiamata è già chiusa (%)', old.status;
  end if;
  if new.status not in ('completed', 'refused', 'failed') then
    raise exception 'model_calls_guard: chiusura % non ammessa', new.status;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.agent_key <> old.agent_key
     or new.agent_id is distinct from old.agent_id or new.task_key <> old.task_key
     or new.data_class is distinct from old.data_class or new.assignment_id is distinct from old.assignment_id
     or new.entry_id is distinct from old.entry_id or new.route is distinct from old.route
     or new.model_id is distinct from old.model_id or new.region is distinct from old.region
     or new.override_id is distinct from old.override_id or new.attempt is distinct from old.attempt
     or new.started_at <> old.started_at then
    raise exception 'model_calls_guard: l''identità della chiamata non cambia';
  end if;
  -- Chiamata interrotta (0084): solo con il lavoro già chiuso o, senza padrone, oltre la soglia; tutta la prenotazione.
  if new.status = 'failed' and new.error_code = 'INTERRUPTED' then
    if new.input_tokens is not null or new.estimated_cost is not null then
      raise exception 'model_calls_guard: una chiamata interrotta non ha token né costo stimato' using errcode = 'check_violation';
    end if;
    if new.cost_eur is distinct from old.reserved_eur then
      raise exception 'model_calls_guard: a una chiamata interrotta si addebita tutta la prenotazione' using errcode = 'check_violation';
    end if;
    if old.agent_report_id is not null then
      if not exists (
           select 1 from agent_reports r
           where r.organization_id = old.organization_id and r.id = old.agent_report_id
             and r.status not in ('queued', 'running')) then
        raise exception 'model_calls_guard: il rapporto della chiamata è ancora in corso' using errcode = 'check_violation';
      end if;
    elsif old.comparison_item_id is not null then
      if not exists (
           select 1 from model_comparison_items i
           where i.organization_id = old.organization_id and i.id = old.comparison_item_id
             and i.status not in ('pending', 'running')) then
        raise exception 'model_calls_guard: la riga del confronto della chiamata è ancora in corso' using errcode = 'check_violation';
      end if;
    elsif old.started_at >= now() - make_interval(mins => model_call_orphan_after_minutes()) then
      raise exception 'model_calls_guard: chiamata senza padrone partita da meno di % minuti', model_call_orphan_after_minutes()
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint

create function agent_reports_close_interrupted_calls() returns trigger language plpgsql as $$
declare
  ended timestamptz := coalesce(new.finished_at, now());
begin
  if old.status in ('queued', 'running') and new.status not in ('queued', 'running') then
    update model_calls m
    set status = 'failed',
        error_code = 'INTERRUPTED',
        cost_eur = m.reserved_eur,
        finished_at = greatest(ended, m.started_at),
        duration_ms = least(floor(extract(epoch from (greatest(ended, m.started_at) - m.started_at)) * 1000), 2147483647)::integer
    where m.organization_id = new.organization_id and m.agent_report_id = new.id and m.status = 'started';
  end if;
  return null;
end $$;
--> statement-breakpoint
create trigger agent_reports_close_interrupted_calls after update on agent_reports
  for each row execute function agent_reports_close_interrupted_calls();
--> statement-breakpoint

create function model_comparison_items_close_interrupted_calls() returns trigger language plpgsql as $$
declare
  ended timestamptz := coalesce(new.finished_at, now());
begin
  if old.status in ('pending', 'running') and new.status not in ('pending', 'running') then
    update model_calls m
    set status = 'failed',
        error_code = 'INTERRUPTED',
        cost_eur = m.reserved_eur,
        finished_at = greatest(ended, m.started_at),
        duration_ms = least(floor(extract(epoch from (greatest(ended, m.started_at) - m.started_at)) * 1000), 2147483647)::integer
    where m.organization_id = new.organization_id and m.comparison_item_id = new.id and m.status = 'started';
  end if;
  return null;
end $$;
--> statement-breakpoint
create trigger model_comparison_items_close_interrupted_calls after update on model_comparison_items
  for each row execute function model_comparison_items_close_interrupted_calls();
