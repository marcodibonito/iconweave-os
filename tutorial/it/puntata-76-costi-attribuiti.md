# Puntata 76 — Ogni costo ha un padrone

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata ogni chiamata a un modello sa, dal momento in cui parte, a quale rapporto o a quale riga di un
confronto appartiene, anche se il worker cade a metà. Il sistema misura le chiamate senza padrone con una nuova evidenza
dei gate, «Costi attribuiti», che prende il posto dell'approssimazione usata finora per la condizione di stop «Costi non
attribuibili» del dossier del Go/No-Go.

## Prompt ottimizzati

### Prompt 1 — Collegare la chiamata al rapporto quando parte, e contare quelle senza padrone

Origine: approssimazione dichiarata nella puntata 74 (condizione di stop «Costi non attribuibili» legata a
`COSTS_MEASURED`, «da confermare»); baseline sezione 31 (condizioni di stop iniziale), sezione 26 (costo per compito) e
sezione 28 (G2 e G4, costi misurati); scelta del proprietario del 9/12/2026, «Costi attribuiti».

> Oggi una riga di `model_calls` si lega al suo rapporto solo alla fine, con `agent_reports.model_call_ids` scritto da
> `finishAgentReport`. Se la porta d'ingresso lancia (`runner.ts`: `modelCallIds: []`) o il worker cade
> (`WORKER_STOPPED`, `WORKER_LOST`, `LEASE_EXPIRED`), la chiamata resta senza rapporto, con il suo costo o la sua
> prenotazione: un costo che nessuna pagina attribuisce. I confronti invece hanno già `comparison_item_id`.
>
> 1. **Collegamento alla nascita.** Migrazione nuova: `model_calls.agent_report_id` con chiave esterna composta
>    `(organization_id, agent_report_id)` verso `agent_reports`, scritto dal `ModelGateway` nella stessa transazione breve
>    della riga `started` (il chiamante passa il rapporto; nessuna chiamata in più). Il guardiano: immutabile, mai
>    insieme a `comparison_item_id`, rapporto della stessa azienda con lo stesso agente e compito. Le righe di prima si
>    riempiono nella migrazione dalle sole `model_call_ids` già salvate (nessuna deduzione da orari o compiti); le altre
>    restano senza collegamento e lo si dice.
> 2. **Chiusure coerenti.** Chiudendo un rapporto (esito normale, eccezione, `WORKER_STOPPED`, `WORKER_LOST`,
>    `LEASE_EXPIRED`, `QUEUE_EXPIRED`) `model_call_ids` si riempie dalle chiamate con quel `agent_report_id`, nella stessa
>    transazione, così il costo degli agenti e il consuntivo contano anche le chiamate dei rapporti interrotti. Mai una
>    nuova chiamata né un secondo tentativo.
> 3. **Evidenza del sistema `COSTS_ATTRIBUTED`** in G2 e in G4, accanto a `COSTS_MEASURED`: chiamate non `denied` degli
>    ultimi `GATE_COST_ATTRIBUTION_DAYS` = 30 giorni (proposto) senza rapporto né riga di confronto; zero chiamate ⇒ non
>    valutabile, almeno una senza padrone ⇒ non soddisfatta `UNATTRIBUTED_CALLS`, altrimenti soddisfatta; solo
>    conteggi (per rapporto, per confronto, senza padrone, di queste con costo o prenotazione). La condizione di stop
>    «Costi non attribuibili» si lega a `COSTS_ATTRIBUTED`; la voce «Costi misurati e limitati» resta su
>    `COSTS_MEASURED`. I verbali firmati restano leggibili; un codice nuovo non è un'evidenza «cambiata».
> 4. **Interfaccia.** Nel registro delle chiamate (`/impostazioni/modelli/chiamate`) colonna «Attribuita a» (rapporto
>    con il rimando, confronto con il rimando, «Nessuno» evidenziato) e filtro `?attribuzione=report|comparison|none` con
>    la regola comune degli elenchi; la scheda della chiamata lo ripete; l'evidenza rimanda all'elenco filtrato. Demo in
>    `/anteprima-stile`, provata a 375 px.
> 5. **Prove**: guardiano e riempimento della migrazione su PostgreSQL reale, chiamata collegata anche quando il
>    fornitore finto lancia o il worker si ferma a metà, evidenza con i quattro esiti, nessuna parola di verdetto nei
>    testi. Nessun modello vero, nessun servizio esterno.

## Scaletta

- **0:00 – 1:30** Una domanda del Go/No-Go: «ci sono costi che non sappiamo a chi attribuire?».
- **1:30 – 3:30** Dove si perdeva il collegamento: alla fine del rapporto, quando il rapporto ci arriva.
- **3:30 – 5:30** Il collegamento alla nascita: una colonna, due trigger, la regola nel database.
- **5:30 – 7:00** Il passato senza indovinare: solo gli elenchi già salvati.
- **7:00 – 8:30** L'evidenza «Costi attribuiti» in G2 e G4, e la condizione di stop che ora misura davvero.
- **8:30 – 10:00** Il registro delle chiamate con «Attribuita a», e le prove: fornitore che lancia, worker fermato a metà.

## Testo completo

Nella puntata 74 abbiamo costruito il dossier del Go/No-Go. Tra le condizioni di stop della baseline ce n'è una che dice
soltanto: «Costi non attribuibili». Allora l'avevamo legata all'evidenza «Costi misurati», cioè: c'è un tetto di spesa e
almeno una chiamata ha un costo. E l'avevamo scritto chiaramente: è un'approssimazione, da confermare. Misurare un costo
non vuol dire sapere a chi appartiene. Oggi chiudiamo quel conto.

Partiamo da come funzionava. Quando un agente scrive un rapporto, il worker chiama il modello passando dalla porta dei
modelli. La porta scrive una riga nel registro delle chiamate, con la prenotazione sul tetto di spesa, e poi, finita la
chiamata, il costo addebitato. Ma il legame tra la chiamata e il rapporto nasceva solo alla fine: quando il rapporto si
chiudeva, salvava l'elenco delle sue chiamate. E se il rapporto alla fine non ci arrivava? Se la porta lanciava un errore
imprevisto, il runner chiudeva il rapporto con un elenco vuoto. Se il worker veniva fermato, o spariva, il rapporto si
chiudeva come interrotto, senza elenco. In tutti questi casi la chiamata restava lì, con il suo costo o la sua
prenotazione, senza nessuno a cui appartenere. Un costo vero che nessuna pagina mostrava. È esattamente quello che la
condizione di stop vuole scoprire.

La correzione sposta il legame all'inizio. La riga della chiamata ha ora una colonna, il rapporto a cui appartiene,
scritta dalla porta dei modelli nella stessa transazione breve in cui nasce la riga, insieme alla prenotazione. Il runner
dei rapporti passa sempre il suo rapporto; chi chiama la porta deve dirlo in modo esplicito, e una chiamata fuori dai
rapporti diventa, onestamente, «senza padrone». Il database fa rispettare la regola con un guardiano: il rapporto deve
essere della stessa azienda, in corso, dello stesso agente e dello stesso compito, e il collegamento non cambia mai. Una
chiamata non può appartenere insieme a un rapporto e a una riga di un confronto tra modelli, che hanno già il loro
collegamento.

Poi c'è la chiusura. Un secondo trigger, ogni volta che un rapporto passa da in coda o in corso a finito, non riuscito o
negato, aggiunge al suo elenco le chiamate collegate che mancano. Non importa quale strada chiude il rapporto: l'esito
normale, l'eccezione del runner, l'arresto ordinato del worker, il worker perso, il lease scaduto. Il trigger legge
soltanto: non fa nessuna chiamata nuova e nessun secondo tentativo. Così le pagine del costo degli agenti e del
consuntivo, che leggono quell'elenco, contano anche i rapporti interrotti.

E le chiamate già fatte? La migrazione le collega, ma senza indovinare. Usa solo gli elenchi che i rapporti avevano già
salvato, con lo stesso agente e lo stesso compito. Se una chiamata compare in due rapporti, non la collega a nessuno. Non
deduciamo niente da orari vicini o da compiti simili: un collegamento indovinato sarebbe peggio di nessun collegamento.
Le chiamate dei rapporti interrotti prima di oggi restano senza padrone, e lo diciamo.

Adesso possiamo misurare. Nei gate G2 e G4, accanto a «Costi misurati», nasce una nuova evidenza del sistema: «Costi
attribuiti». Guarda le chiamate degli ultimi trenta giorni, un valore proposto e non ancora approvato, escluse quelle
negate prima di partire. Se non ce ne sono, non è valutabile. Se ce n'è anche una sola senza rapporto né confronto, non è
soddisfatta, con il conteggio e quante di queste hanno un costo o una prenotazione. I trenta giorni servono anche al
passato: le vecchie chiamate senza padrone escono dalla finestra da sole, senza riscrivere dati. La condizione di stop
«Costi non attribuibili» del dossier usa ora questa evidenza, non più l'approssimazione. E i verbali già firmati? Restano
leggibili: un codice nuovo che il verbale non aveva visto è detto come «evidenza aggiunta dopo il verbale», non come un
cambiamento.

Infine l'interfaccia. Il registro delle chiamate ha una colonna «Attribuita a»: il rapporto con il suo rimando, il
confronto con il suo, oppure «Nessuno», evidenziato. Un filtro mostra solo quelle senza padrone, ed è lì che porta
l'evidenza del gate. Sul telefono la tabella diventa a schede. Le prove lo verificano su PostgreSQL reale: il fornitore
finto che lancia, la porta che lancia dopo aver scritto la riga, il worker fermato a metà chiamata. In tutti i casi la
chiamata ha il suo rapporto. Ogni costo, adesso, ha un padrone.
