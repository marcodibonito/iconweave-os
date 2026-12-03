-- Migrazione 0065: indici per i volumi alti e ora della presa in carico nel registro delle azioni (03/12/2026, Sprint 6,
-- Prompt 1 della puntata 70; punti aperti delle puntate 61 e 69, baseline sezioni 13, 23 e 28). Nessuna tabella nuova: 91.
--
-- 1. Indici. Le migrazioni di Drizzle girano dentro una transazione, quindi niente `create index concurrently`: la
--    creazione blocca le scritture sulla tabella per il tempo che serve. Con i volumi di oggi (centinaia di righe) è
--    istantanea; a volumi alti andrebbe fatta fuori dalle migrazioni, a mano e `concurrently`.
--    - `audit_events_logical_action_idx` su `audit_events (organization_id, logical_action_id, created_at)` per le sole
--      righe con l'azione logica: la storia di un'azione (scheda di Impostazioni · Azioni, `readLogicalActionDetail`) e le
--      letture per azione logica di `readLogicalActionRecordsIn` cercano `organization_id = … and logical_action_id = …`
--      sulla colonna (non su un'espressione JSON) e ordinano per `created_at`.
--    - `external_action_ledger_created_idx` su `external_action_ledger (organization_id, created_at desc, id)`: l'elenco
--      del registro (`GET /ledger`) ordina per `created_at desc, id` (con `limit` e `offset`): la colonna `id` in coda
--      dà lo stesso ordine dell'elenco, così la pagina si legge dall'indice senza ordinare tutto il registro.
--    - Ultimo giudizio di un rapporto: NESSUN indice nuovo. Le letture per rapporto (scheda: `organization_id` e
--      `report_id`, `order by version desc limit 1`) e per una pagina di rapporti (`report_id = any(…)`, `distinct on`)
--      sono già servite dall'unicità `agent_report_verdicts_version_uq (organization_id, report_id, version)` della 0041
--      (un btree si legge anche all'indietro). La lettura di tutti i giudizi dell'azienda (costo degli agenti, gate G4)
--      li legge quasi tutti: lettura sequenziale e ordinamento, circa 6 ms su 18000 giudizi; con un indice
--      `(organization_id, report_id, version desc)` il pianificatore non lo sceglie e il tempo non cambia (misurato,
--      resoconto della puntata 70). Sarebbe solo un costo in più a ogni giudizio.
-- 2. `external_action_ledger.claimed_at` (`timestamptz`, nulla): l'ora dell'ultima presa in carico. La scrive solo il
--    reclamo del Tool Gateway, nella stessa istruzione che porta la riga da `PENDING` a `EXECUTING`, con
--    `clock_timestamp()` del database: lo stesso orologio dell'audit (`audit_events.created_at`), con cui l'evidenza G5
--    la confronta, e mai l'orologio dell'applicazione (nelle prove è finto). Nulla per le righe
--    mai prese in carico e per quelle nate prima di questa migrazione (nessun valore ricostruito: `attempt_count` dice
--    che una presa c'è stata, non quando). Il trigger `external_action_ledger_claim_guard`:
--    - all'inserimento la vuole nulla (una prenotazione non è ancora presa in carico);
--    - in modifica la lascia cambiare solo nell'istruzione che porta la riga in `EXECUTING` da un altro stato (il
--      reclamo), mai di nuovo nulla, mai all'indietro rispetto al valore di prima, mai nel futuro rispetto a
--      `clock_timestamp()` e mai prima della prenotazione (`created_at`, anche nel CHECK);
--    - ogni altra modifica (da altre strade, o senza un reclamo) è rifiutata con un errore che lo dice.
--    Il database non riconosce chi scrive: «solo il reclamo» vuol dire «solo l'istruzione del reclamo». Un reclamo scritto
--    a mano senza l'ora (prove vecchie) resta ammesso e lascia la colonna nulla, come una riga di prima: l'evidenza G5 la
--    conta tra le approssimate. Le transizioni del registro non cambiano: dalla scadenza del lease si va in `UNKNOWN` e
--    non c'è una seconda presa in carico, quindi oggi la colonna si scrive al più una volta per riga; la regola «mai
--    all'indietro» vale per qualunque presa futura.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Indici
-- ---------------------------------------------------------------------------------------------------------------
create index audit_events_logical_action_idx on audit_events (organization_id, logical_action_id, created_at)
  where logical_action_id is not null;

create index external_action_ledger_created_idx on external_action_ledger (organization_id, created_at desc, id);

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Ora della presa in carico
-- ---------------------------------------------------------------------------------------------------------------
alter table external_action_ledger
  add column claimed_at timestamptz,
  -- presa in carico ⇒ almeno un tentativo; mai prima della prenotazione
  add constraint external_action_ledger_claimed_at_ck check (
    claimed_at is null or (attempt_count >= 1 and claimed_at >= created_at));

create function external_action_ledger_claim_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.claimed_at is not null then
      raise exception 'external_action_ledger_claim_guard: una prenotazione nasce senza ora di presa in carico';
    end if;
    return new;
  end if;
  if new.claimed_at is distinct from old.claimed_at then
    if not (old.status <> 'EXECUTING' and new.status = 'EXECUTING') then
      raise exception 'external_action_ledger_claim_guard: l''ora della presa in carico si scrive solo al reclamo (ingresso in EXECUTING)';
    end if;
    if new.claimed_at is null then
      raise exception 'external_action_ledger_claim_guard: l''ora della presa in carico non torna nulla';
    end if;
    if old.claimed_at is not null and new.claimed_at < old.claimed_at then
      raise exception 'external_action_ledger_claim_guard: l''ora della presa in carico non va all''indietro';
    end if;
    if new.claimed_at > clock_timestamp() then
      raise exception 'external_action_ledger_claim_guard: l''ora della presa in carico non è nel futuro';
    end if;
  end if;
  return new;
end $$;

create trigger external_action_ledger_claim_guard before insert or update on external_action_ledger
  for each row execute function external_action_ledger_claim_guard();
