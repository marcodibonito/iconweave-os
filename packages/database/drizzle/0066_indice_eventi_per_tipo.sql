-- Migrazione 0066: indice dell'audit per tipo di evento (03/12/2026, Sprint 6, Prompt 1 della puntata 72; punto aperto
-- della puntata 70, baseline sezioni 23 e 28). Nessuna tabella nuova: 91.
--
-- `audit_events_kind_idx` su `audit_events (organization_id, kind, created_at)`: le letture per tipo di evento di
-- un'azienda (attivazioni e rilasci dell'arresto di emergenza nei fatti dei gate G1 e G5, decisioni del Governor e
-- risultati delle azioni) cercano `organization_id = … and kind = …` e confrontano o ordinano per `created_at`; prima
-- leggevano tutto l'audit dell'azienda (`audit_events_recent_idx` o lettura sequenziale) per trovare poche righe.
-- Le migrazioni di Drizzle girano dentro una transazione, quindi niente `create index concurrently`: la creazione blocca
-- le scritture sull'audit per il tempo che serve, istantanea con i volumi di oggi; a volumi alti andrebbe fatta a mano,
-- fuori dalle migrazioni e `concurrently`.

create index audit_events_kind_idx on audit_events (organization_id, kind, created_at);
