-- Migrazione 0087: worker fermo (2/1/2027, Sprint 6, Prompt 1 della puntata 113; baseline sezioni 7, 23, 24 e 25; regole
-- 1, 3, 4 e 9). Nessuna tabella nuova: 98. Nessun dato riscritto.
--
-- L'interfaccia dice ora se il worker è fermo (stato calcolato alla lettura da `worker_instances`, regola pura
-- `workerStatus` di core). Perché la fascia sparisca da sola quando il worker riparte, avvio e arresto ordinato di
-- un'istanza generano un evento di dominio con l'argomento nuovo `worker`.
--
-- 1. `worker` nel CHECK `domain_events_topic_ck` (copia esatta del CHECK della 0064 più l'argomento nuovo).
-- 2. Trigger su `worker_instances` (tabella di SISTEMA, senza azienda, migrazione 0063): all'inserimento di un'istanza e
--    quando l'arresto ordinato passa da nullo a valorizzato, UN evento per ogni azienda di `organizations`, nella stessa
--    transazione, con `entity_id` nullo (l'identificativo dell'istanza non esce). Il battito (ogni 15 secondi) non genera
--    eventi: sarebbe rumore (aggiorna solo `last_seen_at`, escluso dalla condizione). Non si usa `domain_event_emit()`,
--    che vuole un `organization_id` sulla riga: funzione propria, stesso `pg_notify` col solo identificativo. Un'istanza
--    che smette di battere (computer addormentato, processo caduto) non scrive nulla, quindi nessun evento: la fascia
--    «silenzioso» compare al caricamento successivo o al primo altro evento. Punto aperto per il SaaS: con molte aziende
--    gli eventi sono uno per azienda per avvio.
alter table domain_events
  drop constraint domain_events_topic_ck,
  add constraint domain_events_topic_ck check (topic in (
    'approvals', 'reports', 'tasks', 'ledger', 'mail', 'imports', 'calendar', 'notifications', 'comparisons', 'company',
    'initiatives', 'backups', 'retention', 'worker'));
--> statement-breakpoint
create function worker_instances_domain_event() returns trigger language plpgsql as $$
declare
  event_id bigint;
begin
  for event_id in
    insert into domain_events (organization_id, topic, entity_type, entity_id)
      select o.id, 'worker', 'worker_instance', null from organizations o order by o.id
      returning id
  loop
    perform pg_notify('iconweave_domain_events', event_id::text);
  end loop;
  return null;
end $$;
--> statement-breakpoint
create trigger worker_instances_domain_event_insert after insert on worker_instances
  for each row execute function worker_instances_domain_event();
--> statement-breakpoint
create trigger worker_instances_domain_event_stop after update of stopped_at on worker_instances
  for each row when (old.stopped_at is null and new.stopped_at is not null) execute function worker_instances_domain_event();
