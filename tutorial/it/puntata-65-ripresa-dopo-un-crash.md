# Puntata 65 — Ripresa dopo un crash

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata un lavoro interrotto da un riavvio del worker non resta appeso per minuti: si chiude subito
come «interrotto», con il motivo. Il proprietario lo trova in una vista «Lavoro interrotto» che dice chi lo riprende,
quale effetto potrebbe essere già avvenuto e che cosa fare, e lo richiede con un clic. I modelli locali, più lenti,
hanno tempi propri. E una prova automatica dimostra che l'arresto di emergenza scattato durante una chiamata remota non
fa partire nulla di nuovo e lascia la chiamata in volo da riconciliare.

## Prompt ottimizzati

### Prompt 1 — Lavoro interrotto, ripresa e arresto durante una chiamata

Origine: problema osservato sul vero il 30/11/2026 (le proposte del CEO interrotte dal riavvio del worker dopo una
migrazione, chiuse solo dopo otto minuti come `LEASE_EXPIRED`); baseline sezione 7 («ogni task interrotto deve indicare
chi lo prende in carico, quale effetto potrebbe essere già avvenuto»), sezione 27 (T05, T12, T16), sezione 28 (gate G1
e G5); scelta del proprietario del 30/11/2026: «Sì, ripresa».

> Il proprietario non vuole più scoprire per caso un lavoro rimasto a metà: un'interruzione si vede subito, si spiega in
> parole e si riprende solo con una sua richiesta. Nessuna ripresa automatica di un effetto esterno: le regole 4 e 7
> restano come sono.
>
> 1. **Istanze del worker** (migrazione 0063).
>    - Tabella `worker_instances`: identificativo casuale per avvio, ora d'avvio, ultimo battito (ogni 15 secondi),
>      ora di arresto ordinato, versione del codice. Sola aggiunta per le righe, aggiornamento solo del battito e
>      dell'arresto.
>    - Le esecuzioni prese in carico (rapporti degli agenti, confronti, backup, importazioni, letture della posta,
>      sincronizzazioni del calendario) registrano l'istanza che le ha prese.
> 2. **Chiusura immediata.**
>    - All'arresto ordinato (`SIGTERM`, `SIGINT`) il worker segna la sua istanza come ferma e chiude come `failed` con il
>      codice `WORKER_STOPPED` le esecuzioni che aveva in corso, nella stessa transazione.
>    - All'avvio e a ogni giro di controllo, le esecuzioni di un'istanza senza battito da oltre 60 secondi (crash) si
>      chiudono con `WORKER_LOST`. Il lease resta come ultima rete di sicurezza.
>    - Una chiamata a un modello rimasta aperta resta registrata come avviata, con la prenotazione del tetto di spesa:
>      non si finge che sia gratis.
>    - Le azioni esterne (registro delle azioni) non cambiano strada: un esito incerto resta `UNKNOWN` e si riconcilia
>      con la prova, mai rieseguito.
> 3. **Tempi per strada.** Regole pure in core: timeout della chiamata e lease del rapporto per strada del modello
>    (LM Studio più lungo delle API in rete), sempre con il lease più lungo del timeout; il preflight li dice.
> 4. **Vista «Lavoro interrotto».**
>    - API `GET /interrupted-work` (pagine, filtri per tipo e stato): per ogni esecuzione interrotta negli ultimi 30
>      giorni tipo, soggetto, quando e perché, chi la riprende (il proprietario, oppure il giro automatico per le
>      pianificate), l'effetto possibile in parole (nessuno per le letture, costo del modello forse addebitato, effetto
>      esterno incerto da riconciliare con il rimando alla scheda del registro) e se è già stata ripresa.
>    - «Chiedi di nuovo» per un rapporto interrotto: un rapporto nuovo con lo stesso compito e lo stesso soggetto, sulla
>      strada di sempre (preflight, tetto di spesa); mai un secondo tentativo automatico.
>    - Interfaccia: tredicesima scheda di Impostazioni «Ripresa», rimando dal registro e dalle schede dei rapporti; riga in
>      «Da guardare» della Home per il lavoro interrotto non ancora ripreso; demo in `/anteprima-stile`, anche a 375 px.
> 5. **Gate.** Nel G1 «Ripresa dopo crash» diventa un'evidenza del sistema: nessun lavoro interrotto senza esito da oltre
>    24 ore negli ultimi 30 giorni (non valutabile senza interruzioni). Il «kill switch durante una chiamata remota» del
>    G5 resta un'attestazione, con il rimando alla prova automatica.
> 6. **Prove.**
>    - T05 e T12: worker fermato a metà di un rapporto, di un backup e di un'importazione ⇒ chiusura immediata, nessuna
>      nuova chiamata, prenotazione della spesa conservata; istanza senza battito ⇒ `WORKER_LOST`; due worker che si
>      contendono la stessa esecuzione ⇒ un solo esito.
>    - T16: arresto di emergenza attivato mentre il fornitore finto tiene aperta una chiamata ⇒ nessuna nuova azione
>      parte, la chiamata in volo chiude con il suo esito vero o resta `UNKNOWN` da riconciliare, mai rieseguita.
>    - «Chiedi di nuovo»: nuovo rapporto, il vecchio resta com'è.

## Scaletta

- **0:00 – 1:00** Il caso vero: le proposte del CEO ferme otto minuti dopo un riavvio del worker.
- **1:00 – 3:00** Le istanze del worker: un'identità per avvio, il battito ogni 15 secondi, l'arresto ordinato che chiude
  subito il proprio lavoro, il worker perso dopo 60 secondi di silenzio.
- **3:00 – 4:30** Cosa non si fa: nessuna nuova chiamata, la spesa prenotata resta, le azioni esterne restano incerte fino
  alla prova.
- **4:30 – 5:30** I tempi per strada: LM Studio più paziente delle API in rete.
- **5:30 – 8:00** La scheda «Ripresa»: perché, chi riprende, quale effetto può esserci stato, «Chiedi di nuovo».
- **8:00 – 10:00** Il gate G1 misura la ripresa, la prova T16 dell'arresto durante una chiamata, e una tabella che non
  scorre di lato.

## Testo completo

Stamattina è successo sul serio. Il proprietario chiede le proposte al CEO, il worker prende il lavoro e chiama il
modello locale; un minuto dopo il worker si riavvia per una migrazione. Il rapporto resta «in preparazione» per otto
minuti, finché il controllo periodico non si accorge che il tempo è scaduto. Nessun danno, ma una brutta sensazione: un
lavoro fermo che nessuno vede. La baseline lo dice chiaro: ogni lavoro interrotto deve dire chi lo riprende e quale effetto
potrebbe essere già avvenuto.

La soluzione parte da un'idea semplice: il worker deve avere un'identità. A ogni avvio si registra con un identificativo
casuale e ogni quindici secondi dà un battito. Ogni lavoro che prende in carico porta scritta quell'identità. Quando il
worker si ferma in modo ordinato, prima di spegnere la coda chiude come «interrotto dal riavvio» tutto ciò che aveva in
mano. Se invece cade di colpo, il primo controllo che vede un'istanza muta da più di un minuto chiude il suo lavoro come
«perso». Il vecchio lease resta come ultima rete.

Altrettanto importante è ciò che non si fa. Nessuna nuova chiamata partirà da sola: un secondo tentativo sarebbe una
seconda spesa. La chiamata al modello rimasta aperta resta nel registro con la sua prenotazione sul tetto di spesa, perché
non sappiamo se il fornitore l'ha addebitata. E le azioni esterne non cambiano strada: un esito incerto resta incerto, e si
chiude con la verifica o con la prova, mai rieseguendo.

Poi i tempi. Un modello locale su un Mac è più lento di un'API in rete, quindi ogni strada ha il suo timeout e il suo lease:
due minuti in rete, dieci minuti per LM Studio, con un lease sempre più lungo del doppio del timeout. La verifica prima di
chiedere un rapporto lo dice in parole.

In Impostazioni arriva la tredicesima scheda, «Ripresa». Per ogni lavoro interrotto dice quando e perché, chi lo riprende,
il proprietario o la prossima esecuzione pianificata, e che effetto potrebbe esserci stato: nessuno per una lettura, un
possibile costo per una chiamata al modello, un possibile effetto esterno da riconciliare. Per un rapporto c'è «Chiedi di
nuovo»: crea un rapporto nuovo, con lo stesso compito e lo stesso soggetto, e il vecchio resta com'è. Due clic in corsa
producono una sola ripresa.

Infine i gate. Nel G1 la ripresa dopo un crash non è più una casella da attestare: il sistema controlla che negli ultimi
trenta giorni nessun lavoro interrotto sia rimasto aperto più di un giorno. E una prova automatica, la T16, attiva l'arresto
di emergenza mentre una chiamata è in volo: la chiamata chiude con il suo esito vero, e la successiva viene negata senza
nemmeno uscire in rete. Un'ultima nota dal browser: la tabella del lavoro interrotto, a mille pixel, scorreva di lato;
adesso passa alle schede prima, come quella dei compiti.
