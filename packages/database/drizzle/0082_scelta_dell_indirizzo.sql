-- Migrazione 0082: scelta tra gli indirizzi trovati in Fatture in Cloud (21/12/2026, Prompt 1 della puntata 103; baseline
-- sezioni 13 e 22; regole 1, 5 e 11). Nessuna tabella nuova: 98. Nessuna riga già salvata cambia.
--
-- `fic_email_state` dice com'era il campo email all'ultima lettura (null: mai letto) e `fic_email_options` gli indirizzi
-- validi trovati quando erano più d'uno: tra quelli sceglie il proprietario. Li scrive solo l'importazione; `fic_email`
-- resta quello della 0081. La PEC non si salva: si sa soltanto che c'è solo quella.

-- Da uno a dieci indirizzi diversi, ciascuno nella stessa forma di `fic_email` (0081).
create function fic_email_options_valid(options text[]) returns boolean language sql immutable as $$
  select coalesce(array_ndims(options) = 1 and cardinality(options) between 1 and 10, false)
    and (select count(distinct o) = cardinality(options) and coalesce(bool_and(
        char_length(o) <= 254 and o = lower(o)
        and o ~ '^[^[:space:][:cntrl:]@,;<>]+@[^[:space:][:cntrl:]@,;<>]+[.][^[:space:][:cntrl:]@,;<>.]+$'), false)
      from unnest(options) as o)
$$;
--> statement-breakpoint

alter table clients add column fic_email_state text;
alter table clients add column fic_email_options text[];
alter table clients add constraint clients_fic_email_state_ck check (
  fic_email_state in ('valid', 'multiple', 'invalid', 'only_certified', 'none'));
alter table clients add constraint clients_fic_email_options_ck check (
  (fic_email_state is not distinct from 'multiple') = (fic_email_options is not null)
  and (fic_email_options is null or fic_email_options_valid(fic_email_options)));

alter table suppliers add column fic_email_state text;
alter table suppliers add column fic_email_options text[];
alter table suppliers add constraint suppliers_fic_email_state_ck check (
  fic_email_state in ('valid', 'multiple', 'invalid', 'only_certified', 'none'));
alter table suppliers add constraint suppliers_fic_email_options_ck check (
  (fic_email_state is not distinct from 'multiple') = (fic_email_options is not null)
  and (fic_email_options is null or fic_email_options_valid(fic_email_options)));
