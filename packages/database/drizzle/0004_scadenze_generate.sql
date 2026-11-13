-- Scadenzario generato dai record (contratti, abbonamenti, F24).
-- 1. Unicità della generazione: una sola scadenza non annullata per azienda, tipo, origine e data. Prima anche le
--    annullate contavano: spostando una data e poi riportandola indietro, la scadenza non si poteva più rigenerare.
--    Le annullate restano come storico; una chiusa impedisce di rigenerare la stessa scadenza.
-- 2. Origine coerente: tabella e identificativo di origine vanno insieme; una scadenza manuale non ha origine.
-- 3. L'evidenza della chiusura non è vuota.
-- Si applica a dati validi già presenti: i dati scritti finora rispettano già questi vincoli.

drop index deadlines_origin_uq;
create unique index deadlines_origin_uq on deadlines (organization_id, kind, origin_table, origin_id, due_on)
  where origin_id is not null and status <> 'cancelled';

alter table deadlines add constraint deadlines_origin_pair_ck
  check ((origin_table is null) = (origin_id is null));
alter table deadlines add constraint deadlines_manual_origin_ck
  check (kind <> 'manual' or origin_id is null);
alter table deadlines add constraint deadlines_closure_evidence_ck
  check (status <> 'closed' or btrim(coalesce(closure_evidence, '')) <> '');
