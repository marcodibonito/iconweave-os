-- Migrazione 0081: indirizzi email di clienti e fornitori da Fatture in Cloud (21/12/2026, Prompt 1 della puntata 102;
-- baseline sezioni 13 e 22; regole 1, 5 e 11). L'importazione legge anche l'anagrafica, in sola lettura, e riempie solo le
-- email vuote. Nessuna tabella nuova: 98. Nessuna riga già salvata cambia.
--
-- `fic_email` è l'ultimo indirizzo valido letto da Fatture in Cloud: serve a dire da dove viene l'email e a non rimettere
-- quella che il proprietario ha tolto. Lo scrive solo l'importazione. La PEC non si salva.
-- Il controllo è di forma, più largo di quello dell'applicazione: in minuscolo, un solo indirizzo, senza spazi, segni di
-- controllo, separatori né parentesi angolari.

alter table clients add column fic_email text;
alter table clients add constraint clients_fic_email_ck check (
  fic_email is null or (
    char_length(fic_email) <= 254 and fic_email = lower(fic_email)
    and fic_email ~ '^[^[:space:][:cntrl:]@,;<>]+@[^[:space:][:cntrl:]@,;<>]+[.][^[:space:][:cntrl:]@,;<>.]+$'));

alter table suppliers add column fic_email text;
alter table suppliers add constraint suppliers_fic_email_ck check (
  fic_email is null or (
    char_length(fic_email) <= 254 and fic_email = lower(fic_email)
    and fic_email ~ '^[^[:space:][:cntrl:]@,;<>]+@[^[:space:][:cntrl:]@,;<>]+[.][^[:space:][:cntrl:]@,;<>.]+$'));

-- Quante email ha riempito l'importazione, e se ha letto per intero l'elenco dei clienti: solo allora si può dire che un
-- indirizzo «manca anche in Fatture in Cloud» (le importazioni di prima, e quelle senza permesso, non lo sanno).
alter table import_runs add column emails_filled integer not null default 0;
alter table import_runs add column client_emails_read boolean not null default false;
alter table import_runs add constraint import_runs_emails_filled_ck check (emails_filled >= 0);
