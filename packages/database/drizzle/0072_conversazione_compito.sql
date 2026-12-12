-- Migrazione 0072: la conversazione nel compito (12/12/2026, Prompt 1 della puntata 87; baseline sezioni 6 e 16, regole
-- 1, 9 e 11). Il proprietario risponde a un aggiornamento dell'agente, o gli fa una domanda, dentro il compito; al giro
-- successivo l'agente legge il messaggio come un dato e risponde punto per punto. Rispondere non cambia lo stato del
-- compito, non crea azioni e non va su Telegram.
--
-- 1. `agent_task_notes` (le note del proprietario, ora «messaggi»): `reply_to_report_id`, l'aggiornamento a cui il
--    messaggio risponde (chiave esterna composta verso `agent_reports`; il guardiano vuole un aggiornamento
--    `<agente>.task_update` COMPLETATO dello STESSO compito), ed `expects_answer`, il proprietario aspetta una risposta
--    (spento per difetto). Le note restano in sola aggiunta: il guardiano della 0060 si rifà con il controllo in più.
-- 2. `agent_task_note_answers`: quale aggiornamento ha risposto a quale messaggio, in sola aggiunta (nessuna modifica,
--    cancellazione né svuotamento), al più una risposta per messaggio. Il guardiano vuole un messaggio dello stesso compito,
--    un aggiornamento completato di quel compito con i controlli superati, e il messaggio scritto PRIMA della richiesta
--    dell'aggiornamento (così l'agente non risponde a un messaggio che non ha potuto vedere). Che il messaggio fosse
--    davvero tra i dati inviati lo garantisce il codice che registra. Il testo della risposta non si copia: resta solo
--    nella risposta del modello, sul rapporto.
-- 3. Evento di dominio `tasks` per le risposte registrate.
-- Una tabella nuova: 98.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Il messaggio del proprietario
-- ---------------------------------------------------------------------------------------------------------------
alter table agent_task_notes
  add column reply_to_report_id uuid,
  add column expects_answer boolean not null default false,
  add constraint agent_task_notes_reply_to_fkey foreign key (organization_id, reply_to_report_id)
    references agent_reports (organization_id, id);
--> statement-breakpoint
create index agent_task_notes_reply_to_idx on agent_task_notes (organization_id, reply_to_report_id)
  where reply_to_report_id is not null;
--> statement-breakpoint
create index agent_task_notes_expects_answer_idx on agent_task_notes (organization_id, agent_task_id, created_at)
  where expects_answer;
--> statement-breakpoint

-- Sola aggiunta; una nota si scrive solo su un compito non concluso (stato letto `for share`, come nella 0060); se
-- risponde a un aggiornamento, è un aggiornamento completato di questo compito.
create or replace function agent_task_notes_guard() returns trigger language plpgsql as $$
declare
  task_status text;
  r record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_task_notes_guard: una nota non si modifica né si cancella';
  end if;
  select t.status into task_status from agent_tasks t
    where t.organization_id = new.organization_id and t.id = new.agent_task_id for share;
  if task_status is null then
    raise exception 'agent_task_notes_guard: compito inesistente' using errcode = 'foreign_key_violation';
  end if;
  if task_status in ('done', 'rejected', 'cancelled') then
    raise exception 'agent_task_notes_guard: il compito è concluso (%): niente note nuove', task_status using errcode = 'check_violation';
  end if;
  if new.reply_to_report_id is not null then
    select ar.status, ar.task_key, ar.agent_task_id into r from agent_reports ar
      where ar.organization_id = new.organization_id and ar.id = new.reply_to_report_id;
    if not found then
      raise exception 'agent_task_notes_guard: aggiornamento inesistente in questa azienda' using errcode = 'foreign_key_violation';
    end if;
    if r.status <> 'completed' or r.agent_task_id is distinct from new.agent_task_id
       or r.task_key not in ('ceo.task_update', 'cfo.task_update', 'cmo.task_update', 'cto.task_update', 'rnd.task_update') then
      raise exception 'agent_task_notes_guard: si risponde solo a un aggiornamento completato di questo compito'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Le risposte dell'agente
-- ---------------------------------------------------------------------------------------------------------------
create table agent_task_note_answers (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations (id),
  agent_task_id    uuid not null,
  note_id          uuid not null,
  report_id        uuid not null,
  answered_at      timestamptz not null default now(),
  constraint agent_task_note_answers_organization_id_id_uq unique (organization_id, id),
  constraint agent_task_note_answers_note_uq unique (organization_id, note_id),
  constraint agent_task_note_answers_task_fkey foreign key (organization_id, agent_task_id)
    references agent_tasks (organization_id, id),
  constraint agent_task_note_answers_note_fkey foreign key (organization_id, note_id)
    references agent_task_notes (organization_id, id),
  constraint agent_task_note_answers_report_fkey foreign key (organization_id, report_id)
    references agent_reports (organization_id, id)
);
--> statement-breakpoint
create index agent_task_note_answers_report_idx on agent_task_note_answers (organization_id, report_id);
--> statement-breakpoint
create index agent_task_note_answers_task_idx on agent_task_note_answers (organization_id, agent_task_id);
--> statement-breakpoint

-- Sola aggiunta. All'inserimento: il messaggio è di questo compito; il rapporto è un aggiornamento completato di questo
-- compito con i controlli superati; il messaggio è stato scritto prima della richiesta del rapporto.
create function agent_task_note_answers_guard() returns trigger language plpgsql as $$
declare
  n record;
  r record;
begin
  if tg_op <> 'INSERT' then
    raise exception 'agent_task_note_answers_guard: una risposta registrata non si modifica né si cancella';
  end if;
  select tn.agent_task_id, tn.created_at into n from agent_task_notes tn
    where tn.organization_id = new.organization_id and tn.id = new.note_id;
  if not found then
    raise exception 'agent_task_note_answers_guard: messaggio inesistente in questa azienda' using errcode = 'foreign_key_violation';
  end if;
  if n.agent_task_id <> new.agent_task_id then
    raise exception 'agent_task_note_answers_guard: il messaggio è di un altro compito' using errcode = 'check_violation';
  end if;
  select ar.status, ar.task_key, ar.agent_task_id, ar.requested_at, ar.output_checks into r from agent_reports ar
    where ar.organization_id = new.organization_id and ar.id = new.report_id for share;
  if not found then
    raise exception 'agent_task_note_answers_guard: rapporto inesistente in questa azienda' using errcode = 'foreign_key_violation';
  end if;
  if r.status <> 'completed' or r.agent_task_id is distinct from new.agent_task_id
     or r.task_key not in ('ceo.task_update', 'cfo.task_update', 'cmo.task_update', 'cto.task_update', 'rnd.task_update') then
    raise exception 'agent_task_note_answers_guard: risponde solo un aggiornamento completato di questo compito'
      using errcode = 'check_violation';
  end if;
  if r.output_checks is null or (r.output_checks ->> 'passed') is distinct from 'true' then
    raise exception 'agent_task_note_answers_guard: un aggiornamento con errori gravi non risponde' using errcode = 'check_violation';
  end if;
  if n.created_at >= r.requested_at then
    raise exception 'agent_task_note_answers_guard: il messaggio è stato scritto dopo la richiesta dell''aggiornamento'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger agent_task_note_answers_guard before insert or update or delete on agent_task_note_answers
  for each row execute function agent_task_note_answers_guard();
--> statement-breakpoint
create trigger agent_task_note_answers_no_truncate before truncate on agent_task_note_answers
  for each statement execute function governance_append_only();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Evento di dominio
-- ---------------------------------------------------------------------------------------------------------------
create trigger agent_task_note_answers_domain_event after insert on agent_task_note_answers
  for each row execute function domain_event_emit('tasks', 'agent_task_note_answer');
