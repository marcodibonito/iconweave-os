# Puntata 89 — L'organigramma degli agenti

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario apre una pagina sola e vede i cinque agenti come una squadra: il CEO in cima, i
quattro reparti sotto. Per ognuno vede i compiti aperti e quelli bloccati, i sotto-compiti, i messaggi che aspettano una
risposta, la spesa del mese rispetto al suo tetto, il modello assegnato, la delega che lo copre e l'ultima attività.
La pagina legge e basta: non cambia nulla, non chiama nessun modello e non aggiunge tabelle.

## Prompt ottimizzati

### Prompt 1 — La squadra in una pagina

Origine: scelta del proprietario del 14/12/2026 («Organigramma degli agenti», verso un'autonomia simile a Paperclip);
baseline sezioni 6 (gradi di autonomia), 8 (il CEO coordina i reparti) e 26 (metriche); puntate 20 (modelli per agente),
62 (compiti e battito), 80 (deleghe), 85, 86 (tetto per agente), 87 (conversazione) e 88 (sotto-compiti); regole 1, 9 e 11.

> Le ultime puntate hanno dato agli agenti compiti, battito, sotto-compiti, conversazione, tetti di spesa e deleghe, ma
> ogni cosa sta in una pagina diversa. Aggiungi una vista d'insieme della squadra, in sola lettura.
>
> 1. **Lettura unica**: una funzione nel pacchetto del database legge, in una transazione `repeatable read, read only` e
>    con poche letture aggregate, per ogni agente del registro (`ceo`, `cfo`, `cmo`, `cto`, `rnd`): stato dell'agente,
>    modello assegnato e riserva, compiti per stato, compiti bloccati, sotto-compiti (come figlio e, per il CEO, come
>    padre), messaggi del proprietario in attesa di risposta, proposte del CEO da accettare, spesa del mese di Roma
>    (addebitato e prenotato) con il tetto dell'agente e quello generale, delega attiva che lo copre, ultimo rapporto e
>    ultimo aggiornamento di compito con il loro esito, salti recenti del battito per motivo. Solo conteggi, codici, date
>    e somme; nessun testo del modello, nessun nome di cliente. I numeri devono coincidere con quelli delle pagine che
>    già esistono, quindi riusa le loro funzioni dove c'è.
> 2. **Relazioni**: il CEO coordina, i reparti eseguono; i legami tra gli agenti si ricavano dai sotto-compiti aperti
>    (padre del CEO, figlio di un reparto) e dalle deleghe, mai inventati.
> 3. **Segnali**: per ogni agente, in un insieme chiuso di codici, che cosa chiede attenzione (fermo per il tetto, vicino
>    al tetto, senza modello, compiti bloccati, messaggi in attesa da oltre 24 ore, proposte da decidere, battito che
>    salta, delega sospesa o scaduta). Regola pura, nessuna parola di giudizio sulla bravura dell'agente.
> 4. **API**: `GET /agents/overview` sotto la sessione del proprietario, azienda dalla sessione, schemi Zod nei contratti.
> 5. **Interfaccia**: pagina `/squadra` (voce nel gruppo Giornata): il CEO in cima e i quattro reparti sotto, una scheda
>    per agente con i numeri, i segnali in parole e i rimandi alle pagine vere con i filtri (compiti dell'agente, in
>    attesa, bloccati, spesa, modello, deleghe); le linee tra il CEO e i reparti con il numero dei sotto-compiti aperti;
>    a 375 px le schede in colonna; aggiornamento in tempo reale con gli argomenti già esistenti; demo in
>    `/anteprima-stile`.
> 6. **Prove**: regola dei segnali, lettura su PostgreSQL reale (altra azienda esclusa, numeri uguali a quelli delle
>    pagine esistenti), API, interfaccia; la pagina non scrive nulla.

## Scaletta

- **0:00 – 1:30** Il problema: tutto quello che serve per seguire gli agenti c'è, ma in dieci pagine diverse.
- **1:30 – 3:00** Una lettura sola: stessi numeri delle altre pagine, perché vengono dalle stesse funzioni.
- **3:00 – 4:30** Che cosa si vede di ogni agente, e che cosa non si vede mai: testi, titoli, nomi.
- **4:30 – 6:00** I legami tra il CEO e i reparti: sotto-compiti aperti e deleghe, mai inventati.
- **6:00 – 7:30** I segnali: un elenco chiuso di fatti, ognuno con il suo rimando, nessun giudizio.
- **7:30 – 10:00** La pagina «Squadra» sul computer e sul telefono, e le scelte da confermare.

## Testo completo

Nelle ultime puntate gli agenti hanno imparato molte cose: hanno compiti e un battito che li fa tornare sul lavoro, il
CEO divide il lavoro in sotto-compiti, il proprietario parla con loro dentro un compito, ognuno ha un tetto di spesa e
il CEO può avere una delega. Tutto questo funziona, ma per capire come sta andando la squadra bisognava aprire dieci
pagine. Oggi le mettiamo insieme in una sola: la pagina «Squadra».

La prima scelta è che questa pagina legge e basta. Non cambia uno stato, non scrive nell'audit, non chiama nessun
modello e non aggiunge tabelle. È una fotografia della squadra presa in una sola transazione di sola lettura.

La seconda scelta è che i numeri devono essere gli stessi che si vedono altrove. Se la pagina della spesa dice che il
CFO ha speso sei euro e ottanta, la squadra deve dire sei euro e ottanta. Per questo la lettura non rifà i conti: usa le
stesse funzioni del riepilogo dei compiti, del tetto per agente, del battito e delle deleghe. E le prove lo controllano
confrontando le risposte delle varie rotte.

Che cosa si vede di ogni agente? Il modello assegnato e la riserva, i compiti divisi per stato, i sotto-compiti aperti,
i messaggi del proprietario che aspettano una risposta, la spesa del mese rispetto al suo tetto, le deleghe, l'ultimo
rapporto e l'ultimo aggiornamento con il loro esito, e i salti del battito ancora in corso. Che cosa non si vede mai?
Il testo scritto dai modelli, i titoli dei compiti, i nomi dei clienti. Solo conteggi, codici, date e importi. Una prova
mette dei testi riconoscibili nel database e controlla che nella risposta non compaiano.

In cima alla pagina c'è il CEO, sotto i quattro reparti. Tra loro ci sono i legami, ma non sono disegnati a caso: un
legame dice quanti sotto-compiti aperti del CEO sono affidati a quel reparto e se una delega in regola lo copre. Se non
ci sono sotto-compiti né deleghe, il legame dice zero.

Poi i segnali. Sono un elenco chiuso di fatti: l'agente è fermo per il tetto o ci è vicino, non ha un modello, ha
compiti bloccati, ha messaggi in attesa da più di ventiquattro ore, il CEO ha proposte da decidere, il battito sta
saltando, una delega è sospesa o scaduta. Ogni segnale porta alla pagina dove si risolve. Non c'è nessun voto sulla
bravura dell'agente: la pagina descrive, non giudica.

Sul computer, quando c'è spazio, le linee collegano il CEO ai reparti. Sul telefono le schede vanno in colonna e il
legame col CEO resta scritto dentro la scheda del reparto. Abbiamo provato la demo a trecentosettantacinque pixel:
niente scorre di lato.

Restano alcune scelte da confermare: le soglie di ventiquattro ore e dell'ottanta per cento sono proposte; il segnale
del battito non si accende quando il motivo è «nulla di nuovo» o «aggiornamento in corso»; e con la voce «Squadra» il
gruppo Giornata arriva a nove voci, che sul telefono sono un po' strette.
