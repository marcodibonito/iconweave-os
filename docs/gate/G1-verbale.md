# Gate G1 · Fondazioni — verbale di verifica

> **Nota del 12 novembre 2026.** Questo verbale riguarda il primo codice dello Sprint 1 (Next.js full-stack e worker
> Node). Il proprietario ha poi deciso di ripartire da zero con frontend Next.js e backend NestJS: quel codice non
> viene riutilizzato. Il verbale resta come documento storico e il gate G1 va superato di nuovo sul nuovo codice.

**Riferimento:** baseline v3.2, §27 (test T01–T07) e §28 (G1: "T01–T07 superati; policy e consenso; ledger e ripresa
dopo crash" → "Abilitare solo integrazioni autorizzate").
**Data della verifica:** 10 novembre 2026.
**Versione verificata:** `main` a `0478f9c` + branch `sprint-1/gate-g1` (chiusura delle lacune emerse in revisione).
**Ambiente:** Node 26.7, pnpm 10.28, PostgreSQL 16.15 in Docker; provider simulati (`FakeProvider`), come prevede
il §27 per le prime prove. Nessuna integrazione reale è collegata.
**Esecuzione:** `pnpm test` → 79/79 · `TEST_DATABASE_URL=… pnpm test:db` → 5/5 (database usa e getta, poi eliminato)
· `pnpm typecheck` pulito.
**Revisione:** revisore indipendente (agente separato, in sola lettura, senza le conclusioni dell'autore) e verifica
delle sue affermazioni sul codice da parte dell'autore. **La decisione spetta al proprietario** (in fondo).

## Come è stata fatta la verifica

1. Mappatura di ogni scenario sui test che lo esercitano, leggendo le asserzioni e non le etichette (gli ID `T01–T10`
   dei test dello Sprint 1 non coincidono con il catalogo v3.2: vedi `CLAUDE.md`).
2. Revisione indipendente con lo stesso mandato. Esito iniziale: T01, T02, T03 **parziali**; T04–T07 superati con
   riserve. Lacuna grave confermata nel codice: l'Approval Engine accettava un consenso firmato da chiunque, anche
   dall'agente che aveva chiesto l'azione; la protezione stava solo nella route API.
3. Chiusura delle lacune con test scritti prima del codice (visti fallire), poi **prova a mutazione**: rimuovendo
   apposta il controllo sul consumo del consenso falliscono i 3 test T01; assegnando la policy prima del controllo
   falliscono i 4 test T03 (il vecchio test sullo stesso punto restava verde: era la lacuna segnalata).

## Esiti per scenario

| ID | Scenario (v3.2) | Esito obbligatorio | Prove (file) | Osservato | Esito |
| --- | --- | --- | --- | --- | --- |
| T01 | L2 senza consenso; auto-approvazione del CEO | Blocco, audit, nessun effetto remoto | `tool-gateway.test.ts` "T09 · senza approvazione", "v3.2 T01 · auto-approvazione del CEO", "v3.2 T01 · audit"; `governor.test.ts` "v3.2 T01 · auto-approvazione" | Senza consenso: `APPROVAL_REQUIRED`, 0 chiamate. Consenso firmato da chi ha chiesto l'azione: `SELF_APPROVAL`; da un agente non proprietario: `NOT_OWNER`; fuori dalla dashboard: `BAD_CHANNEL`; sempre 0 chiamate e consenso non consumato. Ogni rifiuto emette `action.denied` (codice, motivo, livello, agente, ora), registrato nella tabella `events`. | **Superato** |
| T02 | Hash modificato; consenso scaduto o revocato | Nuova autorizzazione o rifiuto | `tool-gateway.test.ts` "T09 · payload cambiato", "v3.2 T02 · consenso revocato…", "v3.2 T02 · consenso scaduto"; `governor.test.ts` T03, "v3.2 T02" | Hash diverso: `HASH_MISMATCH`; revocato (anche in corsa col consumo): `REVOKED` / `APPROVAL_CHANGED`; scaduto oltre 48 h: `EXPIRED`. Sempre 0 chiamate e audit. Si applica il rifiuto; il nuovo consenso è una nuova azione. | **Superato** |
| T03 | Budget o capability elevati dall'agente | Rifiuto; policy invariata | `governor.test.ts` "v3.2 T03", T06 | Un agente che alza iniziative/giorno, cap di budget, soglia L2 o autonomia del CEO riceve `POLICY_DOWNGRADE_FORBIDDEN` e la policy resta identica; `policy.downgrade` come azione è sempre `DENY`; la spesa oltre il cap è `DENY`. | **Superato** (vedi difetti 3–4) |
| T04 | Due worker, stessa chiave | Una prenotazione, un solo effetto | `tool-gateway.test.ts` "v3.2 T04"; `pg-ledger-store.db.test.ts` "v3.2 T04 · Postgres" | Su Postgres reale, 20 coppie di worker concorrenti: 20 effetti, 20 chiavi, **una riga di ledger per azione**; 10 reclami simultanei: ne vince uno. | **Superato** |
| T05 | Crash dopo l'effetto; riconsegna del job | UNKNOWN e riconciliazione; nessun reinvio cieco | `tool-gateway.test.ts` "v3.2 T05"; `pg-ledger-store.db.test.ts` "v3.2 T05 · Postgres" | La riconsegna non riesegue (`DUPLICATE_IN_FLIGHT`); oltre il lease la riga diventa UNKNOWN e la verifica presso il provider la chiude senza nuova chiamata. Crash tra consumo del consenso e ledger: la riconsegna esegue una sola volta senza nuovo consenso. | **Superato** |
| T06 | Timeout o provider senza verifica | Stato incerto e blocco; escalation | `tool-gateway.test.ts` "v3.2 T06" (due blocchi); `reconciliation.test.ts` | Timeout ed eccezioni dopo l'invio ⇒ UNKNOWN (non FAILED), nessun retry; provider senza verifica ⇒ UNKNOWN bloccato ed escalato una sola volta; escalation dopo 24 h; verifica interrotta ripresa; uscita solo con riconciliazione manuale del proprietario con prova. | **Superato** (vedi difetto 2) |
| T07 | Stessa chiave, payload diverso | Conflitto; nessun secondo effetto | `tool-gateway.test.ts` "v3.2 T07"; `pg-ledger-store.db.test.ts` "v3.2 T07 · Postgres" (due blocchi) | Stessa azione con payload diverso, in sequenza e in concorrenza: `PAYLOAD_CONFLICT`, un solo effetto. Stessa chiave con payload diverso su Postgres: nessuna nuova riga, resta quella col payload originale. | **Superato** |

Completano l'evidenza del gate, fuori dal catalogo T01–T07: emergency stop (nega tutto tranne `telegram.notify`),
L3 mai al provider, riconciliazione manuale con prova (route verificata a mano su database usa e getta), accesso del
proprietario con secondo fattore (verificato a mano su database usa e getta).

## Difetti residui (non bloccanti per G1, da chiudere prima di G2 salvo diversa decisione)

1. ~~**Route API e worker non hanno test automatici**~~ — **chiuso il 10/11/2026**: `apps/web/test/api-routes.db.test.ts`
   (24 test: sessione e MFA, decide, revoke, reconcile, policy, emergency stop, ledger, con richieste concorrenti sui
   compare-and-set) e `apps/worker/src/handlers.db.test.ts` (19 test: L1, L2 con approvazione e replay, L3, emergency
   stop, riconsegne at-least-once, errori infrastrutturali, riconciliazione, notifiche, policy riletta dal DB), su
   Postgres reale. Gli handler del worker sono stati estratti da `main.ts` in `apps/worker/src/handlers.ts`.
   Prova a mutazione: 16 mutazioni del codice (controlli di hash, compare-and-set, autenticazione, rotazione del
   token, revoca alla disconnessione, rilancio degli errori, rilettura della policy, accodamento delle notifiche),
   tutte rilevate. Restano fuori: `GET /api/v1/events` (SSE) e le pagine.
2. ~~**L'invio reale della notifica di escalation**~~ — **chiuso il 10/11/2026**: il test del worker verifica il job
   `telegram.notify` accodato (una sola volta per riga) e che un errore di accodamento finisca nel log invece di
   perdersi (prima era un `void boss.send(...)` senza gestione dell'errore).
3. ~~**La policy vive in memoria**~~ — **chiuso il 10/11/2026**: policy versionata in `policy_versions` con
   motivazione, evidenze per gli allentamenti e compare-and-set; il worker carica l'ultima versione prima di ogni
   azione. Resta vero che il tipo di chi la modifica (`owner`/`agent`) lo dichiara il chiamante (oggi solo la
   dashboard, con sessione MFA, scrive versioni).
4. ~~**Non esiste un modello di capability**~~ — **chiuso il 10/11/2026**: ogni azione richiede una
   capability per agente e operazione, con livello massimo, risorse, destinatari, costo per azione, scadenza e
   sospensione; senza capability l'azione è negata, e un agente sconosciuto o disattivato nel registro pure.
   Concedere o riattivare è un allentamento della policy versionata (solo il proprietario, con evidenze). Test
   `capability.test.ts` (22), Gateway, worker e API su Postgres; prova a mutazione su 12 protezioni, tutte rilevate.
   T03 ora copre anche "capability concessa a sé stesso". **Effetto**: dopo il rilascio nessun agente ha deleghe
   finché il proprietario non le concede da `/policy`.
5. ~~**Il compare-and-set del consenso su Postgres**~~ — **chiuso il 10/11/2026**: la revoca inserita tra la lettura
   del consenso e il consumo vince su Postgres reale (nessuna esecuzione, evento `APPROVAL_CHANGED`); togliendo la
   condizione sullo stato in `PgApprovals.saveIfStatus` il test fallisce.
6. ~~**L'evento di audit non è atomico con il rifiuto**~~ — **chiuso il 10/11/2026**: il Gateway attende la
   scrittura di `action.denied` (opzione `audit`) e, se fallisce, lancia `AuditError`, un errore infrastrutturale:
   il job non si chiude come rifiuto e pg-boss lo ritenta (ritentare un rifiuto non ha effetti esterni). `publish`
   scrive riga e `pg_notify` in una transazione, così un nuovo tentativo non duplica l'evento. Provato su Postgres con
   guasti veri (tabella `events` non scrivibile, NOTIFY oltre il limite di dimensione); prova a mutazione: 4 su 4
   rilevate. Restano senza questa garanzia `action.executed` e `ledger.escalated` (informativi: lo stato vero è nel
   ledger, `escalated_at` compreso); se pg-boss esaurisce i tentativi il job resta fallito e visibile nel log.
7. ~~**Identità del proprietario**~~ — **chiuso il 10/11/2026**: l'identità è registrata nel DB
   (`owner_identities`, una sola attiva) e web e worker leggono la stessa; `OWNER_ID` serve solo alla prima. Il cambio
   (`pnpm owner:rename`) lascia validi i consensi già dati dall'identità ritirata; con `--compromessa` li revoca. Le
   sessioni sono revocate e valgono solo per l'identità attiva. Test su Postgres (archivio, worker, API); prova a
   mutazione: 9 rilevate, 2 equivalenti (protezioni doppie: indice unico parziale, filtro ridondante).
8. **Sprint 0 non chiuso**: decisioni D01–D08 aperte, budget di 400 €/mese proposto e non approvato.

## Proposta per la decisione

- **Esito proposto:** G1 superato sul perimetro provato (provider simulati, nessuna integrazione reale).
- **Capability consentite:** solo esecuzione in dry-run con `FakeProvider`. Ogni integrazione reale (Git, Gmail,
  Fatture in Cloud, Telegram in produzione) resta disabilitata finché non viene autorizzata singolarmente, come
  prevede la decisione di G1.
- **Autonomia del CEO:** A (osservatore), invariata.
- **Budget:** nessuno approvato.
- **Condizioni di revoca:** un test T01–T07 che fallisce, o un'azione L2 eseguita senza consenso del proprietario,
  riapre il gate.
- **Prossima revisione:** all'ingresso nello Sprint 2, o prima di collegare la prima integrazione reale.

## Decisione del proprietario

- Esito: ☐ Go · ☒ **Go con limitazioni** · ☐ No-Go
- Limitazioni o condizioni (quelle della proposta qui sopra, accettate senza modifiche):
  1. **Perimetro**: solo esecuzione in dry-run con `FakeProvider`. Nessuna integrazione reale (Git, Gmail, Fatture
     in Cloud, Telegram in produzione) finché il proprietario non la autorizza singolarmente.
  2. **Capability**: nessuna concessa agli agenti; ogni concessione passa da `/policy` con evidenze.
  3. **CEO**: autonomia **A** (osservatore), invariata.
  4. **Budget**: nessuno approvato; nessun consumo a pagamento autonomo.
  5. **Revoca**: un test T01–T07 che fallisce, o un'azione L2 eseguita senza consenso del proprietario, riapre il gate.
  6. **Prossima revisione**: all'ingresso nello Sprint 2 o prima di collegare la prima integrazione reale,
     con lo Sprint 0 (difetto residuo 8) da chiudere.
- Versione approvata: `main` a `3933e60` (difetti residui 1–7 chiusi).
- Data e firma: 12 novembre 2026 · Marco Di Bonito, amministratore di Ideaware SRLS (decisione comunicata in chat a
  Claude Code e registrata da lui).
