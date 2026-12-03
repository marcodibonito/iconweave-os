# Puntata 72 — L'elenco delle azioni paginato nel database

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata la pagina Impostazioni › Azioni non legge più tutto l'audit dell'azienda per mostrare cinquanta
righe: il database filtra, ordina, conta e restituisce solo la pagina, e la composizione completa dello stato in
TypeScript si fa sulle sole righe mostrate. Lo stato calcolato dal database è provato uguale, caso per caso, a quello di
`composeAction`, che resta l'unica fonte delle regole. Un indice per tipo di evento rende veloci anche le letture
dell'arresto di emergenza usate dal gate G5.

## Prompt ottimizzati

### Prompt 1 — Filtri, ordine e pagine delle azioni logiche nel database

Origine: punti aperti scritti in CLAUDE.md nella puntata 70 («indice `audit_events (organization_id, kind,
created_at)` per le attivazioni dell'arresto e paginazione nel database dell'elenco Azioni a volumi più alti»); puntata
61 (azioni logiche, `composeAction` unica regola per elenco e scheda); baseline sezioni 15 (`GET /api/v1/actions`) e 23
(capacità); scelta del proprietario del 3/12/2026, «Elenco Azioni paginato nel DB».

> Oggi `GET /actions` legge in una istruzione tutte le azioni logiche dell'azienda con tutti i loro eventi, poi in
> TypeScript compone lo stato di ognuna, filtra, ordina e taglia la pagina: 57 ms su 180000 eventi, e cresce con
> l'audit.
>
> 1. **Stato nel database, uguale a quello del codice.** Una espressione SQL (funzione `stable` o CTE in
>    `packages/database/src/logical-actions.ts`, oppure una vista nella migrazione 0066) calcola per ogni azione logica
>    gli stessi campi su cui filtrano e ordinano elenco e API: stato chiuso `ACTION_STATES`, operazione, agente, livello,
>    lettura o effetto, giorno d'inizio a Roma, inizio e ultimo evento. `composeAction` in
>    `packages/contracts/src/actions.ts` resta l'unica fonte delle regole e si applica ancora alle righe della pagina; una
>    prova su PostgreSQL reale costruisce ogni combinazione di fatti che `composeAction` distingue (quelle delle prove
>    esistenti e altre generate: nessun evento, solo decisione, consenso in ogni stato, riga del registro in ogni stato,
>    chiusura a mano, esiti senza riga, operazione non più nel registro) e controlla che lo stato del database sia
>    identico. Se un caso non si può esprimere in SQL in modo identico, il database restringe soltanto (filtri sui fatti
>    certi) e il resto lo decide `composeAction`, e il resoconto dice quale.
> 2. **Pagina nel database**: filtri `state`, `operation`, `agent`, `level`, `effect`, `from`, `to` in SQL; ordine
>    uguale a `compareActions` (incerte in cima, poi dalla più recente, poi l'identificativo); `limit`/`offset` e
>    totale (`count(*) over ()` o una seconda lettura nella stessa transazione `repeatable read, read only`). La regola
>    comune degli elenchi non cambia (25, 50, 100, «tutti» fino a 1000). Risposte dell'API identiche a prima, campo per
>    campo: una prova confronta il vecchio percorso e il nuovo sugli stessi dati.
> 3. **Migrazione 0066** (nessuna tabella nuova): indice `audit_events (organization_id, kind, created_at)`; serve alle
>    letture per tipo (attivazioni e rilasci dell'arresto nei gate, decisioni e risultati per azione). Senza
>    `concurrently`, istantaneo con i volumi di oggi.
> 4. **Misure** su un database usa e getta con il volume della puntata 70 (200000 eventi d'audit, 50000 righe del
>    registro): `GET /actions` prima e dopo, prima pagina, pagina 100, filtro per stato, e la lettura G5; tempi nel
>    resoconto.
> 5. **Prove**: equivalenza dello stato, equivalenza delle risposte, filtri e ordine, totale con e senza filtri, altra
>    azienda mai visibile, l'indice usato dal piano; la prova sotto carico rifatta. Nessuna regola di dominio cambia.

## Scaletta

- **0:00 – 1:00** Il punto aperto della puntata 70 e un numero che non diceva tutta la verità.
- **1:00 – 3:00** Prima la rete di sicurezza: la prova che confronta il percorso vecchio e quello nuovo.
- **3:00 – 5:30** Lo stato in SQL ramo per ramo, millesimi e `now` compresi, con `composeAction` che resta la fonte.
- **5:30 – 7:00** La sorpresa delle misure: un'espressione regolare da dieci secondi.
- **7:00 – 8:30** L'indice per tipo di evento e le letture dell'arresto.
- **8:30 – 10:00** Le misure finali e che cosa resta aperto.

## Testo completo

Nella puntata 70 avevamo scritto: l'elenco delle azioni legge tutto l'audit dell'azienda, cinquantasette millisecondi su
centottantamila eventi, a volumi più alti servirà la paginazione nel database. Oggi la facciamo, e scopriamo che quel
numero raccontava solo metà della storia.

Il rischio di questo lavoro è chiaro. Lo stato di un'azione logica, cioè negata, in attesa di consenso, eseguita,
incerta, chiusa a mano, lo decide una sola funzione, `composeAction`. Se il database deve filtrare e ordinare per stato,
deve calcolarlo anche lui, e due copie della stessa regola prima o poi divergono. Allora prima di toccare il codice
abbiamo scritto la rete di sicurezza: una prova che carica circa seicentottanta azioni in tutte le combinazioni che
`composeAction` distingue, e controlla che lo stato calcolato dal database sia identico, una per una. Poi confronta le
risposte dell'API con quelle del percorso di prima, campo per campo.

Lo stato in SQL ripete la funzione ramo per ramo, nello stesso ordine. I dettagli contano: JavaScript confronta gli
istanti al millesimo, PostgreSQL al microsecondo, quindi tronchiamo. La scadenza di un consenso si misura con l'ora
dell'API, passata come parametro, non con l'orologio del database. E l'ordine degli identificativi usa la collazione
binaria, la stessa del confronto tra stringhe di JavaScript. Abbiamo provato a togliere ognuna di queste cose: la prova
fallisce ogni volta. `composeAction` resta la fonte: lo stato mostrato in pagina lo calcola ancora lei, sulle sole righe
della pagina.

Poi le misure, e la sorpresa. Su un database con duecentomila eventi l'elenco di prima non impiegava cinquantasette
millisecondi: impiegava undici secondi. I cinquantasette misuravano solo il raggruppamento. Il colpevole era un filtro
innocuo, un'espressione regolare che controlla la forma degli identificativi: con una ripetizione fino a duecento
caratteri, il motore di PostgreSQL ci mette decine di microsecondi a stringa, e su duecentomila righe fa dieci secondi.
L'abbiamo sostituita con un controllo di lunghezza e una classe di caratteri: stesso insieme di stringhe, ricavato dalla
stessa regola, e una prova se la regola cambia forma.

Infine la migrazione 0066 aggiunge un indice sull'audit per tipo di evento. L'elenco delle azioni non ne ha bisogno,
perché deve comunque riassumere tutto, ma le letture del gate G5 sì: trovare le attivazioni dell'arresto passa da dieci
millisecondi a tre centesimi.

Il risultato: l'elenco scende da undici secondi a meno di quattrocento millisecondi, con le stesse risposte di prima. E
resta un punto aperto, detto chiaramente: la pagina riassume ancora tutto l'audit dell'azienda. Per scendere ancora
servirebbe un riepilogo salvato per ogni azione, aggiornato dai trigger, ed è una scelta che spetta al proprietario.
