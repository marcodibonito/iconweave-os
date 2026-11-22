-- Migrazione 0044: diario delle iniziative (22/11/2026, Sprint 5; baseline v3.2 sezione 16 «Workflow task e iniziative»:
-- costo massimo e limiti di consumo; sezione 19 «UC 03»: costi prenotati, regola di arresto, consuntivo che confronta
-- costi e plafond; regola 1 e vincoli dell'area Contabile: i totali li calcola il codice, uno storno è una riga collegata).
--
-- `initiative_journal_entries`: voci del diario di un'iniziativa, in sola aggiunta. Quattro tipi:
--   - `note`: nota di avanzamento (solo il testo);
--   - `finding`: risultato, con la fonte e il grado di certezza (`fact`, `inference`, `hypothesis`);
--   - `expense`: spesa già sostenuta, con importo in euro maggiore di zero e giorno (non nel futuro, fuso Europe/Rome);
--   - `expense_reversal`: storno di una spesa della stessa iniziativa, con lo stesso importo e il motivo nel testo; al
--     più uno per spesa, e uno storno non si storna.
-- Si scrive solo mentre l'iniziativa è AUTHORIZED, IN_PROGRESS, BLOCKED o UNDER_REVIEW: il trigger legge lo stato con
-- `for share` sulla riga dell'iniziativa, così un cambio di stato in corsa (che la blocca per l'aggiornamento) e una
-- voce nuova non passano insieme. Nessuna modifica, nessuna cancellazione. Il totale speso (spese meno storni) lo calcola
-- il codice alla lettura: non si salva.
-- Una tabella nuova: 63.

create table initiative_journal_entries (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id),
  initiative_id    uuid not null,
  kind             text not null,
  -- la nota, il risultato, la descrizione della spesa o il motivo dello storno
  text             text not null,
  source           text,
  certainty        text,
  amount_eur       numeric(12, 2),
  spent_on         date,
  reverses_id      uuid,
  created_by       uuid not null,
  created_at       timestamptz not null default now(),
  constraint initiative_journal_entries_organization_id_id_uq unique (organization_id, id),
  -- serve alla chiave esterna dello storno: la spesa stornata è della stessa azienda e della stessa iniziativa
  constraint initiative_journal_entries_initiative_entry_uq unique (organization_id, initiative_id, id),
  constraint initiative_journal_entries_initiative_id_fkey foreign key (organization_id, initiative_id)
    references initiatives (organization_id, id),
  constraint initiative_journal_entries_reverses_id_fkey foreign key (organization_id, initiative_id, reverses_id)
    references initiative_journal_entries (organization_id, initiative_id, id),
  constraint initiative_journal_entries_created_by_fkey foreign key (organization_id, created_by)
    references users (organization_id, id),
  constraint initiative_journal_entries_kind_ck check (kind in ('note', 'finding', 'expense', 'expense_reversal')),
  constraint initiative_journal_entries_text_ck check (btrim(text) <> '' and char_length(text) <= 2000),
  -- fonte e certezza: obbligatorie per il risultato, vietate per gli altri tipi
  constraint initiative_journal_entries_finding_ck check (
    (kind = 'finding' and source is not null and certainty is not null) or
    (kind <> 'finding' and source is null and certainty is null)),
  constraint initiative_journal_entries_source_ck check (source is null or (btrim(source) <> '' and char_length(source) <= 500)),
  constraint initiative_journal_entries_certainty_ck check (certainty is null or certainty in ('fact', 'inference', 'hypothesis')),
  -- importo e giorno: obbligatori per spesa e storno, vietati per nota e risultato
  constraint initiative_journal_entries_amount_ck check (
    (kind in ('expense', 'expense_reversal') and amount_eur is not null and amount_eur > 0 and spent_on is not null) or
    (kind in ('note', 'finding') and amount_eur is null and spent_on is null)),
  -- il collegamento alla spesa: solo e sempre per lo storno, mai verso sé stesso
  constraint initiative_journal_entries_reverses_ck check ((kind = 'expense_reversal') = (reverses_id is not null)),
  constraint initiative_journal_entries_reverses_self_ck check (reverses_id is null or reverses_id <> id)
);
--> statement-breakpoint

-- al più uno storno per spesa (anche in corsa: il secondo inserimento aspetta il primo e poi è un doppione)
create unique index initiative_journal_entries_reversal_uq on initiative_journal_entries (organization_id, reverses_id)
  where reverses_id is not null;
--> statement-breakpoint
create index initiative_journal_entries_initiative_idx on initiative_journal_entries (organization_id, initiative_id, created_at);
--> statement-breakpoint

-- Inserimento: iniziativa in uno stato aperto (letta `for share`), giorno della spesa non nel futuro (Europe/Rome, ora del
-- database), storno solo di una spesa della stessa iniziativa e con lo stesso importo.
create function initiative_journal_insert_guard() returns trigger language plpgsql as $$
declare
  current_status text;
  target initiative_journal_entries%rowtype;
begin
  select i.status into current_status from initiatives i
    where i.organization_id = new.organization_id and i.id = new.initiative_id
    for share;
  if not found then
    raise exception 'initiative_journal_insert_guard: iniziativa inesistente' using errcode = 'foreign_key_violation';
  end if;
  if current_status not in ('AUTHORIZED', 'IN_PROGRESS', 'BLOCKED', 'UNDER_REVIEW') then
    raise exception 'initiative_journal_closed: il diario si scrive solo con l''iniziativa autorizzata, in corso, bloccata o in revisione, non in %', current_status
      using errcode = 'check_violation';
  end if;
  if new.spent_on is not null and new.spent_on > (now() at time zone 'Europe/Rome')::date then
    raise exception 'initiative_journal_future_date: il giorno della spesa (%) è nel futuro', new.spent_on
      using errcode = 'check_violation';
  end if;
  -- senza collegamento, o verso sé stesso, risponde il CHECK della tabella
  if new.kind = 'expense_reversal' and new.reverses_id is not null and new.reverses_id <> new.id then
    select * into target from initiative_journal_entries e
      where e.organization_id = new.organization_id and e.id = new.reverses_id;
    if not found or target.initiative_id <> new.initiative_id or target.kind <> 'expense' then
      raise exception 'initiative_journal_not_reversible: si storna solo una spesa della stessa iniziativa (uno storno non si storna)'
        using errcode = 'check_violation';
    end if;
    if target.amount_eur <> new.amount_eur then
      raise exception 'initiative_journal_not_reversible: lo storno ha lo stesso importo della spesa (% invece di %)', new.amount_eur, target.amount_eur
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger initiative_journal_insert_guard before insert on initiative_journal_entries
  for each row execute function initiative_journal_insert_guard();
--> statement-breakpoint

-- Sola aggiunta: una voce non si modifica né si cancella (una spesa sbagliata si storna).
create function initiative_journal_entries_guard() returns trigger language plpgsql as $$
begin
  raise exception 'initiative_journal_entries_guard: il diario è in sola aggiunta: una voce non si modifica né si cancella (una spesa si storna)';
end $$;
--> statement-breakpoint
create trigger initiative_journal_entries_guard before update or delete on initiative_journal_entries
  for each row execute function initiative_journal_entries_guard();
