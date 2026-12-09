-- Migrazione 0067: ogni chiamata a un modello sa, da quando parte, a quale rapporto appartiene (09/12/2026, Sprint 6,
-- Prompt 1 della puntata 76; approssimazione dichiarata nella puntata 74, condizione di stop «Costi non attribuibili»;
-- baseline sezioni 26, 28 e 31). Nessuna tabella nuova: 91.
--
-- Prima una riga di `model_calls` si legava al suo rapporto solo alla fine, con `agent_reports.model_call_ids` scritto
-- da chi chiudeva il rapporto con esito normale. Se la porta dei modelli lanciava, o il worker cadeva a metà
-- (`WORKER_STOPPED`, `WORKER_LOST`, `LEASE_EXPIRED`), la chiamata restava senza rapporto, con il suo costo o la sua
-- prenotazione sul tetto di spesa: un costo che nessuna pagina attribuiva. I confronti tra modelli avevano già
-- `comparison_item_id` (0026).
--
-- 1. `model_calls.agent_report_id`: rapporto a cui la chiamata appartiene, chiave esterna composta
--    `(organization_id, agent_report_id)` verso `agent_reports` (stessa azienda). Lo scrive la porta dei modelli nella
--    stessa transazione breve della riga (`started` con la prenotazione, o `denied`): nessuna chiamata in più. Mai
--    insieme a `comparison_item_id` (CHECK `model_calls_attribution_ck`).
-- 2. Guardiano `model_calls_report_guard`: all'inserimento il rapporto, letto `for share`, è `running` ed è dello stesso
--    agente (chiave e identificativo, obbligatorio) e dello stesso compito; poi il collegamento non cambia mai. Il `for share`
--    serializza la nascita della chiamata con la chiusura del rapporto: una chiamata non nasce su un rapporto già chiuso
--    (lease scaduto, worker perso) e la chiusura vede sempre le chiamate nate prima.
-- 3. `agent_reports_calls_fill`: chiudendo un rapporto (`completed`, `failed` o `denied`, da qualunque strada: esito
--    normale, eccezione della porta, `WORKER_STOPPED`, `WORKER_LOST`, `LEASE_EXPIRED`, `QUEUE_EXPIRED`) aggiunge a
--    `model_call_ids`, nella stessa istruzione e quindi nella stessa transazione, le chiamate con quel `agent_report_id`
--    che mancano, in ordine di partenza; quelle già indicate da chi chiude restano nel loro ordine. Così il costo degli
--    agenti e il consuntivo contano anche le chiamate dei rapporti interrotti. Una chiamata indicata ma collegata a un
--    altro rapporto è un errore. Nessuna nuova chiamata né un secondo tentativo: il trigger legge e basta. Si chiama in
--    modo da scattare prima di `agent_reports_guard` (ordine alfabetico), che controlla l'elenco completo.
-- 4. Riempimento delle righe di prima: SOLO dalle `model_call_ids` già salvate dei rapporti della stessa azienda, con lo
--    stesso agente e lo stesso compito, mai da orari o compiti. Una chiamata che comparisse nell'elenco di due rapporti
--    non si collega a nessuno dei due (il database non lo impediva: nessuna chiave esterna su un array; non deve
--    succedere, ma non si sceglie a caso). Le chiamate dei rapporti interrotti prima di oggi non sono in nessun elenco e
--    restano senza collegamento: l'evidenza «Costi attribuiti» dei gate le conta come «senza padrone» finché escono
--    dalla sua finestra di 30 giorni. Il guardiano delle chiamate vieta di aggiornare una riga chiusa: per il solo
--    riempimento si spegne e si riaccende nella stessa transazione della migrazione (come la 0035 e la 0042).

alter table model_calls
  add column agent_report_id uuid,
  add constraint model_calls_agent_report_id_fkey
    foreign key (organization_id, agent_report_id) references agent_reports (organization_id, id),
  add constraint model_calls_attribution_ck check (agent_report_id is null or comparison_item_id is null);
--> statement-breakpoint
create index model_calls_agent_report_idx on model_calls (organization_id, agent_report_id, started_at)
  where agent_report_id is not null;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Riempimento delle righe di prima (solo dagli elenchi salvati)
-- ---------------------------------------------------------------------------------------------------------------
alter table model_calls disable trigger model_calls_guard;
--> statement-breakpoint
-- Ogni coppia (azienda, chiamata) con i rapporti che la elencano: si collega solo se il rapporto è uno solo. Una
-- chiamata elencata da due rapporti resta senza collegamento, di proposito.
with listed as (
  select r.organization_id, c.call_id, count(distinct r.id) as reports, (array_agg(r.id))[1] as report_id
  from agent_reports r
  cross join lateral unnest(r.model_call_ids) as c(call_id)
  group by r.organization_id, c.call_id)
update model_calls m
set agent_report_id = l.report_id
from listed l
join agent_reports r on r.organization_id = l.organization_id and r.id = l.report_id
where l.reports = 1
  and m.organization_id = l.organization_id and m.id = l.call_id
  and m.comparison_item_id is null and m.agent_report_id is null
  and m.agent_id = r.agent_id and m.task_key = r.task_key;
--> statement-breakpoint
alter table model_calls enable trigger model_calls_guard;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Guardiano del collegamento
-- ---------------------------------------------------------------------------------------------------------------
create function model_calls_report_guard() returns trigger language plpgsql as $$
declare
  report record;
begin
  if tg_op = 'UPDATE' then
    if new.agent_report_id is distinct from old.agent_report_id then
      raise exception 'model_calls_report_guard: il rapporto di una chiamata non cambia' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.agent_report_id is null then
    return new;
  end if;
  select r.status, r.agent_id, r.task_key, a.key as agent_key into report
    from agent_reports r
    join agents a on a.organization_id = r.organization_id and a.id = r.agent_id
    where r.organization_id = new.organization_id and r.id = new.agent_report_id
    for share of r;
  if not found then
    raise exception 'model_calls_report_guard: rapporto inesistente in questa azienda' using errcode = 'foreign_key_violation';
  end if;
  if report.status <> 'running' then
    raise exception 'model_calls_report_guard: il rapporto non è in corso (%)', report.status using errcode = 'check_violation';
  end if;
  -- `agent_id` obbligatorio e uguale: è la stessa condizione con cui `agent_reports_guard` controlla `model_call_ids`.
  if new.agent_key <> report.agent_key or new.task_key <> report.task_key
     or new.agent_id is distinct from report.agent_id then
    raise exception 'model_calls_report_guard: agente o compito diversi da quelli del rapporto' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger model_calls_report_guard before insert or update on model_calls
  for each row execute function model_calls_report_guard();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Chiusura coerente dei rapporti
-- ---------------------------------------------------------------------------------------------------------------
create function agent_reports_calls_fill() returns trigger language plpgsql as $$
begin
  if not (old.status in ('queued', 'running') and new.status in ('completed', 'failed', 'denied')) then
    return new;
  end if;
  if exists (
       select 1 from unnest(new.model_call_ids) as c(id)
       join model_calls m on m.organization_id = new.organization_id and m.id = c.id
       where m.agent_report_id is not null and m.agent_report_id <> new.id) then
    raise exception 'agent_reports_calls_fill: chiamata collegata a un altro rapporto' using errcode = 'check_violation';
  end if;
  new.model_call_ids := new.model_call_ids || array(
    select m.id from model_calls m
    where m.organization_id = new.organization_id and m.agent_report_id = new.id
      and not (m.id = any (new.model_call_ids))
    order by m.started_at, m.id);
  return new;
end $$;
--> statement-breakpoint
create trigger agent_reports_calls_fill before update on agent_reports
  for each row execute function agent_reports_calls_fill();
