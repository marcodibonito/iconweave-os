# Puntata 67 — Prova sotto carico

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata c'è un comando, `pnpm load:test`, che crea un database usa e getta, ci spinge sopra centinaia di
azioni degli agenti, consegne doppie dello stesso lavoro, consensi decisi in corsa e un arresto di emergenza a metà, e
scrive un rapporto di capacità con le misure: tempi, code, connessioni, lock, memoria e CPU. Le regole che non si possono
piegare (un effetto per azione logica, un consumo per consenso, nessuna azione L2 senza consenso, nulla dopo l'arresto)
sono controlli che falliscono la prova; i tempi sono confrontati con soglie proposte, non approvate. Nessun servizio vero
viene chiamato e il database con i dati veri non viene mai toccato.

## Prompt ottimizzati

### Prompt 1 — Prova sotto carico e rapporto di capacità

Origine: scelta del proprietario del 2/12/2026, «Prova sotto carico»; baseline sezione 23 («Prova di capacità prima
dell'espansione»: latenza del worker, saturazione delle connessioni e della coda, briefing in contemporanea alle
operazioni ordinarie; rapporto di capacity planning), sezione 13 (consegna at-least-once, idempotenza), sezione 24
(kill switch), sezione 27 (T01, T05, T16), sezione 28 (G4 «replay senza duplicati, blocco del 100% dei casi L2 non
autorizzati nel test», G5 «kill switch») e roadmap, Sprint 6 «stress test».

> Il sistema è provato caso per caso, ma mai con tanto lavoro insieme. Serve una prova ripetibile che lo carichi sul serio
> e dica, con numeri, se le regole reggono e quanto è lento quando è pieno.
>
> 1. **Dove gira.**
>    - Comando `pnpm load:test` (nel worker, compilato come gli altri comandi): non legge il `.env`, vuole
>      `LOAD_TEST_DATABASE_URL` (un server PostgreSQL con il permesso di creare database), crea `iw_load_<16 hex>`, applica
>      tutte le migrazioni, lavora lì e lo cancella sempre alla fine, anche dopo un errore. Rifiuta un indirizzo che
>      punta a un database diverso da quello di servizio (`postgres`) e qualunque nome che non sia uno dei suoi.
>    - Solo fornitori finti (`FakeProvider`, Gmail, calendario, Telegram e modelli finti): nessuna rete, nessun segreto.
>    - Due profili, `piccolo` (pochi secondi, gira anche nella CI dentro `pnpm test:db`) e `pieno` (alcuni minuti, lo lancia
>      il proprietario), con parametri scritti nel codice: azioni, consegne doppie, concorrenza, durata.
> 2. **Scenari**, ognuno con le sue misure e i suoi controlli.
>    - **Consegne ripetute**: N azioni logiche, ognuna consegnata K volte in parallelo al Tool Gateway ⇒ esattamente N
>      chiamate al fornitore e N righe nel registro, nessun conflitto di chiave non spiegato.
>    - **L2 senza consenso**: per ogni operazione L2 del registro, senza consenso, con consenso di un payload diverso,
>      scaduto, revocato, rifiutato, già consumato o di un'altra azienda ⇒ il 100% negato, zero chiamate al fornitore.
>    - **Consensi in corsa**: M consensi approvati ed eseguiti due volte in contemporanea ⇒ un solo consumo e un solo
>      effetto ciascuno.
>    - **Arresto a metà**: durante il carico si attiva l'arresto di emergenza ⇒ dopo l'attivazione nessuna nuova chiamata
>      parte; le chiamate già in volo si contano e restano riconciliabili.
>    - **Coda e briefing insieme**: lavori pg-boss accodati a raffica mentre un briefing con il modello finto gira ⇒ tempo
>      dall'accodamento alla presa in carico e durata del briefing.
>    - **Database**: picco delle connessioni usate, attese sui lock e deadlock (da `pg_stat_activity`, `pg_locks`,
>      `pg_stat_database`), campionati durante la prova.
>    - **Processo**: picco della memoria, tempo di CPU, carico medio della macchina.
> 3. **Regole pure** in `packages/core/src/load-test-rules.ts`: percentili esatti (p50, p95, p99, massimo), esito per
>    scenario `passed|failed` sui controlli di correttezza e `within|over` sulle soglie dei tempi, soglie proposte in
>    `PROPOSED_LOAD_THRESHOLDS` mai presentate come approvate; un controllo fallito rende la prova non riuscita, una soglia
>    superata no.
> 4. **Rapporto di capacità**: un file JSON e uno in Markdown in italiano (cartella scelta con `--output`, predefinita
>    `docs/capacita/`): data, versione del codice, profilo, macchina (CPU, memoria, sistema), per scenario misure,
>    controlli e soglie, poi concorrenza sostenibile osservata e condizioni per ripetere la prova. Mai l'indirizzo del
>    database con la password, mai segreti; uscita del comando 0 solo se tutti i controlli passano.
> 5. **Gate**: nessuna evidenza nuova calcolata dal sistema, perché la prova gira fuori dal database vero; nei moduli dei
>    verbali G4 e G5 le attestazioni «L2 non autorizzati bloccati» e «kill switch in volo» citano il comando e il
>    rapporto.

## Scaletta

- **0:00 – 1:00** Provato caso per caso, mai tutto insieme: perché serve una prova sotto carico.
- **1:00 – 2:30** Dove gira: un database usa e getta, solo fornitori finti, mai il `.env`, mai i dati veri.
- **2:30 – 4:30** Le regole che non si piegano: consegne ripetute, L2 senza consenso in otto varianti, consensi in corsa.
- **4:30 – 6:00** L'arresto a metà: chiamate appese, esiti incerti, riconciliazione con prova.
- **6:00 – 7:30** Coda e briefing insieme, connessioni, lock e memoria.
- **7:30 – 9:00** Controlli e soglie: che cosa fa fallire la prova e che cosa è solo un avviso proposto.
- **9:00 – 10:00** Il rapporto di capacità, i gate G4 e G5, e il profilo pieno ancora da lanciare.

## Testo completo

Fin qui ogni regola del sistema ha la sua prova: un consenso scaduto non si usa, un'azione incerta blocca i tentativi,
l'arresto di emergenza nega tutto. Ma ogni prova guarda un caso alla volta. La baseline, nella sezione sulla capacità,
chiede un'altra cosa: caricare il sistema sul serio e misurare. Oggi costruiamo quella prova.

Il primo punto è dove gira. Un carico vero sul database vero sarebbe un rischio, e non lo facciamo. Il comando `pnpm
load:test` non legge nemmeno il file `.env`: vuole un indirizzo che punti al database di servizio di PostgreSQL, e se
punta a un altro database rifiuta. Da lì crea un database usa e getta con un nome casuale, applica tutte le migrazioni,
lavora e alla fine lo cancella, anche se la prova si rompe o se premi Ctrl-C. I fornitori sono tutti finti: calendario,
Gmail, Telegram, modelli. Nessuna rete, nessun segreto.

Poi le regole che non si piegano. Primo scenario: consegne ripetute. pg-boss consegna almeno una volta, quindi lo stesso
lavoro può arrivare due, tre, quattro volte. Prendiamo venti azioni e le consegniamo quattro volte ciascuna, in
parallelo, da due Tool Gateway con connessioni diverse. Il risultato atteso è uno solo: venti chiamate al fornitore,
venti righe nel registro, nessun effetto doppio. Secondo scenario: le azioni L2 senza consenso. Per ognuna delle sei
operazioni L2 proviamo otto strade sbagliate: nessun consenso, consenso ancora in attesa, payload diverso, scaduto,
revocato, rifiutato, già consumato, di un'altra azienda. Deve fermarle tutte, e il fornitore non deve vedere niente.
Terzo: consensi in corsa. Ogni email approvata viene eseguita due volte nello stesso istante; deve partire una volta e il
consenso deve essere consumato una volta.

Il quarto scenario è il più delicato: l'arresto di emergenza nel mezzo del carico. Alcune chiamate del fornitore finto
restano appese oltre il tempo massimo, con l'effetto già avvenuto, come succede davvero quando la rete cade dopo l'invio.
Attiviamo l'arresto. Da quel momento ogni azione nuova è negata, nessuna chiamata nuova parte, e quelle rimaste in volo
diventano esiti incerti che si chiudono solo con la riconciliazione e la prova. È la prova T16 della baseline, sotto
carico.

Il quinto scenario guarda i tempi: centinaia di lavori accodati a raffica mentre il CEO prepara il briefing con il
modello finto, perché la baseline chiede proprio di provare il briefing insieme alle operazioni ordinarie. Misuriamo
quanto passa tra l'accodamento e la presa in carico, e quanto dura il briefing. Intanto un campionatore guarda il
database ogni quarto di secondo, cioè connessioni usate, attese sui lock e deadlock, e il processo, cioè memoria e CPU.

Qui c'è la distinzione più importante della puntata. I controlli di correttezza sono legge: se uno fallisce, la prova
fallisce e il comando esce con errore. I tempi invece si confrontano con soglie proposte, scritte nel codice come
proposte e mai come approvate: superarne una è un avviso, non un fallimento. Le soglie le approva il proprietario,
guardando i numeri.

Alla fine il comando scrive il rapporto di capacità in due forme, JSON e Markdown in italiano, nella cartella
`docs/capacita`: la macchina, la versione del codice, ogni scenario con le misure, i controlli e le soglie, la
concorrenza sostenibile osservata e quando ripetere la prova. L'indirizzo del database compare con la password
mascherata. Nei verbali dei gate G4 e G5, le attestazioni sul blocco delle azioni L2 e sull'arresto in volo ora citano
questo comando e questo rapporto.

Il profilo piccolo dura sei secondi e gira in ogni CI: trentanove controlli su trentanove. Il profilo pieno dura qualche
minuto e non l'ho lanciato io: lo lancia il proprietario sulla sua macchina, ed è il suo rapporto a dire quanto regge il
sistema.
