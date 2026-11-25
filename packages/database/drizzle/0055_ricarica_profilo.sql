-- Migrazione 0055: lo stesso file CSV o Excel si ricarica con un profilo di lettura nuovo (25/11/2026, Sprint 5,
-- puntata 57, Prompt 5; segue la 0054, che resta com'era). Visto sul vero: aggiornato il profilo per leggere i dettagli
-- dell'operazione, il proprietario ha ricaricato lo stesso file Excel per farli arrivare ai movimenti già presenti, e
-- l'unicità `bank_statement_imports_file_uq` (0049, `(organization_id, file_sha256, statement_index)`) lo rifiutava.
--
-- 1. Regola: per CSV ed Excel (sempre con `profile_id`, 0050) lo stesso file rientra solo con una versione del profilo
--    diversa da quelle dei caricamenti precedenti dello stesso file; con la stessa versione resta un doppione. Il
--    CAMT.053 (senza profilo) non cambia: lo stesso file mai due volte.
-- 2. L'unicità della 0049 diventa due indici unici parziali: `bank_statement_imports_file_uq` (stesso nome, così le
--    letture dell'errore restano valide) sulle righe senza profilo e `bank_statement_imports_file_profile_uq` con il
--    profilo. Due caricamenti in corsa dello stesso file con lo stesso profilo ⇒ ne entra uno solo.
-- 3. Lo stesso file resta di un solo conto, come garantiva la 0049: un'esclusione (btree_gist, già creata dalla 0009) su
--    azienda, impronta e posizione nel file con conto diverso. Un CAMT.053 con più estratti ha conti diversi in posizioni
--    diverse, quindi non cambia nulla; un CSV o Excel ha sempre la posizione 0.
-- 4. Il caricamento precedente dello stesso file non si salva: l'API lo ricava alla lettura (stessa azienda, impronta e
--    posizione, caricato prima).
-- Nessuna tabella nuova: 72. I caricamenti esistenti rispettano già tutti e tre i vincoli (l'unicità della 0049 era più
-- stretta).

alter table bank_statement_imports drop constraint bank_statement_imports_file_uq;
--> statement-breakpoint
create unique index bank_statement_imports_file_uq on bank_statement_imports (organization_id, file_sha256, statement_index)
  where profile_id is null;
--> statement-breakpoint
create unique index bank_statement_imports_file_profile_uq
  on bank_statement_imports (organization_id, file_sha256, statement_index, profile_id)
  where profile_id is not null;
--> statement-breakpoint
alter table bank_statement_imports add constraint bank_statement_imports_file_account_ex
  exclude using gist (organization_id with =, file_sha256 with =, statement_index with =, account_id with <>);
