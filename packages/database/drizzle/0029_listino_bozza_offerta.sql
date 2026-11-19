-- Migrazione 0029: listino dei servizi, contenuto delle offerte e bozza d'offerta del CMO (19/11/2026, Sprint 3).
--
-- 1. `service_catalog_items`: il listino dei servizi, scritto a mano dal proprietario (codice, descrizione, importo,
--    valuta, unità, attiva). I prezzi non li sceglie un modello (regola 1): il CMO propone solo codici e quantità, e
--    gli importi li copia il codice da qui. Nessuna cancellazione; una voce già usata in una riga d'offerta non cambia
--    codice, importo, valuta né unità (guardiano): si disattiva e se ne crea un'altra. Codice unico per azienda.
-- 2. `proposals.subject` e `proposals.body`: oggetto e testo dell'offerta (facoltativi: le versioni già esistenti non
--    li hanno). `proposal_items`: le righe della versione (dal listino, con l'istantanea di codice, descrizione, unità e
--    importo della voce, oppure libere), con `line_amount` = quantità × importo unitario arrotondato al centesimo
--    (half-up; i valori sono positivi, `round` di PostgreSQL arrotonda lontano dallo zero). Con righe, l'importo della
--    versione è la loro somma (controllato a fine transazione, come i pagamenti delle provvigioni); la valuta delle
--    righe è quella della versione. Una versione non più `draft` non cambia contenuto né righe; un'offerta non si
--    cancella, la sua identità (azienda, trattativa, versione) non cambia.
-- 3. `agent_reports.opportunity_id`: il soggetto della bozza d'offerta del CMO (`cmo.offer_draft`), con chiave esterna
--    composta; obbligatorio per quel compito e vietato per gli altri, mai pianificato, immutabile; un solo rapporto in
--    coda o in corso per azienda, compito e trattativa; `output_checks` obbligatorio anche per la bozza completata.
-- Due tabelle nuove: 56.

create table service_catalog_items (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  code            text not null,
  description     text not null,
  unit_amount     numeric(14,2) not null,
  currency        char(3) not null default 'EUR',
  unit            text not null,
  active          boolean not null default true,
  notes           text,
  created_by      uuid not null,
  updated_by      uuid not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint service_catalog_items_organization_id_id_uq unique (organization_id, id),
  constraint service_catalog_items_code_uq unique (organization_id, code),
  constraint service_catalog_items_created_by_fkey foreign key (organization_id, created_by) references users (organization_id, id),
  constraint service_catalog_items_updated_by_fkey foreign key (organization_id, updated_by) references users (organization_id, id),
  constraint service_catalog_items_code_ck check (code ~ '^[A-Z0-9][A-Z0-9-]{0,39}$'),
  constraint service_catalog_items_description_ck check (
    btrim(description) <> '' and char_length(description) <= 200 and description !~ '[\r\n]'),
  constraint service_catalog_items_unit_amount_ck check (unit_amount >= 0),
  constraint service_catalog_items_currency_ck check (currency ~ '^[A-Z]{3}$'),
  constraint service_catalog_items_unit_ck check (unit in ('forfait', 'ora', 'giorno', 'mese', 'anno', 'pezzo')),
  constraint service_catalog_items_notes_ck check (notes is null or (btrim(notes) <> '' and char_length(notes) <= 1000))
);
--> statement-breakpoint
create index service_catalog_items_active_idx on service_catalog_items (organization_id, active, code);
--> statement-breakpoint

alter table proposals
  add column subject text,
  add column body text,
  add constraint proposals_subject_ck check (
    subject is null or (btrim(subject) <> '' and char_length(subject) <= 250 and subject !~ '[\r\n]')),
  add constraint proposals_body_ck check (body is null or (btrim(body) <> '' and char_length(body) <= 20000));
--> statement-breakpoint

create table proposal_items (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  proposal_id     uuid not null,
  position        integer not null,
  catalog_item_id uuid,
  code            text,
  description     text not null,
  quantity        numeric(10,2) not null,
  unit            text not null,
  unit_amount     numeric(14,2) not null,
  line_amount     numeric(14,2) not null,
  created_at      timestamptz not null default now(),
  constraint proposal_items_organization_id_id_uq unique (organization_id, id),
  constraint proposal_items_position_uq unique (proposal_id, position),
  constraint proposal_items_proposal_id_fkey foreign key (organization_id, proposal_id) references proposals (organization_id, id),
  constraint proposal_items_catalog_item_id_fkey foreign key (organization_id, catalog_item_id)
    references service_catalog_items (organization_id, id),
  constraint proposal_items_position_ck check (position between 1 and 100),
  constraint proposal_items_code_ck check (code is null or code ~ '^[A-Z0-9][A-Z0-9-]{0,39}$'),
  constraint proposal_items_catalog_code_ck check (catalog_item_id is null or code is not null),
  constraint proposal_items_description_ck check (
    btrim(description) <> '' and char_length(description) <= 200 and description !~ '[\r\n]'),
  constraint proposal_items_quantity_ck check (quantity > 0),
  constraint proposal_items_unit_ck check (unit in ('forfait', 'ora', 'giorno', 'mese', 'anno', 'pezzo')),
  constraint proposal_items_unit_amount_ck check (unit_amount >= 0),
  -- Quantità × importo unitario, al centesimo (half-up sui valori positivi).
  constraint proposal_items_line_amount_ck check (line_amount = round(quantity * unit_amount, 2))
);
--> statement-breakpoint
create index proposal_items_catalog_item_idx on proposal_items (organization_id, catalog_item_id) where catalog_item_id is not null;
--> statement-breakpoint

-- Listino: nessuna cancellazione, identità fissa; una voce già usata in una riga d'offerta non cambia codice, importo,
-- valuta né unità (errore 23001, come la regola del tipo del fornitore: l'API lo traduce in 409).
create function service_catalog_items_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'service_catalog_items_guard: una voce del listino non si cancella: si disattiva';
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.created_by <> old.created_by
     or new.created_at <> old.created_at then
    raise exception 'service_catalog_items_guard: l''identità della voce non cambia';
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
create trigger service_catalog_items_guard before update or delete on service_catalog_items
  for each row execute function service_catalog_items_guard();
--> statement-breakpoint

-- Offerte: nessuna cancellazione, identità fissa, contenuto fermo fuori dalla bozza (lo stato e la data d'invio
-- cambiano con le transizioni di `PROPOSAL_TRANSITIONS`, controllate dall'API).
create function proposals_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'proposals_guard: un''offerta non si cancella';
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.opportunity_id <> old.opportunity_id
     or new.version <> old.version or new.created_at <> old.created_at then
    raise exception 'proposals_guard: l''identità dell''offerta non cambia';
  end if;
  if old.status <> 'draft' and (
       new.subject is distinct from old.subject or new.body is distinct from old.body or new.amount <> old.amount
       or new.currency <> old.currency or new.valid_until is distinct from old.valid_until
       or new.document_ref is distinct from old.document_ref) then
    raise exception 'proposals_guard: l''offerta non è più una bozza: il contenuto non cambia (si crea una nuova versione)'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger proposals_guard before update or delete on proposals
  for each row execute function proposals_guard();
--> statement-breakpoint

-- Righe: si scrivono, cambiano o tolgono solo finché la versione è una bozza; la versione resta la stessa; una riga dal
-- listino nasce con l'istantanea della voce (codice, descrizione, unità, importo), attiva e nella valuta della versione.
create function proposal_items_guard() returns trigger language plpgsql as $$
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
  if new.catalog_item_id is not null
     and (tg_op = 'INSERT' or new.catalog_item_id is distinct from old.catalog_item_id or new.code is distinct from old.code
          or new.description <> old.description or new.unit <> old.unit or new.unit_amount <> old.unit_amount) then
    select * into item from service_catalog_items s where s.organization_id = new.organization_id and s.id = new.catalog_item_id;
    if item.id is null or not item.active then
      raise exception 'proposal_items_guard: voce del listino inesistente o non attiva' using errcode = 'check_violation';
    end if;
    if item.currency <> parent.currency then
      raise exception 'proposal_items_guard: la voce del listino è in % e l''offerta in %', item.currency, parent.currency
        using errcode = 'check_violation';
    end if;
    if new.code is distinct from item.code or new.description <> item.description or new.unit <> item.unit
       or new.unit_amount <> item.unit_amount then
      raise exception 'proposal_items_guard: una riga dal listino copia codice, descrizione, unità e importo della voce'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger proposal_items_guard before insert or update or delete on proposal_items
  for each row execute function proposal_items_guard();
--> statement-breakpoint

-- Importo della versione = somma delle righe, se ne ha; controllato a fine transazione (versione e righe si scrivono
-- insieme). Una versione senza righe tiene l'importo scritto a mano.
create function proposals_items_total_check() returns trigger language plpgsql as $$
declare
  row_org uuid;
  row_proposal uuid;
  expected numeric;
  lines integer;
  covered numeric;
begin
  if tg_table_name = 'proposals' then
    row_org := new.organization_id;
    row_proposal := new.id;
  elsif tg_op = 'DELETE' then
    row_org := old.organization_id;
    row_proposal := old.proposal_id;
  else
    row_org := new.organization_id;
    row_proposal := new.proposal_id;
  end if;
  select p.amount into expected from proposals p where p.organization_id = row_org and p.id = row_proposal;
  if expected is null then
    return null;
  end if;
  select count(*), coalesce(sum(i.line_amount), 0) into lines, covered from proposal_items i
    where i.organization_id = row_org and i.proposal_id = row_proposal;
  if lines > 0 and expected <> covered then
    raise exception 'proposals_items_total: le righe sommano % su un''offerta di %', covered, expected
      using errcode = 'check_violation';
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger proposals_items_total_ck after insert or update on proposals
  deferrable initially deferred for each row execute function proposals_items_total_check();
--> statement-breakpoint
create constraint trigger proposal_items_total_ck after insert or update or delete on proposal_items
  deferrable initially deferred for each row execute function proposals_items_total_check();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- Bozza d'offerta del CMO: la trattativa come soggetto del rapporto
-- ---------------------------------------------------------------------------------------------------------------

alter table agent_reports
  add column opportunity_id uuid,
  add constraint agent_reports_opportunity_id_fkey foreign key (organization_id, opportunity_id)
    references opportunities (organization_id, id);
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_subject_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_subject_ck check (
  (task_key = 'cmo.lead_qualification') = (lead_id is not null)
  and (task_key = 'cmo.mail_triage') = (mail_candidate_id is not null)
  and (task_key = 'cmo.offer_draft') = (opportunity_id is not null));
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_subject_origin_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_subject_origin_ck check (
  (lead_id is null and mail_candidate_id is null and opportunity_id is null) or origin = 'manual');
--> statement-breakpoint
alter table agent_reports drop constraint agent_reports_output_checks_ck;
--> statement-breakpoint
alter table agent_reports add constraint agent_reports_output_checks_ck check (
  (output_checks is null or (status = 'completed' and jsonb_typeof(output_checks) = 'object'))
  and (task_key not in ('cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft') or status <> 'completed'
       or output_checks is not null));
--> statement-breakpoint
drop index agent_reports_active_uq;
--> statement-breakpoint
-- Compiti senza soggetto: un solo rapporto in coda o in corso per azienda e compito (come la 0023, 0027 e 0028).
create unique index agent_reports_active_uq on agent_reports (organization_id, task_key)
  where status in ('queued', 'running') and lead_id is null and mail_candidate_id is null and opportunity_id is null;
--> statement-breakpoint
-- Compiti con una trattativa: un solo rapporto in coda o in corso per azienda, compito e trattativa.
create unique index agent_reports_active_opportunity_uq on agent_reports (organization_id, task_key, opportunity_id)
  where status in ('queued', 'running') and opportunity_id is not null;
--> statement-breakpoint
-- Ultima bozza di ogni trattativa (e storia delle sue bozze).
create index agent_reports_opportunity_idx on agent_reports (organization_id, opportunity_id, requested_at desc, id desc)
  where opportunity_id is not null;
--> statement-breakpoint

-- Il guardiano della 0028 con il terzo soggetto: anche la trattativa fa parte dell'identità del rapporto. Il resto è
-- invariato.
create or replace function agent_reports_guard() returns trigger language plpgsql as $$
declare
  agent_key text;
  schedule agent_report_schedules%rowtype;
begin
  if tg_op = 'DELETE' then
    raise exception 'agent_reports_guard: un rapporto non si cancella';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'queued' then
      raise exception 'agent_reports_guard: un rapporto nasce queued, non %', new.status using errcode = 'check_violation';
    end if;
    select a.key into agent_key from agents a where a.organization_id = new.organization_id and a.id = new.agent_id;
    if agent_key is null or split_part(new.task_key, '.', 1) <> agent_key then
      raise exception 'agent_reports_guard: il compito % non è dell''agente %', new.task_key, coalesce(agent_key, '?')
        using errcode = 'check_violation';
    end if;
    if new.origin = 'scheduled' then
      select * into schedule from agent_report_schedules
        where organization_id = new.organization_id and task_key = new.task_key order by version desc limit 1;
      if schedule.id is null or not schedule.enabled then
        raise exception 'agent_reports_guard: rapporto pianificato senza una pianificazione accesa' using errcode = 'check_violation';
      end if;
      if schedule.created_by <> new.requested_by then
        raise exception 'agent_reports_guard: un rapporto pianificato è a nome dell''autore della pianificazione in uso'
          using errcode = 'check_violation';
      end if;
    end if;
    return new;
  end if;
  -- Aggiornamento: solo le transizioni ammesse, in avanti.
  if old.status in ('completed', 'failed', 'denied') then
    raise exception 'agent_reports_guard: il rapporto è già finito (%) e non cambia', old.status;
  end if;
  if not ((old.status = 'queued' and new.status in ('running', 'denied', 'failed'))
          or (old.status = 'running' and new.status in ('completed', 'failed', 'denied'))) then
    raise exception 'agent_reports_guard: transizione % → % non ammessa', old.status, new.status;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.agent_id <> old.agent_id
     or new.task_key <> old.task_key or new.requested_by <> old.requested_by or new.requested_at <> old.requested_at
     or new.origin <> old.origin or new.scheduled_for is distinct from old.scheduled_for
     or new.lead_id is distinct from old.lead_id or new.mail_candidate_id is distinct from old.mail_candidate_id
     or new.opportunity_id is distinct from old.opportunity_id then
    raise exception 'agent_reports_guard: l''identità del rapporto non cambia';
  end if;
  if old.status = 'running' and (new.started_at is distinct from old.started_at or new.input is distinct from old.input
     or new.input_hash is distinct from old.input_hash) then
    raise exception 'agent_reports_guard: i dati in ingresso non cambiano dopo la presa in carico';
  end if;
  if exists (
       select 1 from unnest(new.model_call_ids) as c(id)
       where not exists (
         select 1 from model_calls m
         where m.organization_id = new.organization_id and m.id = c.id
           and m.agent_id = new.agent_id and m.task_key = new.task_key)) then
    raise exception 'agent_reports_guard: chiamata al modello di un''altra azienda, agente o compito'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
