# Puntata 106 — La chiamata che non finisce mai

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata nessuna chiamata a un modello resta «in corso» per sempre. Quando il rapporto a cui appartiene
è finito, o quando non appartiene a nessuno ed è troppo vecchia, la chiamata si chiude come interrotta. Le si addebita
tutta la prenotazione, senza una nuova chiamata e senza nuovi tentativi.

## Prompt ottimizzati

### Prompt 1 — Chiamate rimaste aperte

Origine: richiesta del proprietario («Chiamate rimaste aperte», 22/12/2026), dopo aver letto il database vero. Due righe di
`model_calls` sono `started` da settimane: una di `ceo.task_planning` del 30/11/2026, senza rapporto collegato perché nata
prima della migrazione 0067, e una di `rnd.task_update` del 18/12/2026, il cui rapporto è chiuso `failed`
`WORKER_STOPPED`. Il worker si era fermato durante la chiamata. Oggi prenotano 0 €, perché il modello è locale; su un
modello a pagamento terrebbero occupato il tetto di spesa del loro mese, e restano «in corso» nel registro delle chiamate
e «ancora prenotato» nel consuntivo e nel costo degli agenti. Baseline sezioni 7, 23 e 26, regole 1, 4 e 6.

```text
Una riga di `model_calls` nasce `started` e la chiude solo il `ModelGateway` quando la chiamata torna. Se il worker si
ferma durante la chiamata (arresto, crash, lease scaduto) la riga resta `started` per sempre, anche se il rapporto a cui
appartiene è già chiuso `WORKER_STOPPED`, `WORKER_LOST` o `LEASE_EXPIRED`.

Chiudi queste righe, con codice deterministico e senza mai una nuova chiamata o un secondo tentativo:

1. Quando il rapporto collegato (`agent_report_id`) non è più `queued` o `running`, o la riga del confronto collegata è
   finita, la chiamata `started` si chiude `failed` con un codice nuovo che dice che è stata interrotta. Va fatto nella
   stessa transazione che chiude il rapporto, così vale per ogni strada di chiusura.
2. Una chiamata senza rapporto né riga di confronto, `started` da più di una soglia proposta e ben oltre il lease più
   lungo (LM Studio), si chiude allo stesso modo da un giro periodico del worker, che chiude anche le righe vecchie già
   rimaste aperte.
3. La chiamata interrotta è un esito incerto senza token: le si addebita tutta la prenotazione, come la regola che già
   vale per l'esito incerto, così il tetto di spesa non si allarga.
4. Se la chiamata vera torna dopo che la riga è stata chiusa, il `ModelGateway` non lancia un errore e non riscrive la
   riga: la chiusura è un compare-and-set e chi arriva secondo lo dice nel registro, senza dati.

Il database lo impone (codice ammesso, nessuna chiusura senza le condizioni, nessuna riapertura) e una prova copre ogni
strada: rapporto chiuso da ognuna delle sue strade, confronto, chiamata senza padrone, chiamata che torna tardi, riga di un'
altra azienda. Il registro delle chiamate, la scheda della chiamata, il costo degli agenti e il consuntivo dicono in
parole «interrotta» e quanto è stato addebitato. Demo in `/anteprima-stile`.
```

## Scaletta

- **0:00 – 1:30** Due chiamate «in corso» da settimane.
- **1:30 – 3:00** Perché nessuno le chiudeva.
- **3:00 – 5:00** Chiuderle insieme al lavoro a cui appartengono.
- **5:00 – 6:30** Le chiamate senza padrone e la soglia di due ore.
- **6:30 – 8:00** Quanto costa una chiamata interrotta.
- **8:00 – 10:00** La chiamata che torna tardi, e che cosa si vede nelle pagine.

## Testo completo

Stamattina ho letto il registro delle chiamate ai modelli. Due righe dicono «in corso». Una è del 30 novembre, l'altra del
18 dicembre. Una chiamata a un modello dura secondi, al massimo qualche minuto. Queste sono in corso da settimane.

Che cosa è successo? Il worker si è fermato mentre aspettava la risposta del modello. Quella del 18 dicembre appartiene a un
aggiornamento dell'agente di ricerca, e quel rapporto è stato chiuso bene: «non riuscito, worker fermato». Il rapporto sì.
La chiamata no.

Perché la riga di una chiamata la chiude una sola cosa: la porta dei modelli, quando la risposta torna. Se la risposta non
torna mai, perché il processo che la aspettava non c'è più, la riga resta aperta per sempre.

Oggi non costa niente: il modello gira sul mio Mac e la prenotazione è zero euro. Ma con un modello a pagamento ogni
chiamata prenota il suo costo massimo sul tetto di spesa, e una prenotazione che non si chiude resta lì. E nel costo degli
agenti e nel consuntivo quelle chiamate compaiono come «ancora prenotato».

La soluzione ha tre pezzi. Il primo: quando un rapporto finisce, in qualunque modo, le sue chiamate ancora aperte si
chiudono come interrotte, nella stessa transazione. L'ho messo nel database, con un trigger, così vale per tutte le strade
di chiusura: l'esito normale, il worker fermato, il worker perso, il lease scaduto, la coda scaduta, la catena annullata.
Nessuna strada se ne può dimenticare. Lo stesso vale per le righe del confronto tra modelli.

Il secondo pezzo sono le chiamate senza padrone. Quella del 30 novembre è nata prima che le chiamate sapessero a quale
rapporto appartengono. Per queste c'è un giro del worker, ogni cinque minuti: una chiamata senza padrone, aperta da più di
due ore, si chiude. Due ore perché la chiamata più lunga che ammettiamo, quella col modello locale, ha un lease di ventidue
minuti. Due ore è molto oltre: se una chiamata è aperta da due ore, nessuno la sta più aspettando. È un valore proposto, da
confermare. Lo stesso giro chiude anche le righe vecchie, quelle aperte prima di oggi.

Terzo pezzo: quanto costa una chiamata interrotta. Non sappiamo quanti token ha usato, forse il modello ha risposto e
nessuno ha letto la risposta. La regola c'era già per gli esiti incerti: si addebita tutta la prenotazione. Così il tetto
di spesa non si allarga mai. Prima la riga contava come prenotato, dopo conta come speso, e il numero è lo stesso.

E il database lo impone. Una chiamata si può chiudere come interrotta solo se il suo lavoro è finito, o se è senza padrone
da più di due ore. Mai prima. E una chiamata chiusa non si riapre.

Resta un caso: la chiamata che torna tardi. Il lease scade, il rapporto si chiude, la chiamata si chiude come interrotta. E
poi, un minuto dopo, il modello risponde. La porta prova a chiudere la riga e la trova già chiusa. Prima avrebbe lanciato un
errore. Adesso non riscrive, non lancia, scrive una riga nel registro col solo identificativo e tratta l'esito come incerto.
Non prova nemmeno il modello di riserva: il lavoro è già chiuso.

Questo vuol dire che una risposta arrivata tardi si perde, e che si paga la prenotazione intera anche se il costo vero era
più basso. È una scelta: meglio pagare un po' di più che avere due versioni della stessa chiamata.

Nelle pagine la chiamata dice «Interrotta», con quanto è stato addebitato. Il costo degli agenti e il consuntivo dicono
«di cui due chiamate interrotte». E le due righe vere, quando applicherò la migrazione, si chiuderanno al primo giro del
worker.
