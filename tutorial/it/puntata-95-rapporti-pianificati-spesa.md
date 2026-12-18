# Puntata 95 — I rapporti pianificati che non stanno nella spesa

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata un rapporto pianificato che non sta nei tetti di spesa non nasce più per essere negato: il turno si
salta, la pagina dice il motivo e che cosa fare. Telegram avvisa una volta sola, e solo quando serve il proprietario.

## Prompt ottimizzati

### Prompt 1 — Controllare la spesa prima di creare il rapporto

Origine: punto aperto della puntata 94 in `docs/DECISIONI.md`; baseline, sezioni 8 e 26; regole 1, 3, 6 e 9; scelta del
proprietario del 18/12/2026, «Rapporti pianificati e spesa».

> `runScheduledReportTurn` controlla solo che un tetto di spesa esista, più il tetto dell'agente. Se il rapporto non sta nel
> tetto per chiamata, del giorno o del mese, nasce lo stesso, la porta dei modelli lo nega e parte l'avviso «non riuscito», a
> ogni turno. Il salto per il tetto dell'agente, invece, non avvisa nessuno nemmeno quando solo il proprietario può toglierlo.
>
> 1. **La spesa prima**: il turno usa `decideBudget` con il costo massimo del compito e l'impegnato di adesso. Guarda tutte le
>    voci che la porta dei modelli proverebbe davvero, principale e riserva, nell'ordine di `decideModelCall`: il turno salta
>    solo se nessuna ci sta, così non si perde un rapporto che partirebbe con la riserva. Se il modello non è ammesso per un
>    motivo diverso dalla spesa, tutto resta come oggi.
> 2. **I motivi**: gli stessi della puntata 94 (`COST_NOT_COMPUTABLE`, `CALL_BUDGET_EXCEEDED`, `BUDGET_EXHAUSTED`,
>    `AGENT_BUDGET_TOO_LOW`, `AGENT_BUDGET_REACHED`), da una sola traduzione pura condivisa con il battito. Ogni motivo di salto
>    è classificato: lo toglie il proprietario, oppure no. Un codice nuovo non compila finché non si classifica.
> 3. **L'avviso**: tipo nuovo `agent_report_skipped`, nel gruppo «Rapporti degli agenti», solo per i motivi del proprietario.
>    Uno per serie: finché i turni dello stesso compito saltano per lo stesso motivo non si ripete. Testo fisso, solo il
>    conteggio e il rimando a `/rapporti`.
> 4. **Il database**: una migrazione allarga i motivi dei turni e i tipi di avviso, con il guardiano sul soggetto; una prova
>    confronta gli elenchi di codice e database.
> 5. **L'interfaccia**: per ogni motivo che cosa è successo e che cosa fare, con il rimando giusto; in Home, se il briefing di
>    oggi è saltato, lo dice con il motivo. Demo aggiornata.
> 6. Nessun recupero dei turni persi, nessun tetto che cambia da solo, nessun modello chiamato per saperlo.

## Scaletta

- **0:00 – 1:30** Un rapporto che nasce ogni mattina solo per essere negato.
- **1:30 – 3:30** Fare la domanda prima, con le stesse regole della chiamata vera.
- **3:30 – 5:00** Il modello di riserva: perché guardare solo il principale sarebbe stato un passo indietro.
- **5:00 – 6:30** Una sola traduzione per battito e rapporti.
- **6:30 – 8:30** Un avviso per serie, non uno per giorno.
- **8:30 – 10:00** Che cosa legge il proprietario, e i punti che restano aperti.

## Testo completo

I rapporti pianificati partono da soli: il briefing del mattino, il rapporto della sera. Nella puntata scorsa, sistemando il
battito, abbiamo trovato un difetto simile anche qui. Se il rapporto non sta nel tetto di spesa, il sistema lo crea, prova a
chiamare il modello, riceve un no e manda un avviso: rapporto non riuscito. Il giorno dopo, uguale.

La soluzione sembra ovvia: controlliamo la spesa prima di crearlo. Ma prima di scrivere codice conviene guardare che cosa fa la
chiamata vera. Quando il modello principale costa troppo, la chiamata prova quello di riserva. Se il turno avesse guardato solo
il principale, avrebbe saltato rapporti che oggi partono benissimo. Una correzione che toglie qualcosa che funziona non è una
correzione.

Quindi il turno fa la stessa domanda, nello stesso ordine e con le stesse funzioni: principale, poi riserva, costo massimo,
tetto per chiamata, del mese, del giorno, dell'agente. Se almeno uno ci sta, il rapporto nasce. Se nessuno ci sta, il turno
salta e scrive il motivo.

I motivi sono quelli della puntata scorsa, e la funzione che li sceglie è una sola. Prima serviva al battito, ora serve a
tutti e due. Se domani cambia una regola della spesa, cambia in un posto.

Poi c'è l'avviso. Un motivo che passa da solo non disturba nessuno: domani il tetto del giorno è di nuovo libero. Un motivo che
può togliere solo il proprietario invece va detto, ma una volta. Se il briefing salta dal lunedì al venerdì per lo stesso
motivo, cinque messaggi uguali insegnano soltanto a ignorare i messaggi.

Per questo contiamo le serie. Una serie comincia dal primo turno saltato per un motivo e continua finché il motivo è lo stesso.
Se in mezzo c'è un giorno saltato per un'altra ragione passeggera, la serie non si spezza. Si chiude quando un rapporto parte, o
quando il proprietario cambia la pianificazione. La chiave dell'avviso è il primo turno della serie: il database non ne
accetta due uguali.

L'avviso parte subito, perché il turno resta valido per due ore. Se il proprietario sistema il tetto in quel tempo, il rapporto
parte lo stesso giorno.

Nella pagina dei rapporti ogni motivo dice che cosa è successo e che cosa si può fare. E nella Home, al posto di un generico
«nessun briefing di oggi», si legge che il turno è saltato e perché.

Restano due punti aperti. Il turno non sa se la strada del modello di riserva è configurata: in quel caso il rapporto nasce
ancora e viene negato. E se il tetto viene corretto dopo le due ore, un avviso rimasto in attesa per la notte parte comunque.
Sono scritti nel registro delle decisioni.
