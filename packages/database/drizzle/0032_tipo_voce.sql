-- Migrazione 0032: tipo delle voci del listino e delle righe d'offerta (19/11/2026, Sprint 3, Prompt 2 della puntata 38).
--
-- Nella prova sul vero il CTO ha stimato giornate di sviluppo per una voce che è un abbonamento a un prodotto già pronto,
-- e il margine è uscito in perdita: il listino non distingueva un prodotto da un lavoro.
--
-- 1. `service_catalog_items.kind`: `product` (prodotto, abbonamento, licenza, servizio già pronto) o `work` (lavoro da
--    fare: sviluppo, configurazione, formazione…). Nullo ammesso SOLO per le voci nate prima di questa migrazione («da
--    indicare»): una voce nuova lo richiede. Scelta: un controllo del guardiano all'inserimento, non un CHECK con una data
--    o una colonna in più. Un CHECK non distingue una riga vecchia da una nuova senza un dato che lo dica (una data di
--    creazione si può scrivere a mano, una colonna «vecchia» andrebbe a sua volta protetta); il trigger guarda
--    l'operazione stessa: ogni INSERT da oggi in poi porta il tipo, le righe già esistenti non passano da un INSERT.
--    Il tipo si imposta e si cambia in ogni momento, anche su una voce già usata in un'offerta (non è un prezzo: le righe
--    hanno la loro istantanea), ma una volta indicato non torna «da indicare».
-- 2. `proposal_items.kind`: istantanea come codice, descrizione e importo. Una riga dal listino copia il tipo della voce
--    (anche nullo, se la voce è ancora da indicare: la lettura ripiega allora sul tipo attuale della voce); una riga
--    scritta a mano lo dichiara (obbligatorio all'inserimento). Le righe già esistenti restano nulle: il riempimento NON
--    si fa nel database (le letture ripiegano sul tipo attuale della voce collegata, altrimenti «da indicare»). Il
--    contenuto delle versioni non `draft` resta immutabile: il guardiano delle righe blocca ancora ogni scrittura su una
--    versione che non è una bozza, tipo compreso.
-- Nessuna tabella nuova: 57.

alter table service_catalog_items
  add column kind text,
  add constraint service_catalog_items_kind_ck check (kind is null or kind in ('product', 'work'));
--> statement-breakpoint
alter table proposal_items
  add column kind text,
  add constraint proposal_items_kind_ck check (kind is null or kind in ('product', 'work'));
--> statement-breakpoint
create index service_catalog_items_kind_missing_idx on service_catalog_items (organization_id) where kind is null;
--> statement-breakpoint

-- Il guardiano del listino della 0029, con il tipo: obbligatorio all'inserimento, mai di nuovo nullo dopo. Il tipo NON è
-- tra i campi bloccati di una voce usata (codice, importo, valuta, unità): si cambia anche su una voce già in un'offerta.
create or replace function service_catalog_items_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'service_catalog_items_guard: una voce del listino non si cancella: si disattiva';
  end if;
  if tg_op = 'INSERT' then
    if new.kind is null then
      raise exception 'service_catalog_items_guard: una voce nuova dichiara il tipo (product o work)'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.created_by <> old.created_by
     or new.created_at <> old.created_at then
    raise exception 'service_catalog_items_guard: l''identità della voce non cambia';
  end if;
  if old.kind is not null and new.kind is null then
    raise exception 'service_catalog_items_guard: il tipo della voce, una volta indicato, non torna da indicare'
      using errcode = 'check_violation';
  end if;
  if (new.code <> old.code or new.unit_amount <> old.unit_amount or new.currency <> old.currency or new.unit <> old.unit)
     and exists (
       select 1 from proposal_items i where i.organization_id = old.organization_id and i.catalog_item_id = old.id) then
    raise exception 'service_catalog_items_guard: la voce è già usata in un''offerta: codice, importo, valuta e unità non cambiano'
      using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
drop trigger service_catalog_items_guard on service_catalog_items;
--> statement-breakpoint
create trigger service_catalog_items_guard before insert or update or delete on service_catalog_items
  for each row execute function service_catalog_items_guard();
--> statement-breakpoint

-- Il guardiano delle righe della 0029, con il tipo. Invariato: righe ferme fuori dalla bozza (tipo compreso), una riga
-- non cambia offerta, una riga dal listino copia la voce. In più: una riga dal listino copia anche il tipo della voce
-- (nullo se la voce è ancora da indicare); una riga scritta a mano lo dichiara; il tipo indicato non torna nullo.
create or replace function proposal_items_guard() returns trigger language plpgsql as $$
declare
  parent proposals%rowtype;
  item service_catalog_items%rowtype;
  row_org uuid;
  row_proposal uuid;
begin
  if tg_op = 'DELETE' then
    row_org := old.organization_id;
    row_proposal := old.proposal_id;
  else
    row_org := new.organization_id;
    row_proposal := new.proposal_id;
  end if;
  if tg_op = 'UPDATE' and (new.id <> old.id or new.organization_id <> old.organization_id or new.proposal_id <> old.proposal_id) then
    raise exception 'proposal_items_guard: una riga non cambia offerta';
  end if;
  select * into parent from proposals p where p.organization_id = row_org and p.id = row_proposal;
  if parent.id is not null and parent.status <> 'draft' then
    raise exception 'proposal_items_guard: l''offerta non è più una bozza: le righe non cambiano'
      using errcode = 'check_violation';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' and old.kind is not null and new.kind is null then
    raise exception 'proposal_items_guard: il tipo della riga, una volta indicato, non torna da indicare'
      using errcode = 'check_violation';
  end if;
  if new.catalog_item_id is null then
    if tg_op = 'INSERT' and new.kind is null then
      raise exception 'proposal_items_guard: una riga scritta a mano dichiara il tipo (product o work)'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' or new.catalog_item_id is distinct from old.catalog_item_id or new.code is distinct from old.code
     or new.description <> old.description or new.unit <> old.unit or new.unit_amount <> old.unit_amount
     or new.kind is distinct from old.kind then
    select * into item from service_catalog_items s where s.organization_id = new.organization_id and s.id = new.catalog_item_id;
    if item.id is null or not item.active then
      raise exception 'proposal_items_guard: voce del listino inesistente o non attiva' using errcode = 'check_violation';
    end if;
    if item.currency <> parent.currency then
      raise exception 'proposal_items_guard: la voce del listino è in % e l''offerta in %', item.currency, parent.currency
        using errcode = 'check_violation';
    end if;
    if new.code is distinct from item.code or new.description <> item.description or new.unit <> item.unit
       or new.unit_amount <> item.unit_amount or new.kind is distinct from item.kind then
      raise exception 'proposal_items_guard: una riga dal listino copia codice, descrizione, unità, importo e tipo della voce'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
