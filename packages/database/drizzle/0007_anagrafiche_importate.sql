-- Clienti e fornitori creati dall'importazione da Fatture in Cloud (Sprint 3): il segno è l'esecuzione che li ha
-- creati. Null per quelli inseriti a mano. L'importazione non modifica mai un'anagrafica esistente: al massimo collega
-- l'identificativo di Fatture in Cloud a una trovata per partita IVA che non ne aveva uno.
alter table clients add column import_run_id uuid;
alter table clients add constraint clients_import_run_id_fkey
  foreign key (organization_id, import_run_id) references import_runs (organization_id, id);
alter table suppliers add column import_run_id uuid;
alter table suppliers add constraint suppliers_import_run_id_fkey
  foreign key (organization_id, import_run_id) references import_runs (organization_id, id);
